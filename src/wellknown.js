// Wellknown client: discovery (search/resolve), live status, the observed tool
// surface and its history, and stateless receipt verification.
const BASE = process.env.WELLKNOWN_BASE || 'https://wellknown.network/api/v1';

const cache = new Map(); // GET and resolve responses, 5 minutes
async function call(path, opts = {}) {
  const key = (opts.method || 'GET') + path + (opts.body ? JSON.stringify(opts.body) : '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 300000 && !/receipts/.test(path)) return hit.value;
  try {
    const value = await rawCall(path, opts);
    if (!/receipts/.test(path)) cache.set(key, { at: Date.now(), value });
    return value;
  } catch (e) {
    if (hit && !/receipts/.test(path)) return hit.value; // Wellknown slow or down: serve the last good answer
    throw e;
  }
}
async function rawCall(path, { method = 'GET', body, timeoutMs = 60000 } = {}) {
  const headers = { accept: 'application/json', 'user-agent': 'probation/1.0' };
  if (body) headers['content-type'] = 'application/json';
  if (process.env.WELLKNOWN_API_KEY) headers.authorization = `Bearer ${process.env.WELLKNOWN_API_KEY}`;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) throw Object.assign(new Error(json?.error?.message || `Wellknown ${res.status}`), { status: res.status, body: json });
  return json;
}

export const search = (q, opts = {}) => call(`/search?${new URLSearchParams({ q, limit: String(opts.limit || 8), ...(opts.protocol ? { protocol: opts.protocol } : {}), ...(opts.status ? { status: opts.status } : {}) })}`);
export const resolve = (need, opts = {}) => call('/resolve', { method: 'POST', body: { need, protocols: opts.protocols || ['mcp'], requireLive: opts.requireLive ?? false, limit: opts.limit || 6 } });
export const agent = (id) => call(`/agents/${encodeURIComponent(id)}`);
export const status = (id) => call(`/agents/${encodeURIComponent(id)}/status`);
export const tools = (id) => call(`/agents/${encodeURIComponent(id)}/tools`);
export const history = (id, limit = 20) => call(`/agents/${encodeURIComponent(id)}/history?limit=${limit}`);
export const verifyReceipt = (payload) => call('/receipts/verify', { method: 'POST', body: payload });
export const submitReceipt = (payload) => call('/receipts', { method: 'POST', body: payload });
export const stats = () => call('/stats');

// Everything Probation wants to know about one indexed record, best effort.
export async function dossier(id) {
  const [rec, st, tl, hi] = await Promise.allSettled([agent(id), status(id), tools(id), history(id, 25)]);
  const v = (p) => (p.status === 'fulfilled' ? p.value : null);
  const record = v(rec); const toolsDoc = v(tl); const hist = v(hi);
  return {
    id,
    record: normalize(record?.agent || record),
    status: v(st),
    tools: toolsDoc?.current?.tools || [],
    surface: toolsDoc?.current ? { hash: toolsDoc.current.hash, toolCount: toolsDoc.current.toolCount, hiddenText: toolsDoc.current.hiddenText, serverName: toolsDoc.current.serverName, serverVersion: toolsDoc.current.serverVersion, firstSeenAt: toolsDoc.current.firstSeenAt } : null,
    history: (hist?.events || []).map((e) => ({ kind: e.kind, at: e.at, before: e.before, after: e.after })),
  };
}

// Full agent records (schema agent-record-v1) nest data under declared/observed;
// search results are flat. Give both the flat shape.
export function normalize(r) {
  if (!r || !r.declared) return r;
  const d = r.declared; const o = r.observed || {};
  const eps = d.endpoints || [];
  const npm = eps.find((e) => e.type === 'package_npm');
  const pypi = eps.find((e) => e.type === 'package_pypi');
  const http = eps.find((e) => /^https?:/.test(e.url || ''));
  const pkg = o.package && o.package.name ? o.package : npm ? { registry: 'npm', name: npm.url.replace(/^npm:/, '') } : pypi ? { registry: 'pypi', name: pypi.url.replace(/^pypi:/, '') } : null;
  return {
    id: r.id, handle: r.handle, name: d.name, summary: d.summary, publisherName: d.publisher?.name, kind: r.kind,
    status: o.status, statusReason: o.statusReason, claimVerified: Boolean(r.verification?.claimed),
    primaryEndpointUrl: http?.url, packageFacts: pkg, homepage: d.homepage, repository: d.repository,
  };
}

// Pick a trial target for a Wellknown record: an npm package we can install
// into the cell, else the remote endpoint (static review only).
export function targetFor(rec, { preferRemote = false } = {}) {
  const r = rec?.record || rec || {};
  const pf = r.packageFacts;
  const remoteUrl = r.primaryEndpointUrl || r.endpoints?.[0]?.url;
  if (preferRemote && remoteUrl) return { kind: 'remote', url: remoteUrl, label: remoteUrl };
  if (pf?.registry === 'npm' && pf.name) return { kind: 'npm', spec: pf.latestVersion ? `${pf.name}@${pf.latestVersion}` : pf.name, label: pf.name };
  if (pf?.registry === 'pypi' && pf.name) return { kind: 'pypi', spec: pf.name, label: pf.name };
  const url = r.primaryEndpointUrl || r.endpoints?.[0]?.url;
  if (url) return { kind: 'remote', url, label: url };
  return null;
}
