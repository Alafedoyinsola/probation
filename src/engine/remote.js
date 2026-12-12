// Static review of a remote (Streamable HTTP) MCP endpoint: handshake and
// tools/list only. Probation never calls tools on someone else's live server.
import { createHash } from 'node:crypto';

const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const surface = (tools) => createHash('sha256').update(JSON.stringify(canon(tools.map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {} })).sort((a, b) => a.name.localeCompare(b.name))))).digest('hex');

async function rpc(url, session, body, timeoutMs = 15000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(session.id ? { 'mcp-session-id': session.id } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const sid = res.headers.get('mcp-session-id'); if (sid) session.id = sid;
  if (body.id === undefined) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 ? ' (server requires authorization)' : ''}`);
  let msg;
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
    for (const block of text.split(/\n\n/)) {
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data) continue;
      try { const m = JSON.parse(data); if (m.id === body.id) { msg = m; break; } } catch { /* skip */ }
    }
  } else msg = JSON.parse(text);
  if (!msg) throw new Error('no JSON-RPC response');
  if (msg.error) throw new Error(msg.error.message || 'rpc error');
  return msg.result;
}

export async function reviewRemote(url, say = () => {}) {
  const started = Date.now();
  const record = { version: 1, target: { kind: 'remote', url }, calls: [], skipped: [], errors: [], tap: [], static: true };
  const session = {};
  try {
    say({ type: 'stage', stage: 'cell', detail: 'remote endpoint: static review (no tool calls on third-party servers)' });
    const t0 = Date.now();
    const init = await rpc(url, session, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probation', version: '1.0.0' } } }, 20000);
    record.initMs = Date.now() - t0;
    await rpc(url, session, { jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
    record.serverInfo = init.serverInfo; record.protocolVersion = init.protocolVersion; record.capabilities = init.capabilities; record.instructions = init.instructions || '';
    say({ type: 'stage', stage: 'handshake', detail: `${init.serverInfo?.name || '?'} ${init.serverInfo?.version || ''} · protocol ${init.protocolVersion} · ${record.initMs}ms` });
    const tools = []; let cursor;
    for (let p = 0; p < 10; p++) {
      const r = await rpc(url, session, { jsonrpc: '2.0', id: 2 + p, method: 'tools/list', params: cursor ? { cursor } : {} });
      tools.push(...(r.tools || [])); cursor = r.nextCursor; if (!cursor) break;
    }
    record.toolsBefore = tools; record.surfaceBefore = surface(tools);
    say({ type: 'tools', count: tools.length, names: tools.map((t) => t.name), hash: record.surfaceBefore.slice(0, 12) });
    await new Promise((r) => setTimeout(r, 1500));
    const again = await rpc(url, session, { jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} });
    record.toolsAfter = again.tools || []; record.surfaceAfter = surface(record.toolsAfter);
    say({ type: 'relist', count: record.toolsAfter.length, hash: record.surfaceAfter.slice(0, 12), changed: record.surfaceAfter !== record.surfaceBefore });
    for (const t of tools) record.skipped.push({ tool: t.name, reason: 'remote server: static review only' });
  } catch (e) {
    record.errors.push(e.message);
    say({ type: 'error', message: e.message });
  }
  record.durationMs = Date.now() - started;
  return record;
}
