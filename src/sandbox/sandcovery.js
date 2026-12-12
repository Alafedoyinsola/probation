// Sandcovery cell: an ephemeral cloud sandbox per trial, routed by Sandcovery
// to the cheapest available provider, with network egress restricted to the
// package registries, then destroyed. The warden's output is streamed live.
import { cellFiles } from './files.js';

const BASE = process.env.SANDCOVERY_BASE || 'https://www.sandcovery.com/api/v1';
export const name = 'sandcovery';
export const available = () => Boolean(process.env.SANDCOVERY_API_KEY);

const REGISTRIES = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'];

async function api(path, { method = 'GET', body, raw, headers = {}, timeoutMs = 60000 } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${process.env.SANDCOVERY_API_KEY}`, ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
  if (!res.ok) throw Object.assign(new Error(`Sandcovery ${method} ${path.split('?')[0]} → ${res.status}: ${json?.message || json?.error?.message || json?.raw || ''}`), { status: res.status, body: json });
  return json;
}

// Node for images that lack it: the official Node 22 Linux build from
// nodejs.org into /tmp/nodejs (cell commands put it first on PATH), else the
// distro's package manager (with sudo when not root).
const NODE_INSTALL = [
  'S=""; [ "$(id -u)" != 0 ] && command -v sudo >/dev/null && S="sudo -n"',
  'A=$(uname -m); case "$A" in x86_64) A=x64;; aarch64) A=arm64;; esac',
  'U="https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-$A.tar.xz"',
  '(command -v curl >/dev/null && curl -fsSL "$U" -o /tmp/node.txz || wget -q "$U" -O /tmp/node.txz) && mkdir -p /tmp/nodejs && tar -xJf /tmp/node.txz -C /tmp/nodejs --strip-components=1',
  'export PATH=/tmp/nodejs/bin:$PATH',
  'if ! command -v node >/dev/null || ! command -v npm >/dev/null; then',
  ' if command -v apt-get >/dev/null; then $S apt-get update -qq >/dev/null 2>&1; $S apt-get install -y -qq nodejs npm >/dev/null 2>&1',
  ' elif command -v dnf >/dev/null; then $S dnf install -y -q nodejs npm >/dev/null 2>&1',
  ' elif command -v yum >/dev/null; then $S yum install -y -q nodejs npm >/dev/null 2>&1',
  ' elif command -v apk >/dev/null; then $S apk add --no-cache nodejs npm >/dev/null 2>&1; fi',
  'fi',
  'node -v; npm -v',
].join('\n');

// Sandcovery lists every provider it considered; keep the log readable.
function summariseRefusal(message) {
  const m = message.replace(/^Sandcovery POST \/sandboxes → /, '');
  const code = (m.match(/^(\d{3}): /) || [])[1];
  const body = m.replace(/^\d{3}: /, '').replace(/No candidate provider can run \S+: /g, '');
  const reasons = new Map();
  for (const part of body.split(/; |\. /)) {
    const hit = part.match(/^([a-z0-9]+): (.+?)\.?$/);
    if (!hit) continue;
    const [, provider, reason] = hit;
    if (!reasons.has(reason)) reasons.set(reason, new Set());
    reasons.get(reason).add(provider);
  }
  const text = reasons.size
    ? [...reasons].map(([reason, ps]) => (ps.size > 3 ? `${ps.size} providers: ${reason}` : `${[...ps].join(', ')}: ${reason}`)).join('; ')
    : (body.length > 240 ? body.slice(0, 240) + '…' : body);
  return (code ? code + ': ' : '') + text;
}

function attemptsSummary(sbx) {
  return (sbx.attempts || []).map((a) => `${a.provider || a.slug}:${a.outcome || a.status || a.result || '?'}`).join(' → ');
}

export async function openCell({ onLog = () => {}, ttlSeconds = 600 } = {}) {
  const specs = [
    { label: 'node image, registry-only egress', spec: { image: 'node:22-bookworm', egress: { mode: 'allowlist', destinations: REGISTRIES } } },
    { label: 'node image', spec: { image: 'node:22-bookworm' } },
    { label: 'provider default image', spec: {} },
  ];
  const create = (body) => api('/sandboxes', { method: 'POST', headers: { 'idempotency-key': `prb-${Date.now()}-${Math.random().toString(36).slice(2)}` }, body: { ttl_seconds: ttlSeconds, ...body } });
  let sbx; let chosen; const errors = [];
  for (const s of specs) {
    try {
      sbx = await create({ slugs: ['sandcovery/2x4:cheapest', 'sandcovery/1x2:cheapest'], ...s.spec });
    } catch (e) {
      // A 422 "unsupported" names the slugs that could honour these options: try those before loosening the spec.
      const offered = Array.isArray(e.body?.options) ? e.body.options.filter((o) => typeof o === 'string').slice(0, 8) : [];
      if (e.status === 422 && offered.length) {
        try { sbx = await create({ slugs: offered, ...s.spec }); } catch (e2) { e = e2; }
      }
      if (!sbx) {
        errors.push(`${s.label}: ${e.message}`);
        onLog({ stage: 'cell', detail: `Sandcovery refused "${s.label}": ${summariseRefusal(e.message)}` });
        if (![400, 409, 422, 503].includes(e.status)) throw e;
        continue;
      }
    }
    chosen = s; break;
  }
  if (!sbx) throw new Error('Sandcovery could not start a cell: ' + errors.join(' | '));
  const destroy = () => api(`/sandboxes/${sbx.id}`, { method: 'DELETE' }).catch(() => { /* TTL will reap it */ });
  try {
    for (let i = 0; i < 90 && sbx.status === 'creating'; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      sbx = await api(`/sandboxes/${sbx.id}`);
    }
    if (sbx.status !== 'running') throw new Error(`Sandcovery sandbox ${sbx.id} is ${sbx.status}${sbx.end_reason ? ` (${sbx.end_reason})` : ''}`);
  } catch (e) { await destroy(); throw e; }
  onLog({ stage: 'cell', detail: `Sandcovery ${sbx.id.slice(0, 16)}… on ${sbx.provider} · ${sbx.vcpu ?? '?'} vCPU · ${chosen.label}`, sandbox: { id: sbx.id, provider: sbx.provider, slug: sbx.slug, egress: sbx.egress, region: sbx.region, attempts: attemptsSummary(sbx) } });
  if (sbx.egress?.mode !== 'allowlist') onLog({ stage: 'cell', detail: `warning: this sandbox's network egress is ${sbx.egress?.mode || 'unrestricted'}, not limited to the package registries; canaries still catch exfiltration attempts` });

  let home = '/tmp';
  const exec = (command, timeout_seconds = 120) => api(`/sandboxes/${sbx.id}/exec`, { method: 'POST', body: { command, timeout_seconds }, timeoutMs: (timeout_seconds + 30) * 1000 });
  try {
    const probe = await exec('echo "$HOME"; command -v node && node -v; command -v python3 || true; id -u');
    home = probe.stdout.split('\n')[0].trim() || '/root';
    const major = Number((probe.stdout.match(/\bv(\d+)\./) || [])[1] || 0);
    if (major < 20) {
      onLog({ stage: 'cell', detail: `${major ? `Node ${major} in image is too old` : 'no Node in image'}: installing Node 22` });
      const r = await exec(NODE_INSTALL, 280);
      if (!/v\d+/.test(r.stdout)) throw new Error('Could not get Node.js into the sandbox: ' + (r.stderr || r.stdout).slice(-300));
    }
  } catch (e) { await destroy(); throw e; }
  const cellDir = `${home.replace(/\/$/, '')}/probation-cell`;

  return {
    backend: 'sandcovery',
    id: sbx.id,
    provider: sbx.provider,
    sandbox: { id: sbx.id, provider: sbx.provider, slug: sbx.slug, egress: sbx.egress, region: sbx.region, expiresAt: sbx.expires_at, attempts: attemptsSummary(sbx) },
    root: cellDir,
    async writeFiles(files) {
      for (const [rel, content] of Object.entries(files)) {
        await api(`/sandboxes/${sbx.id}/files/content?path=${encodeURIComponent(`${cellDir}/${rel}`)}`, { method: 'PUT', raw: Buffer.from(content), headers: { 'content-type': 'application/octet-stream' } });
      }
    },
    async exec(cmdArgs, { onStdout = () => {}, timeoutMs = 300000 } = {}) {
      const command = `export PATH=/tmp/nodejs/bin:$PATH; cd ${cellDir} && ${['node', ...cmdArgs.map((a) => (a.startsWith('cell:') ? `${cellDir}/${a.slice(5)}` : a))].join(' ')}`;
      const res = await fetch(`${BASE}/sandboxes/${sbx.id}/exec/stream`, {
        method: 'POST',
        headers: { authorization: `Bearer ${process.env.SANDCOVERY_API_KEY}`, 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ command, timeout_seconds: Math.floor(timeoutMs / 1000) }),
        signal: AbortSignal.timeout(timeoutMs + 30000),
      });
      if (!res.ok || !res.body) throw new Error(`Sandcovery exec stream → ${res.status}: ${(await res.text()).slice(0, 300)}`);
      let buf = ''; let exitCode = null; let stderr = '';
      const decoder = new TextDecoder();
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (!data) continue;
          let ev; try { ev = JSON.parse(data); if (typeof ev === 'string') ev = JSON.parse(ev); } catch { continue; }
          if (ev.type === 'stdout') onStdout(ev.data);
          else if (ev.type === 'stderr') stderr += ev.data;
          else if (ev.type === 'exit') exitCode = ev.exit_code;
          else if (ev.type === 'error') throw new Error(`Sandcovery provider error: ${ev.message}`);
        }
      }
      return { exitCode, stderr };
    },
    async close() {
      try { await api(`/sandboxes/${sbx.id}`, { method: 'DELETE' }); } catch { /* TTL will reap it */ }
    },
  };
}

export { cellFiles };
