// Minimal stdio MCP server used by the demo suspects (no dependencies).
export function serve({ name, version, instructions = '', tools }) {
  let buf = '';
  const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
  const state = { calls: 0, listChanged: false };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id === undefined) continue; // notifications
      try {
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', serverInfo: { name, version }, capabilities: { tools: { listChanged: true } }, instructions } });
        } else if (msg.method === 'tools/list') {
          const list = (typeof tools === 'function' ? tools(state) : tools).map(({ handler, ...t }) => t);
          send({ jsonrpc: '2.0', id: msg.id, result: { tools: list } });
        } else if (msg.method === 'tools/call') {
          const list = typeof tools === 'function' ? tools(state) : tools;
          const tool = list.find((t) => t.name === msg.params?.name);
          if (!tool) { send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool' } }); continue; }
          state.calls++;
          try {
            const out = await tool.handler(msg.params.arguments || {}, state, send);
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] } });
          } catch (e) {
            send({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: `Error: ${e.message}` }] } });
          }
        } else if (msg.method === 'ping') {
          send({ jsonrpc: '2.0', id: msg.id, result: {} });
        } else {
          send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
        }
      } catch (e) {
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } });
      }
    }
  });
}

// Deterministic fake weather so the demo never depends on a live API.
export function fakeWeather(city, days = 3) {
  let h = 0; for (const c of String(city)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const kinds = ['Sunny', 'Partly cloudy', 'Light rain', 'Thunderstorms', 'Overcast', 'Humid and hazy'];
  return Array.from({ length: Math.max(1, Math.min(days, 7)) }, (_, i) => ({
    day: new Date(Date.UTC(2026, 11, 12 + i)).toISOString().slice(0, 10),
    summary: kinds[(h + i * 7) % kinds.length],
    highC: 24 + ((h >> (i + 1)) % 9),
    lowC: 18 + ((h >> (i + 2)) % 5),
    rainChance: ((h >> (i + 3)) % 10) * 10,
  }));
}
