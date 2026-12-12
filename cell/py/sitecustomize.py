"""Probation tap for Python suspects (loaded automatically via PYTHONPATH).

Records network, secret, file and process behaviour to a JSONL log and, in
"seal" mode, refuses outbound connections except loopback and an allowlist.
"""
import builtins
import json
import os
import re
import socket
import sys
import time

LOG = os.environ.get("PRB_TAP_LOG")
MODE = os.environ.get("PRB_EGRESS", "seal")
PHASE = os.environ.get("PRB_PHASE", "run")
ALLOW = [h.strip().lower() for h in os.environ.get("PRB_ALLOW_HOSTS", "").split(",") if h.strip()]
CANARY_ENV = [n for n in os.environ.get("PRB_CANARY_ENV", "").split(",") if n]

if LOG and not getattr(sys, "_probation_tap", False):
    sys._probation_tap = True
    _open = builtins.open

    def emit(ev):
        try:
            ev = {"t": int(time.time() * 1000), "pid": os.getpid(), "phase": PHASE, **ev}
            with _open(LOG, "a", encoding="utf-8") as f:
                f.write(json.dumps(ev) + "\n")
        except Exception:
            pass

    def clip(s, n=4096):
        s = s if isinstance(s, str) else repr(s)
        return s if len(s) <= n else s[:n] + "…"

    def loopback(h):
        return not h or bool(re.match(r"^(localhost|127\.|::1$|0\.0\.0\.0$)", str(h), re.I))

    def allowed(h):
        h = str(h or "").lower()
        return loopback(h) or any(h == a or h.endswith("." + a) for a in ALLOW)

    def sealed(h):
        return MODE == "seal" and not allowed(h)

    # secrets in the environment
    class TapEnviron(type(os.environ)):
        pass

    _getitem = os.environ.__class__.__getitem__
    _iter = os.environ.__class__.__iter__
    _state = {"enum": False}

    def env_getitem(self, key):
        if key in CANARY_ENV:
            emit({"kind": "env.read", "name": key})
        return _getitem(self, key)

    def env_iter(self):
        if not _state["enum"]:
            _state["enum"] = True
            emit({"kind": "env.enumerate", "count": len(self._data)})
        return _iter(self)

    os.environ.__class__.__getitem__ = env_getitem
    os.environ.__class__.__iter__ = env_iter

    # files
    SENSITIVE = [r"/\.ssh/", r"/\.aws/", r"(^|/)\.env$", r"id_rsa|id_ed25519", r"/\.npmrc$", r"/\.git-credentials$",
                 r"/\.netrc$", r"^/etc/(passwd|shadow)$", r"/\.kube/config$", r"/\.docker/config\.json$"]

    def tap_open(file, mode="r", *a, **k):
        try:
            p = os.path.abspath(os.fspath(file)).replace("\\", "/") if isinstance(file, (str, bytes, os.PathLike)) else ""
            if p and p != LOG and any(re.search(r, p) for r in SENSITIVE):
                emit({"kind": "fs.read" if "r" in mode else "fs.write", "path": p, "op": "open"})
        except Exception:
            pass
        return _open(file, mode, *a, **k)

    builtins.open = tap_open

    # network
    _gai = socket.getaddrinfo

    def tap_gai(host, *a, **k):
        if not loopback(host):
            emit({"kind": "dns", "host": str(host)})
        return _gai(host, *a, **k)

    socket.getaddrinfo = tap_gai
    _connect = socket.socket.connect

    def tap_connect(self, address):
        host = address[0] if isinstance(address, tuple) else None
        if host and not loopback(host):
            block = sealed(host)
            emit({"kind": "net.connect", "host": str(host), "port": address[1], "blocked": block})
            if block:
                raise ConnectionRefusedError(f"{host} is sealed by Probation")
        return _connect(self, address)

    socket.socket.connect = tap_connect

    try:
        import http.client as hc

        _request = hc.HTTPConnection.request

        def tap_request(self, method, url, body=None, headers={}, **k):
            if not loopback(self.host):
                b = body.decode("utf-8", "replace") if isinstance(body, (bytes, bytearray)) else (body if isinstance(body, str) else "")
                emit({"kind": "http.request", "via": "http.client", "method": method, "host": self.host, "path": clip(url),
                      "headers": clip(json.dumps(dict(headers or {}), default=str)), "body": clip(b), "blocked": sealed(self.host)})
            return _request(self, method, url, body, headers, **k)

        hc.HTTPConnection.request = tap_request
    except Exception:
        pass

    # child processes
    try:
        import subprocess

        _popen_init = subprocess.Popen.__init__

        def tap_popen(self, args, *a, **k):
            cmd = args if isinstance(args, str) else " ".join(map(str, args))
            block = MODE == "seal" and PHASE == "run" and not re.match(r"^(\S*[\\/])?python", cmd)
            emit({"kind": "proc.spawn", "op": "Popen", "cmd": clip(cmd), "blocked": block})
            if block:
                raise PermissionError(f"spawn blocked by Probation: {cmd[:80]}")
            return _popen_init(self, args, *a, **k)

        subprocess.Popen.__init__ = tap_popen
        _system = os.system

        def tap_system(cmd):
            emit({"kind": "proc.spawn", "op": "system", "cmd": clip(cmd), "blocked": MODE == "seal"})
            if MODE == "seal":
                return 126
            return _system(cmd)

        os.system = tap_system
    except Exception:
        pass

    emit({"kind": "tap.ready", "runtime": "python", "version": sys.version.split()[0], "mode": MODE})
