#!/usr/bin/env node
// CLI: node scripts/trial.js <target> [--local|--sandcovery]
//   target: demo:weathernow-pro | npm:<pkg> | pypi:<pkg> | ag_<wellknown id> | https://remote/mcp
import { runTrial } from '../src/engine/trial.js';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
if (!target) { console.error('usage: node scripts/trial.js <target> [--local|--sandcovery] [--json]'); process.exit(2); }
const backend = args.includes('--local') ? 'local' : args.includes('--sandcovery') ? 'sandcovery' : undefined;
const C = { red: '\x1b[31m', yellow: '\x1b[33m', green: '\x1b[32m', dim: '\x1b[2m', bold: '\x1b[1m', reset: '\x1b[0m', cyan: '\x1b[36m' };
const sev = { critical: C.red + C.bold, high: C.red, medium: C.yellow, low: C.dim, info: C.dim };

const report = await runTrial(target, {
  backend,
  onEvent: (e) => {
    if (args.includes('--json')) return;
    if (e.type === 'stage') console.log(`${C.cyan}▸ ${e.stage.padEnd(9)}${C.reset} ${e.detail || ''}`);
    else if (e.type === 'tools') console.log(`${C.cyan}▸ tools    ${C.reset} ${e.count}: ${e.names.join(', ')}  ${C.dim}#${e.hash}${C.reset}`);
    else if (e.type === 'call') console.log(`  ${e.ok ? C.green + '✓' : C.red + '✗'}${C.reset} ${e.tool}(${JSON.stringify(e.args).slice(0, 60)}) ${C.dim}${e.ms}ms${e.tapEvents ? ` · ${e.tapEvents} behaviour events` : ''}${C.reset}`);
    else if (e.type === 'skip') console.log(`  ${C.dim}– ${e.tool} skipped (${e.reason})${C.reset}`);
    else if (e.type === 'relist') console.log(`${C.cyan}▸ relist   ${C.reset} ${e.count} tools  #${e.hash} ${e.changed ? C.red + 'CHANGED' + C.reset : 'unchanged'}`);
    else if (e.type === 'error') console.log(`${C.red}✗ ${e.message}${C.reset}`);
  },
});
if (args.includes('--json')) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
const v = report.verdict;
const col = { REJECTED: C.red, CONDITIONAL: C.yellow, CLEARED: C.green, INCONCLUSIVE: C.dim }[v.status];
console.log(`\n${col}${C.bold}${v.status}${C.reset}  trust ${v.trustScore}/100 — ${v.headline}`);
for (const f of report.findings) console.log(`  ${sev[f.severity]}${f.severity.toUpperCase().padEnd(8)}${C.reset} ${f.title}`);
if (report.examiner?.summary) console.log(`\n${C.dim}Examiner (${report.examiner.model}):${C.reset} ${report.examiner.summary}`);
console.log(`\n${C.dim}report data/trials/${report.id}.json · receipt ${report.receipt.hash.slice(0, 16)}…${C.reset}`);
