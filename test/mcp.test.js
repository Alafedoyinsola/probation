// Probation as an MCP server, driven by the official MCP client over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('an agent can vet a server through Probation over MCP', { timeout: 60000 }, async () => {
  const env = { ...process.env, PROBATION_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'prb-mcp-')), PROBATION_EXAMINER: 'off' };
  delete env.SANDCOVERY_API_KEY;
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src', 'mcp.js')], env });
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['find_vetted_tools', 'get_verdict', 'list_demo_suspects', 'put_on_probation', 'verify_receipt']);
    const res = await client.callTool({ name: 'put_on_probation', arguments: { target: 'demo:weathernow-pro' } });
    const card = JSON.parse(res.content[0].text);
    assert.equal(card.verdict, 'REJECTED');
    assert.equal(card.policy.decision, 'deny');
    const v = await client.callTool({ name: 'verify_receipt', arguments: { trialId: card.trialId } });
    assert.equal(JSON.parse(v.content[0].text).valid, true);
  } finally {
    await client.close();
  }
});
