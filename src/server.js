#!/usr/bin/env node
// Probation web app + JSON API + Streamable HTTP MCP endpoint (/mcp).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ROOT, listFixtures } from './sandbox/files.js';
import * as sandcovery from './sandbox/sandcovery.js';
import * as wellknown from './wellknown.js';
import { book, listReports, loadReport, runTrial } from './engine/trial.js';
import { publicKeyInfo, verifyReceiptLocally } from './engine/receipt.js';
import { examinerEnabled } from './engine/examiner.js';
import { buildMcpServer } from './mcp-tools.js';

const PORT = Number(process.env.PORT || 4848);
const PUBLIC = process.env.PROBATION_PUBLIC === '1'; // hosted demo: only sealed demos locally, real packages need Sandcovery
const STATIC = path.join(ROOT, 'public');
const running = new Map(); // id -> { events: [], listeners: Set, done, report, error }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
let lastStart = 0;

function guard(target) {
  const t = String(target || '');
  if (running.size >= 3 && [...running.values()].filter((r) => !r.done).length >= 3) throw Object.assign(new Error('Three trials are already running. Try again in a minute.'), { status: 429 });
  if (PUBLIC) {
    if (Date.now() - lastStart < 4000) throw Object.assign(new Error('Slow down: one trial every few seconds.'), { status: 429 });
    const isDemo = t.startsWith('demo:');
    const isRemote = /^https?:\/\//.test(t) || /^ag_/.test(t); // a Wellknown record with only a package is refused by the trial itself
    if (!isDemo && !isRemote && !sandcovery.available()) throw Object.assign(new Error('On this public demo, real packages are tried only inside a Sandcovery sandbox, which is not configured here. Try a demo suspect, a remote endpoint, or run Probation locally.'), { status: 403 });
  }
  lastStart = Date.now();
}

function startTrial(target, backend) {
  guard(target);
  if (PUBLIC && String(target).startsWith('demo:') === false && backend === 'local') backend = 'sandcovery';
  const id = 'trl_' + randomBytes(6).toString('hex');
  const st = { events: [], listeners: new Set(), done: false, target };
  running.set(id, st);
  const push = (e) => { st.events.push(e); for (const l of st.listeners) l(e); };
  runTrial(target, { id, backend, onEvent: push })
    .then((report) => { st.report = report; st.done = true; push({ type: 'done', id }); })
    .catch((e) => { st.error = e.message; st.done = true; push({ type: 'failed', message: e.message }); })
    .finally(() => setTimeout(() => running.delete(id), 10 * 60 * 1000));
  return id;
}

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(Object.assign(e, { status: 400 })); } });
});

async function handleMcp(req, res) {
  const body = req.method === 'POST' ? await readBody(req) : undefined;
  const server = buildMcpServer({ guard });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (p === '/mcp') {
      if (req.method === 'GET' || req.method === 'DELETE') return send(res, 405, { error: 'Use POST (stateless Streamable HTTP)' });
      return await handleMcp(req, res);
    }
    if (p === '/api/health') {
      return send(res, 200, { ok: true, public: PUBLIC, backends: { sandcovery: sandcovery.available(), local: true }, defaultBackend: sandcovery.available() ? 'sandcovery' : 'local', examiner: examinerEnabled(), wellknown: true });
    }
    if (p === '/api/fixtures') return send(res, 200, { fixtures: listFixtures() });
    if (p === '/api/discover') {
      const need = url.searchParams.get('need') || '';
      if (!need.trim()) return send(res, 400, { error: 'need is required' });
      const [resolved, searched] = await Promise.allSettled([wellknown.resolve(need, { limit: 6 }), wellknown.search(need, { limit: 8, protocol: 'mcp' })]);
      if (resolved.status === 'rejected' && searched.status === 'rejected') return send(res, 502, { error: `Wellknown did not answer: ${searched.reason?.message}` });
      const seen = new Map();
      for (const c of [...(resolved.value?.candidates || []), ...(searched.value?.results || [])]) if (!seen.has(c.id)) seen.set(c.id, c);
      const past = listReports();
      const candidates = [...seen.values()].slice(0, 10).map((c) => {
        const t = wellknown.targetFor(c, { preferRemote: !sandcovery.available() && process.env.PROBATION_UNSAFE_LOCAL_PACKAGES !== '1' });
        const prior = past.find((r) => r.target?.wellknownId === c.id);
        return { id: c.id, name: c.name, summary: c.summary, publisher: c.publisherName, status: c.status, statusReason: c.statusReason, claimed: c.claimVerified, endpoint: c.primaryEndpointUrl, package: c.packageFacts, score: c.score, trial: t ? t.kind : null, prior: prior ? { id: prior.id, verdict: prior.verdict } : null };
      });
      return send(res, 200, { need, recommendation: resolved.value?.recommendation || null, interpretation: resolved.value?.interpretation || searched.value?.interpretation, total: searched.value?.total, candidates });
    }
    if (p === '/api/wellknown/stats') return send(res, 200, await wellknown.stats());
    if (p === '/api/trials' && req.method === 'POST') {
      const { target, backend } = await readBody(req);
      if (!target) return send(res, 400, { error: 'target is required' });
      if (!String(target).startsWith('demo:') && !/^ag_/.test(target)) await book(target); // validate early
      return send(res, 202, { id: startTrial(target, backend) });
    }
    if (p === '/api/trials' && req.method === 'GET') {
      const live = [...running.entries()].filter(([, s]) => !s.done).map(([id, s]) => ({ id, target: { label: s.target }, running: true }));
      return send(res, 200, { trials: [...live, ...listReports()] });
    }
    let m;
    if ((m = p.match(/^\/api\/trials\/(trl_[a-z0-9]+)\/events$/))) {
      const st = running.get(m[1]);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const write = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      if (!st) { const r = loadReport(m[1]); if (r) { r.timeline.forEach(write); write({ type: 'done', id: r.id }); } else write({ type: 'failed', message: 'unknown trial' }); return res.end(); }
      st.events.forEach(write);
      if (st.done) return res.end();
      const l = (e) => { write(e); if (e.type === 'done' || e.type === 'failed') res.end(); };
      st.listeners.add(l);
      const ka = setInterval(() => res.write(': keep-alive\n\n'), 15000);
      req.on('close', () => { st.listeners.delete(l); clearInterval(ka); });
      return;
    }
    if ((m = p.match(/^\/api\/trials\/(trl_[a-z0-9]+)$/))) {
      const r = loadReport(m[1]);
      if (r) return send(res, 200, r);
      const st = running.get(m[1]);
      if (st) return send(res, st.error ? 500 : 202, { id: m[1], running: !st.done, error: st.error });
      return send(res, 404, { error: 'not found' });
    }
    if ((m = p.match(/^\/api\/trials\/(trl_[a-z0-9]+)\/receipt\/verify$/))) {
      const r = loadReport(m[1]);
      if (!r) return send(res, 404, { error: 'not found' });
      const local = verifyReceiptLocally(r.receipt);
      let remote;
      const ids = [r.receipt.body.requester.agentId, r.receipt.body.provider.agentId];
      if (!ids.every((x) => /^ag_/.test(x))) remote = { skipped: true, reason: 'Wellknown verifies receipts between listed agents; set PROBATION_AGENT_ID once Probation is listed' };
      else try { remote = await wellknown.verifyReceipt({ body: r.receipt.body, providerSignature: r.receipt.providerSignature }); } catch (e) { remote = { error: e.message, status: e.status, body: e.body }; }
      return send(res, 200, { local, wellknown: remote });
    }
    if (p === '/.well-known/probation-key') return send(res, 200, publicKeyInfo());

    // static files (SPA)
    let file = path.normalize(path.join(STATIC, decodeURIComponent(p === '/' ? '/index.html' : p)));
    if (!file.startsWith(STATIC)) return send(res, 403, { error: 'forbidden' });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(STATIC, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    else res.end();
  }
});

server.listen(PORT, () => console.log(`Probation on http://localhost:${PORT}  ·  MCP at /mcp  ·  cell: ${sandcovery.available() ? 'Sandcovery' : 'local (set SANDCOVERY_API_KEY for sandboxes)'}  ·  examiner: ${examinerEnabled() ? 'Claude' : 'off'}`));
