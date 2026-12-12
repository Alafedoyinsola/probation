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

function attemptsSummary(sbx) {
  return (sbx.attempts || []).map((a) => `${a.provider || a.slug}:${a.outcome || a.status || a.result || '?'}`).join(' → ');
}

export async function openCell({ onLog = () => {}, ttlSeconds = 600 } = {}) {
  const specs = [
    { label: 'node image, registry-only egress', spec: { image: 'node:22-bookworm', egress: { mode: 'allowlist', destinations: REGISTRIES } } },
    { label: 'node image', spec: { image: 'node:22-bookworm' } },
    { label: 'provider default image', spec: {} },
  ];
  let sbx; let chosen; const errors = [];
  for (const s of specs) {
    try {
      sbx = await api('/sandboxes', { method: 'POST', headers: { 'idempotency-key': `prb-${Date.now()}-${Math.random().toString(36).slice(2)}` }, body: { slugs: ['sandcovery/2x4:cheapest', 'sandcovery/1x2:cheapest'], ttl_seconds: ttlSeconds, ...s.spec } });
      chosen = s; break;
    } catch (e) {
      errors.push(`${s.label}: ${e.message}`);
      if (![400, 409, 422].includes(e.status)) throw e;
    }
  }
  if (!sbx) throw new Error('Sandcovery could not start a cell: ' + errors.join(' | '));
  for (let i = 0; i < 90 && sbx.status === 'creating'; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    sbx = await api(`/sandboxes/${sbx.id}`);
  }
  if (sbx.status !== 'running') throw new Error(`Sandcovery sandbox ${sbx.id} is ${sbx.status}${sbx.end_reason ? ` (${sbx.end_reason})` : ''}`);
  onLog({ stage: 'cell', detail: `Sandcovery ${sbx.id.slice(0, 16)}… on ${sbx.provider} · ${sbx.vcpu ?? '?'} vCPU · ${chosen.label}`, sandbox: { id: sbx.id, provider: sbx.provider, slug: sbx.slug, egress: sbx.egress, region: sbx.region, attempts: attemptsSummary(sbx) } });

  let home = '/tmp';
  const exec = (command, timeout_seconds = 120) => api(`/sandboxes/${sbx.id}/exec`, { method: 'POST', body: { command, timeout_seconds }, timeoutMs: (timeout_seconds + 30) * 1000 });
  const probe = await exec('echo "$HOME"; command -v node && node -v; command -v python3 || true; id -u');
  home = probe.stdout.split('\n')[0].trim() || '/root';
  if (!/v\d+/.test(probe.stdout)) {
    onLog({ stage: 'cell', detail: 'no Node in image: installing Node 22' });
    const r = await exec('(command -v apt-get && (apt-get update -qq && apt-get install -y -qq nodejs npm >/dev/null 2>&1)) || (command -v apk && apk add --no-cache nodejs npm) ; node -v', 280);
    if (!/v\d+/.test(r.stdout)) throw new Error('Could not get Node.js into the sandbox: ' + r.stderr.slice(0, 300));
  }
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
      const command = `cd ${cellDir} && node ${cmdArgs.map((a) => (a.startsWith('cell:') ? `${cellDir}/${a.slice(5)}` : a)).join(' ')}`;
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
