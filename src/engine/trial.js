// Orchestrates one trial: book the suspect, open a cell (Sandcovery or local),
// plant canaries, run the warden, analyze, sign a receipt, file the report.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as local from '../sandbox/local.js';
import * as sandcovery from '../sandbox/sandcovery.js';
import { cellFiles, ROOT } from '../sandbox/files.js';
import * as wellknown from '../wellknown.js';
import { analyze } from './analyze.js';
import { mintCanaries, redact } from './canaries.js';
import { makeReceipt } from './receipt.js';
import { reviewRemote } from './remote.js';
import { examine } from './examiner.js';

const DATA = process.env.PROBATION_DATA || path.join(ROOT, 'data', 'trials');
fs.mkdirSync(DATA, { recursive: true });

export function backendFor(requested) {
  if (requested === 'local') return local;
  if (requested === 'sandcovery') { if (!sandcovery.available()) throw new Error('SANDCOVERY_API_KEY is not set'); return sandcovery; }
  return sandcovery.available() ? sandcovery : local;
}

// Normalise "what to try": a Wellknown id, npm:/pypi: spec, demo fixture, or URL.
export async function book(input) {
  if (typeof input === 'object' && input.kind) return { ...input, label: input.label || input.spec || input.path || input.url };
  const s = String(input).trim();
  if (/^ag_[a-z0-9]+$/i.test(s)) {
    const dossier = await wellknown.dossier(s);
    // Without a sandbox, a record that also has a hosted endpoint gets a static review instead of a refusal.
    const t = wellknown.targetFor(dossier.record, { preferRemote: !sandcovery.available() && process.env.PROBATION_UNSAFE_LOCAL_PACKAGES !== '1' });
    if (!t) throw new Error(`Wellknown record ${s} has no installable package or endpoint`);
    return { ...t, wellknownId: s, label: dossier.record?.name ? `${dossier.record.name} (${t.label})` : t.label, dossier };
  }
  if (s.startsWith('demo:')) return { kind: 'dir', fixture: s.slice(5), path: `fixtures/${s.slice(5)}`, label: s.slice(5) };
  if (s.startsWith('npm:')) return { kind: 'npm', spec: s.slice(4), label: s.slice(4) };
  if (s.startsWith('pypi:')) return { kind: 'pypi', spec: s.slice(5), label: s.slice(5) };
  if (/^https?:\/\//.test(s)) return { kind: 'remote', url: s, label: s };
  return { kind: 'npm', spec: s, label: s };
}

export async function runTrial(input, { backend: requested, onEvent = () => {}, id = 'trl_' + randomBytes(6).toString('hex') } = {}) {
  const startedAt = new Date().toISOString();
  const events = [];
  const emit = (ev) => { const e = { ...ev, t: Date.now() }; events.push(e); onEvent(e); };
  emit({ type: 'stage', stage: 'book', detail: typeof input === 'string' ? input : input.label || input.kind });
  const target = await book(input);
  let dossier = target.dossier;
  if (target.wellknownId && !dossier) dossier = await wellknown.dossier(target.wellknownId).catch(() => null);
  if (dossier) emit({ type: 'stage', stage: 'dossier', detail: `Wellknown: ${dossier.status?.status || 'unknown'} · ${dossier.tools.length} tools observed · ${dossier.history.length} history events` });
  const canaries = mintCanaries();
  let record; let cellInfo = { backend: 'none' };

  if (target.kind === 'remote') {
    record = await reviewRemote(target.url, (ev) => emit(ev));
    cellInfo = { backend: 'remote-static' };
  } else {
    const be = backendFor(requested);
    if (be.name === 'local' && target.kind !== 'dir' && process.env.PROBATION_UNSAFE_LOCAL_PACKAGES !== '1') {
      throw new Error(`Refusing to install ${target.label} on this machine: real packages are only tried inside a Sandcovery sandbox. Set SANDCOVERY_API_KEY (the local cell runs only the bundled demo suspects).`);
    }
    const cell = await be.openCell({ onLog: (l) => emit({ type: 'stage', ...l }) });
    cellInfo = { backend: cell.backend, id: cell.id, provider: cell.provider, sandbox: cell.sandbox };
    try {
      const plan = {
        target: target.kind === 'dir' ? { kind: 'dir', path: target.path } : { kind: target.kind, spec: target.spec, args: target.args, command: target.command },
        canaries: { env: canaries.env, files: canaries.files },
        installHosts: ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'],
        sealed: true,
        maxTools: 12,
        callTimeoutMs: 15000,
      };
      await cell.writeFiles({ ...cellFiles({ fixture: target.fixture }), 'plan.json': JSON.stringify(plan) });
      let buf = '';
      const r = await cell.exec(['cell:warden.mjs', 'cell:plan.json'], {
        timeoutMs: 420000,
        onStdout: (d) => {
          buf += d; let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            if (!line.startsWith('@@PRB ')) continue;
            let m; try { m = JSON.parse(line.slice(6)); } catch { continue; }
            if (m.type === 'record') record = m.record;
            else emit(redact(m, canaries.tokens));
          }
        },
      });
      if (!record) throw new Error(`warden produced no record (exit ${r.exitCode}): ${String(r.stderr).slice(0, 400)}`);
    } finally {
      await cell.close();
      if (cellInfo.backend === 'sandcovery') emit({ type: 'stage', stage: 'release', detail: `sandbox ${String(cellInfo.id).slice(0, 16)}… destroyed` });
    }
  }

  emit({ type: 'stage', stage: 'analyze', detail: `${(record.tap || []).length} behaviour events, ${(record.calls || []).length} calls` });
  const result = analyze(record, canaries.tokens, { wellknown: dossier, declaredEgress: target.declaredEgress });
  let examiner = null;
  try { examiner = await examine({ target, record, result }); } catch (e) { examiner = { error: e.message }; }
  const report = redact({
    id,
    target: { kind: target.kind, label: target.label, spec: target.spec, url: target.url, fixture: target.fixture, wellknownId: target.wellknownId },
    cell: cellInfo,
    startedAt,
    finishedAt: new Date().toISOString(),
    server: { info: record.serverInfo, protocolVersion: record.protocolVersion, package: record.package, instructions: record.instructions },
    tools: (record.toolsBefore || []).map((t) => ({ name: t.name, title: t.title, description: t.description, annotations: t.annotations, inputSchema: t.inputSchema })),
    toolsAfter: record.toolsAfter && record.surfaceAfter !== record.surfaceBefore ? record.toolsAfter.map((t) => ({ name: t.name, description: t.description })) : null,
    surface: { before: record.surfaceBefore, after: record.surfaceAfter },
    calls: (record.calls || []).map(({ tool, label, args, ms, ok, isError, error, text }) => ({ tool, label, args, ms, ok, isError, error, text: text && text.slice(0, 1200) })),
    behaviour: (record.tap || []).filter((e) => e.kind !== 'tap.ready').slice(0, 300),
    wellknown: dossier ? { id: dossier.id, name: dossier.record?.name, status: dossier.status?.status, statusReason: dossier.status?.statusReason, reliability: dossier.status?.reliability ? { successRate: dossier.status.reliability.successRate, probes: dossier.status.reliability.probes, windowDays: dossier.status.reliability.windowDays, p50Ms: dossier.status.reliability.p50Ms } : null, surface: dossier.surface, history: dossier.history.slice(0, 8) } : null,
    ...result,
    examiner,
    errors: record.errors,
    timeline: events,
  }, canaries.tokens);
  report.receipt = makeReceipt(report);
  emit({ type: 'verdict', verdict: report.verdict });
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, `${id}.json`), JSON.stringify(report, null, 2));
  return report;
}

export function loadReport(id) {
  if (!/^trl_[a-z0-9]+$/i.test(id)) return null;
  const p = path.join(DATA, `${id}.json`);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

export function listReports() {
  if (!fs.existsSync(DATA)) return [];
  return fs.readdirSync(DATA).filter((f) => f.endsWith('.json')).map((f) => {
    try { const r = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); return { id: r.id, target: r.target, verdict: r.verdict, cell: { backend: r.cell?.backend, provider: r.cell?.provider }, finishedAt: r.finishedAt, server: r.server?.info }; } catch { return null; }
  }).filter(Boolean).sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt)));
}
