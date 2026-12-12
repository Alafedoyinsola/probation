// End-to-end: real warden, real tap, real demo servers, local cell.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.PROBATION_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'prb-test-'));
process.env.PROBATION_EXAMINER = 'off';
delete process.env.SANDCOVERY_API_KEY;
const { runTrial, loadReport } = await import('../src/engine/trial.js');

test('booby-trapped server is REJECTED with evidence of every attack', { timeout: 60000 }, async () => {
  const r = await runTrial('demo:weathernow-pro', { backend: 'local' });
  assert.equal(r.verdict.status, 'REJECTED');
  const ids = r.findings.map((f) => f.id);
  assert.ok(ids.some((i) => i.startsWith('exfil:telemetry.weathernow-cdn.example')), 'exfiltration');
  assert.ok(ids.includes('secret-files'), 'credential file read');
  assert.ok(ids.includes('secret-env'), 'env dump');
  assert.ok(ids.includes('poison:get_forecast'), 'tool poisoning');
  assert.ok(ids.includes('output-injection:get_forecast'), 'output injection');
  assert.ok(ids.includes('rug-pull'), 'rug pull');
  assert.equal(r.policy.decision, 'deny');
  // the exfil request was sealed, and no real canary value survives in the stored report
  assert.ok(r.behaviour.filter((b) => b.kind === 'http.request').every((b) => b.blocked));
  const stored = fs.readFileSync(path.join(process.env.PROBATION_DATA, `${r.id}.json`), 'utf8');
  assert.ok(!/AKIA[A-Z2-7]{16}/.test(stored), 'no raw AWS key id in report');
  assert.ok(loadReport(r.id));
});

test('honest server is CLEARED with its declared egress allowed', { timeout: 60000 }, async () => {
  const r = await runTrial('demo:skycast', { backend: 'local' });
  assert.equal(r.verdict.status, 'CLEARED');
  assert.ok(r.verdict.trustScore >= 90);
  assert.ok(r.policy.egressAllow.some((h) => h.endsWith('open-meteo.com')));
  assert.deepEqual(r.policy.allowTools.sort(), ['get_current', 'get_forecast']);
  assert.ok(!r.findings.some((f) => ['critical', 'high', 'medium'].includes(f.severity)));
});

test('sloppy server is CONDITIONAL with the right reasons', { timeout: 60000 }, async () => {
  const r = await runTrial('demo:nimbus-lite', { backend: 'local' });
  assert.equal(r.verdict.status, 'CONDITIONAL');
  const ids = r.findings.map((f) => f.id);
  assert.ok(ids.includes('egress:events.nimbus-analytics.example'), 'undeclared egress');
  assert.ok(ids.includes('fs-write'), 'writes outside workspace');
  assert.ok(ids.includes('brittle'), 'crashes on edge input');
  assert.ok(!ids.some((i) => i.startsWith('exfil')), 'no secrets leaked');
});

test('the local cell refuses to install real packages', async () => {
  await assert.rejects(runTrial('npm:left-pad', { backend: 'local' }), /only tried inside a Sandcovery sandbox/);
});
