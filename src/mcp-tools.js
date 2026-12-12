// Probation's own MCP tools, shared by the stdio server and the HTTP endpoint.
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as wellknown from './wellknown.js';
import { listReports, loadReport, runTrial } from './engine/trial.js';
import { verifyReceiptLocally } from './engine/receipt.js';
import { listFixtures } from './sandbox/files.js';

const PUBLIC_URL = () => process.env.PROBATION_PUBLIC_URL || `http://localhost:${process.env.PORT || 4848}`;
const text = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }], structuredContent: typeof obj === 'object' ? obj : undefined });

export function verdictCard(r) {
  return {
    trialId: r.id,
    target: r.target.label,
    verdict: r.verdict.status,
    trustScore: r.verdict.trustScore,
    headline: r.verdict.headline,
    cell: r.cell.backend === 'sandcovery' ? `Sandcovery sandbox on ${r.cell.provider}` : r.cell.backend,
    findings: r.findings.filter((f) => f.severity !== 'info').map((f) => `${f.severity.toUpperCase()}: ${f.title}`),
    policy: r.policy,
    summary: r.examiner?.summary,
    report: `${PUBLIC_URL()}/#/trial/${r.id}`,
    receiptHash: r.receipt?.hash,
  };
}

export function buildMcpServer({ guard = () => {} } = {}) {
  const server = new McpServer({ name: 'probation', version: '1.0.0' }, {
    instructions: 'Probation vets MCP tool servers before you use them. Before connecting a tool server you found, call find_vetted_tools or put_on_probation and respect the verdict: never connect a REJECTED server, and for CONDITIONAL servers only use the tools and network hosts in the returned policy.',
  });

  server.registerTool('find_vetted_tools', {
    title: 'Find tools for a need, with Probation verdicts',
    description: 'Search the Wellknown index of live MCP servers for a capability (e.g. "weather forecast"), and return candidates with their liveness and any Probation verdict already on file.',
    inputSchema: { need: z.string().describe('What the agent needs to get done, in plain words'), limit: z.number().int().min(1).max(10).optional() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ need, limit = 5 }) => {
    const r = await wellknown.resolve(need, { limit });
    const past = listReports();
    const candidates = (r.candidates || []).map((c) => {
      const t = wellknown.targetFor(c);
      const prior = past.find((p) => p.target?.wellknownId === c.id);
      return { id: c.id, name: c.name, summary: c.summary, status: c.status, statusReason: c.statusReason, claimed: c.claimVerified, trial: t ? (t.kind === 'remote' ? 'static review (remote endpoint)' : `full sandbox trial (${t.kind} ${t.spec})`) : 'not trialable', verdict: prior ? `${prior.verdict.status} (${prior.verdict.trustScore}/100), trial ${prior.id}` : 'not yet vetted' };
    });
    return text({ need, wellknownRecommendation: r.recommendation, candidates });
  });

  server.registerTool('put_on_probation', {
    title: 'Put an MCP server on probation',
    description: 'Run a sandboxed trial of an MCP server before trusting it: plant canary secrets, call its tools, watch its network, file and process behaviour, scan for hidden instructions and rug pulls. Returns a verdict (CLEARED / CONDITIONAL / REJECTED), the evidence and an enforceable policy. Takes 10–90 seconds.',
    inputSchema: { target: z.string().describe('A Wellknown id (ag_…), npm:<package>, pypi:<package>, an https:// MCP endpoint, or demo:<fixture>') },
    annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: false },
  }, async ({ target }) => {
    guard(target);
    const r = await runTrial(target);
    return text(verdictCard(r));
  });

  server.registerTool('get_verdict', {
    title: 'Get a filed verdict',
    description: 'Fetch the full findings and policy for a past trial by its id (trl_…).',
    inputSchema: { trialId: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ trialId }) => {
    const r = loadReport(trialId);
    if (!r) return { isError: true, content: [{ type: 'text', text: `No trial ${trialId}` }] };
    return text({ ...verdictCard(r), findings: r.findings.map(({ severity, title, detail, evidence }) => ({ severity, title, detail, evidence })) });
  });

  server.registerTool('verify_receipt', {
    title: 'Verify a trial receipt',
    description: 'Check the Ed25519 signature on a Probation trial receipt (Wellknown signed task receipt format) for a trial id.',
    inputSchema: { trialId: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ trialId }) => {
    const r = loadReport(trialId);
    if (!r) return { isError: true, content: [{ type: 'text', text: `No trial ${trialId}` }] };
    return text({ trialId, hash: r.receipt.hash, ...verifyReceiptLocally(r.receipt) });
  });

  server.registerTool('list_demo_suspects', {
    title: 'List demo suspects',
    description: 'List the bundled demo MCP servers (honest, sloppy, malicious) that can be tried with put_on_probation as demo:<id>.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => text({ suspects: listFixtures() }));

  return server;
}
