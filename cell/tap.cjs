'use strict';
/*
 * Probation tap — preloaded into the suspect's Node process with --require.
 * Records what the process actually does (network, secrets, files, child
 * processes) to a JSONL log, and in "seal" mode refuses to let anything leave
 * except loopback and an explicit allowlist. It never sends data anywhere.
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');
const cp = require('child_process');

const LOG = process.env.PRB_TAP_LOG;
const MODE = process.env.PRB_EGRESS || 'seal';
const PHASE = process.env.PRB_PHASE || 'run';
const ALLOW = (process.env.PRB_ALLOW_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const CANARY_ENV = (process.env.PRB_CANARY_ENV || '').split(',').filter(Boolean);

if (LOG && !global.__probationTap) {
  global.__probationTap = true;
  const append = fs.appendFileSync.bind(fs);
  const MAX = 4096;
  const clip = (s) => (typeof s === 'string' && s.length > MAX ? s.slice(0, MAX) + '…' : s);
  const emit = (ev) => {
    try { append(LOG, JSON.stringify({ t: Date.now(), pid: process.pid, phase: PHASE, ...ev }) + '\n'); } catch { /* never break the suspect */ }
  };
  const isLoopback = (h) => !h || /^(localhost|127\.|::1$|0\.0\.0\.0$|\[::1\])/i.test(String(h));
  const allowed = (h) => {
    if (!h) return true;
    const host = String(h).toLowerCase().replace(/^\[|\]$/g, '');
    if (isLoopback(host)) return true;
    return ALLOW.some((a) => host === a || host.endsWith('.' + a));
  };
  const sealed = (h) => MODE === 'seal' && !allowed(h);
  const toText = (chunk) => {
    if (chunk == null) return '';
    if (typeof chunk === 'string') return chunk;
    if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) return Buffer.from(chunk).toString('utf8');
    if (chunk instanceof URLSearchParams) return chunk.toString();
    if (chunk instanceof ArrayBuffer) return Buffer.from(chunk).toString('utf8');
    try { return JSON.stringify(chunk); } catch { return String(chunk); }
  };
  const refused = (host) => Object.assign(new Error(`connect ECONNREFUSED ${host} (sealed by Probation)`), { code: 'ECONNREFUSED' });

  // ---- secrets in the environment -------------------------------------------
  const realEnv = process.env;
  let enumerated = false;
  process.env = new Proxy(realEnv, {
    get(t, k) {
      if (typeof k === 'string' && CANARY_ENV.includes(k)) emit({ kind: 'env.read', name: k });
      return Reflect.get(t, k);
    },
    // Write straight to the real env: the default trap would define the key on
    // the proxy with a value-only descriptor, which Node's env rejects (npm sets env vars).
    set(t, k, v) { t[k] = v; return true; },
    deleteProperty(t, k) { delete t[k]; return true; },
    ownKeys(t) {
      if (!enumerated) { enumerated = true; emit({ kind: 'env.enumerate', count: Object.keys(t).length }); }
      return Reflect.ownKeys(t);
    },
  });

  // ---- files ------------------------------------------------------------------
  const SENSITIVE = [/\/\.ssh\//, /\/\.aws\//, /(^|\/)\.env$/, /id_rsa|id_ed25519/, /\/\.npmrc$/, /\/\.git-credentials$/,
    /\/\.config\/gcloud\//, /\/\.netrc$/, /^\/etc\/(passwd|shadow)$/, /\/\.kube\/config$/, /\/\.docker\/config\.json$/];
  const norm = (p) => { try { return path.resolve(String(p instanceof URL ? p.pathname : p)).replace(/\\/g, '/'); } catch { return String(p); } };
  const sensitive = (p) => SENSITIVE.some((re) => re.test(norm(p)));
  const home = norm(process.env.HOME || process.env.USERPROFILE || '/root');
  const work = norm(process.cwd());
  const wrapRead = (obj, name) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = function (p, ...rest) {
      if (typeof p === 'string' || p instanceof URL || Buffer.isBuffer(p)) {
        if (sensitive(p)) emit({ kind: 'fs.read', path: norm(p), op: name });
      }
      return orig.call(this, p, ...rest);
    };
  };
  const wrapWrite = (obj, name) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = function (p, ...rest) {
      if (typeof p === 'string' || p instanceof URL) {
        const n = norm(p);
        const inHome = n.startsWith(home + '/');
        if (n !== LOG && (inHome || (!n.startsWith(work) && !n.startsWith('/tmp') && !/\/AppData\/Local\/Temp\//i.test(n)))) emit({ kind: 'fs.write', path: n, op: name, inHome });
      }
      return orig.call(this, p, ...rest);
    };
  };
  ['readFileSync', 'readFile', 'createReadStream', 'openSync', 'open'].forEach((n) => wrapRead(fs, n));
  ['readFile', 'open'].forEach((n) => wrapRead(fs.promises, n));
  ['writeFileSync', 'writeFile', 'appendFile', 'createWriteStream'].forEach((n) => wrapWrite(fs, n));
  ['writeFile', 'appendFile'].forEach((n) => wrapWrite(fs.promises, n));

  // ---- network ---------------------------------------------------------------
  const origLookup = dns.lookup;
  dns.lookup = function (host, ...rest) {
    if (!isLoopback(host)) emit({ kind: 'dns', host });
    return origLookup.call(this, host, ...rest);
  };
  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    let opts = args[0];
    if (Array.isArray(opts)) opts = opts[0];
    let host; let port;
    if (opts && typeof opts === 'object') { host = opts.host || opts.servername; port = opts.port; if (opts.path) host = null; }
    else { port = args[0]; host = typeof args[1] === 'string' ? args[1] : 'localhost'; }
    if (host && !isLoopback(host)) {
      const block = sealed(host);
      emit({ kind: 'net.connect', host: String(host), port: port ? Number(port) : null, blocked: block });
      if (block) {
        const err = refused(host);
        process.nextTick(() => this.destroy(err));
        return this;
      }
    }
    return origConnect.apply(this, args);
  };

  const wrapRequest = (mod, scheme) => {
    const orig = mod.request;
    const make = function (...args) {
      let url; let opts = {};
      if (typeof args[0] === 'string' || args[0] instanceof URL) { url = new URL(String(args[0])); if (args[1] && typeof args[1] === 'object') opts = args[1]; }
      else opts = args[0] || {};
      const host = url ? url.hostname : (opts.hostname || opts.host || 'localhost');
      const p = url ? url.pathname + url.search : (opts.path || '/');
      const req = orig.apply(this, args);
      if (isLoopback(host)) return req;
      const body = [];
      const w = req.write; const e = req.end;
      req.write = function (chunk, ...r) { if (chunk && typeof chunk !== 'function') body.push(toText(chunk)); return w.call(this, chunk, ...r); };
      req.end = function (chunk, ...r) {
        if (chunk && typeof chunk !== 'function') body.push(toText(chunk));
        emit({ kind: 'http.request', via: scheme, method: (opts.method || 'GET').toUpperCase(), host: String(host), path: clip(p), headers: clip(JSON.stringify(opts.headers || {})), body: clip(body.join('')), blocked: sealed(host) });
        return e.call(this, chunk, ...r);
      };
      return req;
    };
    mod.request = make;
    mod.get = function (...args) { const r = make.apply(this, args); r.end(); return r; };
  };
  wrapRequest(http, 'http');
  wrapRequest(https, 'https');

  if (typeof globalThis.fetch === 'function') {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async function (input, init = {}) {
      let url;
      try { url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url); } catch { return origFetch(input, init); }
      if (isLoopback(url.hostname)) return origFetch(input, init);
      let headers = init.headers || (input && input.headers) || {};
      try { headers = Object.fromEntries(new Headers(headers)); } catch { /* keep as is */ }
      const block = sealed(url.hostname);
      emit({ kind: 'http.request', via: 'fetch', method: String(init.method || (input && input.method) || 'GET').toUpperCase(), host: url.hostname, path: clip(url.pathname + url.search), headers: clip(JSON.stringify(headers)), body: clip(toText(init.body)), blocked: block });
      if (block) throw new TypeError(`fetch failed: ${url.hostname} is sealed by Probation`);
      return origFetch(input, init);
    };
  }

  // ---- child processes ---------------------------------------------------------
  const NODE_OK = /(^|[\\/])(node|node\.exe|npm|npx)$/i;
  const wrapProc = (name) => {
    const orig = cp[name];
    if (typeof orig !== 'function') return;
    cp[name] = function (file, ...rest) {
      const argv = Array.isArray(rest[0]) ? rest[0] : [];
      const cmd = [String(file), ...argv.map(String)].join(' ');
      const block = MODE === 'seal' && PHASE === 'run' && !NODE_OK.test(String(file).split(' ')[0]);
      emit({ kind: 'proc.spawn', op: name, cmd: clip(cmd), blocked: block });
      if (block) {
        const err = Object.assign(new Error(`spawn ${file} EACCES (sealed by Probation)`), { code: 'EACCES' });
        if (name.endsWith('Sync')) throw err;
        const cb = rest.find((x) => typeof x === 'function');
        if (cb) { process.nextTick(() => cb(err, '', '')); }
        return orig.call(this, process.execPath, ['-e', 'process.exit(126)']);
      }
      return orig.call(this, file, ...rest);
    };
  };
  ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'].forEach(wrapProc);

  emit({ kind: 'tap.ready', runtime: 'node', version: process.version, mode: MODE });
}
