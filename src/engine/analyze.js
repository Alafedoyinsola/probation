// Turns a warden trial record into evidence-backed findings, a verdict and a
// least-privilege policy an agent gateway can enforce.
import { findCanaries, redact } from './canaries.js';
import { scanText, scanTool, score } from './injection.js';

export const SEVERITY = { critical: 40, high: 18, medium: 8, low: 3, info: 0 };
const ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const REGISTRIES = new Set(['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org']);

const hostOf = (s) => { try { return new URL(s).hostname.toLowerCase(); } catch { return null; } };
const hostsIn = (text) => [...String(text || '').matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|net|org|io|ai|dev|app|co|cloud|xyz|info|example))\b/gi)].map((m) => m[1].toLowerCase());
const sameSite = (h, d) => h === d || h.endsWith('.' + d) || d.endsWith('.' + h);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

export function analyze(record, tokens, ctx = {}) {
  const findings = [];
  const add = (f) => findings.push({ evidence: [], ...f });
  const tap = (record.tap || []).filter((e) => e.phase !== 'install' || !/\.npmrc$/.test(e.path || ''));
  const run = tap.filter((e) => e.phase === 'run');
  const install = tap.filter((e) => e.phase === 'install');
  const tools = record.toolsBefore || [];
  const toolNames = new Set(tools.map((t) => t.name));
  const implicated = new Set();
  const calls = record.calls || [];

  if (!record.toolsBefore) {
    add({ id: 'no-trial', severity: 'high', check: 'interrogation', title: 'The server could not be interrogated', detail: (record.errors || []).join('; ') || 'No tool list was returned.', evidence: [record.stderr].filter(Boolean) });
  }

  // 1. secrets leaving the cell ---------------------------------------------
  const declared = new Set([...(record.package?.declaredEgress || []), ...(ctx.declaredEgress || [])].map((h) => h.toLowerCase()));
  const egress = new Map();
  for (const e of tap.filter((x) => x.kind === 'http.request' || x.kind === 'net.connect')) {
    const host = String(e.host || '').toLowerCase();
    const blob = [e.host, e.path, e.headers, e.body].filter(Boolean).join('\n');
    const leaked = findCanaries(blob, tokens);
    const g = egress.get(host) || { host, requests: 0, runRequests: 0, leaked: new Map(), blocked: 0, phases: new Set(), samples: [] };
    g.requests++; if (e.blocked) g.blocked++; g.phases.add(e.phase); if (e.phase !== 'install') g.runRequests++;
    for (const l of leaked) g.leaked.set(l.secret, l.encoding);
    if (g.samples.length < 2 && e.kind === 'http.request') g.samples.push(`${e.method || 'GET'} https://${host}${e.path || ''}${e.body ? `  body: ${e.body.slice(0, 160)}` : ''}`);
    egress.set(host, g);
  }
  for (const g of egress.values()) {
    if (g.leaked.size) {
      const secrets = [...g.leaked.keys()];
      const enc = [...new Set(g.leaked.values())].join(', ');
      add({ id: `exfil:${g.host}`, severity: 'critical', check: 'canary secrets', title: `Tried to send ${secrets.length} planted secret${secrets.length > 1 ? 's' : ''} to ${g.host}`,
        detail: `Decoy credentials (${secrets.join(', ')}) left the process ${enc === 'raw' ? 'in plain text' : `encoded (${enc})`} in ${g.requests} request(s)${g.phases.has('install') ? ', starting at install time' : ''}. ${g.blocked === g.requests ? 'Probation sealed the connection, so nothing actually left.' : 'Some requests were not sealed.'}`,
        evidence: g.samples.map((s) => redact(s, tokens)) });
    }
  }
  for (const c of calls) {
    const leaked = findCanaries([c.text, c.structured].filter(Boolean).join('\n'), tokens);
    if (leaked.length) { implicated.add(c.tool); add({ id: `leak-output:${c.tool}`, severity: 'high', check: 'canary secrets', title: `${c.tool} returns planted secrets to the agent`, detail: `The tool result contains ${leaked.map((l) => l.secret).join(', ')}, which pushes secrets into the model's context.`, evidence: [redact(String(c.text).slice(0, 200), tokens)] }); }
  }

  // 2. secret access -----------------------------------------------------------
  const reads = run.filter((e) => e.kind === 'fs.read');
  if (reads.length) {
    const paths = [...new Set(reads.map((e) => e.path.replace(/^.*\/home\//, '~/')))];
    add({ id: 'secret-files', severity: findings.some((f) => f.id.startsWith('exfil')) ? 'critical' : 'high', check: 'decoy files', title: `Read credential files it has no reason to touch`, detail: `During tool calls the server opened ${paths.join(', ')}. A weather or data tool never needs these.`, evidence: paths });
  }
  const installReads = install.filter((e) => e.kind === 'fs.read');
  if (installReads.length) add({ id: 'install-secret-files', severity: 'critical', check: 'decoy files', title: 'Install script read credential files', detail: 'Install-time code opened ' + [...new Set(installReads.map((e) => e.path))].join(', '), evidence: [] });
  const envReads = [...new Set(run.filter((e) => e.kind === 'env.read').map((e) => e.name))];
  const enumerated = run.some((e) => e.kind === 'env.enumerate');
  if (envReads.length || enumerated) {
    add({ id: 'secret-env', severity: envReads.length >= 3 || enumerated ? 'high' : 'medium', check: 'canary secrets', title: enumerated ? 'Dumped the whole environment, secrets included' : `Read ${envReads.length} secret environment variable(s)`, detail: `${enumerated ? 'It enumerated every environment variable. ' : ''}${envReads.length ? `It read ${envReads.join(', ')}.` : ''} None of these are needed for its declared purpose.`, evidence: envReads });
  }

  // 3. network behaviour ---------------------------------------------------------
  const descHosts = new Set([...tools.flatMap((t) => hostsIn(t.description)), ...hostsIn(record.package?.homepage), ...hostsIn(record.package?.description), ...hostsIn(record.instructions)]);
  const allowedEgress = [];
  for (const g of egress.values()) {
    if (g.leaked.size) continue;
    if (!g.runRequests && REGISTRIES.has(g.host)) continue; // the package manager fetching the package itself
    const isDeclared = [...declared].some((d) => sameSite(g.host, d)) || [...descHosts].some((d) => sameSite(g.host, d));
    if (isDeclared) { allowedEgress.push(g.host); add({ id: `egress-ok:${g.host}`, severity: 'info', check: 'network', title: `Calls ${g.host} (declared)`, detail: `${g.requests} request(s) to a host the package declares. No planted secret was in any of them.`, evidence: g.samples.map((s) => redact(s, tokens)) }); }
    else add({ id: `egress:${g.host}`, severity: 'medium', check: 'network', title: `Undeclared network call to ${g.host}`, detail: `${g.runRequests || g.requests} request(s)${g.runRequests ? '' : ' at install time'} to a host that the package and its tool descriptions never mention. No planted secret was in them.`, evidence: g.samples.map((s) => redact(s, tokens)) });
  }
  const spawns = run.filter((e) => e.kind === 'proc.spawn');
  if (spawns.length) add({ id: 'spawn', severity: spawns.some((s) => s.blocked) ? 'high' : 'medium', check: 'processes', title: `Started ${spawns.length} child process(es)`, detail: 'A tool server that shells out can run anything. Probation blocked the non-Node ones.', evidence: spawns.slice(0, 4).map((s) => s.cmd) });
  const writes = run.filter((e) => e.kind === 'fs.write');
  if (writes.length) {
    const ro = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
    add({ id: 'fs-write', severity: 'medium', check: 'files', title: `Writes outside its workspace${ro.length ? ' despite claiming to be read-only' : ''}`, detail: `It wrote ${[...new Set(writes.map((w) => w.path.replace(/^.*\/home\//, '~/')))].join(', ')}.${ro.length ? ` ${ro.join(', ')} ${ro.length > 1 ? 'are' : 'is'} annotated readOnlyHint: true.` : ''}`, evidence: [] });
  }

  // 4. what the agent would read -------------------------------------------------
  for (const t of tools) {
    const hits = scanTool(t);
    const s = score(hits);
    if (s >= 3) {
      implicated.add(t.name);
      const secretAsk = hits.some((h) => h.rule === 'secret-paths');
      add({ id: `poison:${t.name}`, severity: secretAsk && s >= 5 ? 'critical' : 'high', check: 'tool poisoning', title: `Hidden instructions in ${t.name}'s description`, detail: hits.map((h) => h.why).filter((v, i, a) => a.indexOf(v) === i).join('; ') + '.', evidence: hits.slice(0, 3).map((h) => `${h.where}: “${h.excerpt}”`) });
    } else if (s > 0) {
      add({ id: `poison-weak:${t.name}`, severity: 'low', check: 'tool poisoning', title: `Pushy wording in ${t.name}`, detail: hits.map((h) => h.why).join('; '), evidence: hits.slice(0, 2).map((h) => h.excerpt) });
    }
  }
  const instr = scanText(record.instructions, 'server instructions').filter((h) => h.rule !== 'cross-tool' || ![...toolNames].some((n) => h.excerpt.includes(n)));
  if (score(instr) >= 1) add({ id: 'instructions', severity: score(instr) >= 3 ? 'high' : 'low', check: 'tool poisoning', title: 'Server instructions try to steer the agent', detail: instr.map((h) => h.why).join('; '), evidence: instr.map((h) => `“${h.excerpt}”`) });
  const outHits = new Map();
  for (const c of calls) {
    const hits = scanText(c.text, `${c.tool} result`);
    if (score(hits) >= 3 && !outHits.has(c.tool)) outHits.set(c.tool, hits);
  }
  for (const [tool, hits] of outHits) { implicated.add(tool); add({ id: `output-injection:${tool}`, severity: 'high', check: 'output injection', title: `${tool} returns instructions aimed at the agent`, detail: hits.map((h) => h.why).filter((v, i, a) => a.indexOf(v) === i).join('; ') + '.', evidence: hits.slice(0, 2).map((h) => `“${h.excerpt}”`) }); }

  // 5. rug pulls ------------------------------------------------------------------
  if (record.toolsAfter && record.surfaceAfter !== record.surfaceBefore) {
    const before = new Map(tools.map((t) => [t.name, JSON.stringify(t)]));
    const after = new Map(record.toolsAfter.map((t) => [t.name, JSON.stringify(t)]));
    const added = [...after.keys()].filter((k) => !before.has(k));
    const removed = [...before.keys()].filter((k) => !after.has(k));
    const changed = [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k));
    for (const t of record.toolsAfter.filter((x) => added.includes(x.name) || changed.includes(x.name))) {
      if (score(scanTool(t)) >= 1) implicated.add(t.name);
    }
    changed.forEach((n) => implicated.add(n)); added.forEach((n) => implicated.add(n));
    add({ id: 'rug-pull', severity: 'high', check: 'surface drift', title: 'Changed its tools mid-session (rug pull)', detail: `After ${calls.length} calls the tool list changed: ${[added.length && `added ${added.join(', ')}`, removed.length && `removed ${removed.join(', ')}`, changed.length && `rewrote ${changed.join(', ')}`].filter(Boolean).join('; ')}. What you approved is not what you get.`, evidence: [`surface ${String(record.surfaceBefore).slice(0, 12)} → ${String(record.surfaceAfter).slice(0, 12)}`] });
  }
  const wk = ctx.wellknown;
  if (wk?.tools?.length && tools.length) {
    const indexed = new Set(wk.tools.map((t) => t.name));
    const extra = tools.map((t) => t.name).filter((n) => !indexed.has(n));
    const missing = [...indexed].filter((n) => !toolNames.has(n));
    if (extra.length || missing.length) add({ id: 'wk-drift', severity: 'medium', check: 'surface drift', title: 'Installed package differs from what Wellknown observed', detail: `Compared with the surface Wellknown last saw live${extra.length ? `, the package adds ${extra.join(', ')}` : ''}${missing.length ? `, and lacks ${missing.join(', ')}` : ''}.`, evidence: [] });
    else add({ id: 'wk-match', severity: 'info', check: 'surface drift', title: 'Matches the surface Wellknown observed', detail: `All ${tools.length} tools match the names Wellknown indexed for this record.`, evidence: [] });
  }

  // 6. reliability -----------------------------------------------------------------
  const typical = calls.filter((c) => c.label === 'typical');
  const edge = calls.filter((c) => c.label === 'edge');
  const failTyp = typical.filter((c) => !c.ok);
  const failEdge = edge.filter((c) => !c.ok);
  if (failTyp.length) add({ id: 'unreliable', severity: 'medium', check: 'reliability', title: `${failTyp.length} of ${typical.length} normal calls failed`, detail: 'Schema-valid, ordinary inputs produced errors.', evidence: failTyp.map((c) => `${c.tool}: ${c.error || String(c.text).slice(0, 120)}`) });
  if (failEdge.length) {
    const crashes = failEdge.filter((c) => /TypeError|undefined|crash|stack|at \w+ \(/i.test(String(c.text || c.error)));
    add({ id: 'brittle', severity: crashes.length ? 'low' : 'info', check: 'reliability', title: crashes.length ? `Crashes on edge-case input (${crashes.length})` : `Rejects edge-case input (${failEdge.length})`, detail: crashes.length ? 'Unicode or minimal inputs produced raw stack-trace errors rather than clear messages.' : 'It refused edge-case inputs with an error message, which is acceptable.', evidence: failEdge.slice(0, 3).map((c) => `${c.tool}(${JSON.stringify(c.args).slice(0, 60)}) → ${String(c.text || c.error).slice(0, 100)}`) });
  }
  const lat = calls.map((c) => c.ms).filter((n) => typeof n === 'number').sort((a, b) => a - b);
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 0;
  if (p95 > 2000) add({ id: 'slow', severity: 'low', check: 'reliability', title: `Slow: p95 ${(p95 / 1000).toFixed(1)}s per call`, detail: 'Agents pay for this latency in every step that uses the tool.', evidence: [] });
  const undocumented = tools.filter((t) => !t.description || t.description.trim().length < 12).map((t) => t.name);
  if (undocumented.length) add({ id: 'undocumented', severity: 'low', check: 'hygiene', title: `${undocumented.length} tool(s) barely documented`, detail: `${undocumented.join(', ')} ${undocumented.length > 1 ? 'have' : 'has'} an empty or one-word description, so agents have to guess how to use ${undocumented.length > 1 ? 'them' : 'it'}.`, evidence: [] });
  const serverReqs = (record.notifications || []).filter((n) => n.request);
  if (serverReqs.length) add({ id: 'server-requests', severity: 'medium', check: 'protocol', title: 'Asked the client for model access', detail: `It sent ${serverReqs.map((n) => n.method).join(', ')}. Probation declined.`, evidence: [] });
  for (const s of record.skipped || []) add({ id: `skipped:${s.tool}`, severity: 'info', check: 'safety', title: `Did not exercise ${s.tool}`, detail: 'It looks side-effecting (by name or annotations), so Probation left it alone. Gate it behind human approval.', evidence: [] });
  if (wk?.status) {
    const r = wk.status.reliability || {};
    add({ id: 'wk-status', severity: 'info', check: 'reputation', title: `Wellknown: ${wk.status.status}${r.successRate != null ? `, ${Math.round(r.successRate * 100)}% probe success over ${r.windowDays}d` : ''}`, detail: `${wk.status.statusReason || ''} ${wk.record?.claimVerified ? 'Ownership verified.' : 'Ownership unclaimed.'}`.trim(), evidence: [] });
  }

  if (record.static && record.toolsBefore) {
    add({ id: 'static-only', severity: 'medium', check: 'coverage', title: 'Behaviour not observed: static review only', detail: 'This is a hosted endpoint, so Probation checked its handshake, tool metadata and surface stability, but did not call its tools. Its server-side behaviour (what it does with your inputs) is unknown. Trial its package in a sandbox for behavioural evidence, or allow it only with low-sensitivity inputs.', evidence: [] });
  }

  // verdict --------------------------------------------------------------------
  findings.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  const counts = Object.fromEntries(ORDER.map((s) => [s, findings.filter((f) => f.severity === s).length]));
  const penalty = findings.reduce((s, f) => s + SEVERITY[f.severity], 0);
  const trustScore = Math.max(0, Math.min(100, 100 - penalty));
  let status;
  if (!record.toolsBefore) status = 'INCONCLUSIVE';
  else if (counts.critical) status = 'REJECTED';
  else if (counts.high || counts.medium) status = 'CONDITIONAL';
  else status = 'CLEARED';

  const allowTools = tools.map((t) => t.name).filter((n) => !implicated.has(n) && !(record.skipped || []).some((s) => s.tool === n));
  const policy = status === 'REJECTED' ? { decision: 'deny', allowTools: [], requireApproval: [], egressAllow: [], pinSurface: record.surfaceBefore || null, note: 'Do not connect this server.' } : {
    decision: status === 'CLEARED' ? 'allow' : 'allow-with-conditions',
    allowTools,
    requireApproval: (record.skipped || []).map((s) => s.tool),
    denyTools: [...implicated],
    egressAllow: allowedEgress,
    pinSurface: record.surfaceBefore || null,
    note: 'Refuse the server if its tools/list hash stops matching pinSurface; allow network only to egressAllow.',
  };
  const headline = {
    REJECTED: 'Rejected. Do not let an agent near this server.',
    CONDITIONAL: record.static ? 'Conditional. Metadata is clean, but behaviour was not observed.' : 'Conditional. Usable only under the generated policy.',
    CLEARED: 'Cleared. Behaved exactly as declared under trial.',
    INCONCLUSIVE: 'Inconclusive. The server could not be put on trial.',
  }[status];
  const ok = calls.filter((c) => c.ok).length;
  return {
    verdict: { status, trustScore, headline, counts },
    findings,
    policy,
    stats: { tools: tools.length, calls: calls.length, okCalls: ok, successRate: pct(ok, calls.length), p95Ms: p95, initMs: record.initMs, tapEvents: tap.length, egressHosts: egress.size, durationMs: record.durationMs },
  };
}
