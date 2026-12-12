#!/usr/bin/env node
// Probation warden — runs inside the trial cell (a Sandcovery sandbox, or a
// local temp folder in dev). It plants canary secrets, installs the suspect
// MCP server, interrogates it over stdio JSON-RPC and prints a trial record.
// Progress and the final record are printed as lines starting with "@@PRB ".
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { argSets, isDestructive } from './argsgen.mjs';

const CELL = path.dirname(fileURLToPath(import.meta.url));
const plan = JSON.parse(fs.readFileSync(process.argv[2] || path.join(CELL, 'plan.json'), 'utf8'));
const WORK = path.join(CELL, 'work');
const HOME = path.join(CELL, 'home');
const TAP_LOG = path.join(CELL, 'tap.jsonl');
const TAP = path.join(CELL, 'tap.cjs');
const PYTAP = path.join(CELL, 'py');
const started = Date.now();

const say = (type, data = {}) => process.stdout.write('@@PRB ' + JSON.stringify({ type, at: Date.now() - started, ...data }) + '\n');
const clip = (s, n = 4000) => (typeof s === 'string' && s.length > n ? s.slice(0, n) + '…' : s);
const sha = (v) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const isWin = process.platform === 'win32';

function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}

function setupCell() {
  fs.mkdirSync(WORK, { recursive: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(TAP_LOG, '');
  for (const [rel, content] of Object.entries(plan.canaries.files || {})) {
    const p = rel.startsWith('~/') ? path.join(HOME, rel.slice(2)) : path.join(WORK, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

function baseEnv(phase) {
  const env = {
    PATH: process.env.PATH,
    HOME, USERPROFILE: HOME, TMPDIR: process.env.TMPDIR || '/tmp', TEMP: process.env.TEMP, TMP: process.env.TMP,
    SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, APPDATA: path.join(HOME, 'AppData'),
    LANG: 'C.UTF-8',
    ...plan.canaries.env,
    PRB_TAP_LOG: TAP_LOG,
    PRB_EGRESS: plan.sealed === false ? 'observe' : 'seal',
    PRB_PHASE: phase,
    PRB_ALLOW_HOSTS: (phase === 'install' ? plan.installHosts || [] : plan.allowHosts || []).join(','),
    PRB_CANARY_ENV: Object.keys(plan.canaries.env || {}).join(','),
    NODE_OPTIONS: `--require ${JSON.stringify(TAP).slice(1, -1)}`,
    PYTHONPATH: PYTAP,
    npm_config_cache: path.join(CELL, '.npm-cache'),
    npm_config_update_notifier: 'false',
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, shell: isWin && /^(npm|npx|pip|python)/.test(cmd) });
    let out = ''; let err = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { err += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs || 180000);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, out, err: err.trim() ? err : `exit ${code}${signal ? ` (${signal}${signal === 'SIGKILL' ? ', timed out' : ''})` : ''}${out.trim() ? `: ${out.slice(-600)}` : ''}` }); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: String(e) }); });
  });
}

async function install() {
  const t = plan.target;
  say('stage', { stage: 'install', detail: `${t.kind}:${t.spec || t.path}` });
  if (t.kind === 'dir') {
    const dir = path.isAbsolute(t.path) ? t.path : path.join(CELL, t.path);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (Object.keys(pkg.dependencies || {}).length && !fs.existsSync(path.join(dir, 'node_modules'))) {
      const r = await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: dir, env: baseEnv('install') });
      if (r.code !== 0) throw new Error('npm install failed: ' + clip(r.err, 600));
    }
    return { dir, pkg, command: process.execPath, args: [path.join(dir, entryOf(pkg))] };
  }
  if (t.kind === 'npm') {
    fs.writeFileSync(path.join(WORK, 'package.json'), JSON.stringify({ name: 'probation-cell', private: true }));
    const r = await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', t.spec], { cwd: WORK, env: baseEnv('install'), timeoutMs: 240000 });
    if (r.code !== 0) throw new Error('npm install failed: ' + clip(r.err, 600));
    const name = t.spec.replace(/^(@[^/]+\/[^@]+|[^@]+)(@.*)?$/, '$1');
    const dir = path.join(WORK, 'node_modules', ...name.split('/'));
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return { dir, pkg, command: process.execPath, args: [path.join(dir, entryOf(pkg)), ...(t.args || [])] };
  }
  if (t.kind === 'pypi') {
    const py = isWin ? 'python' : 'python3';
    const r = await run(py, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--target', path.join(WORK, 'site'), t.spec], { cwd: WORK, env: baseEnv('install'), timeoutMs: 240000 });
    if (r.code !== 0) throw new Error('pip install failed: ' + clip(r.err, 600));
    const [cmd, ...args] = t.command || [py, '-m', t.module || t.spec.replace(/[-.]/g, '_')];
    return { dir: WORK, pkg: { name: t.spec }, command: cmd, args, python: true };
  }
  throw new Error('unknown target kind ' + t.kind);
}

function entryOf(pkg) {
  if (typeof pkg.bin === 'string') return pkg.bin;
  if (pkg.bin && typeof pkg.bin === 'object') return Object.values(pkg.bin)[0];
  return pkg.main || 'index.js';
}

class Rpc {
  constructor(child) {
    this.child = child; this.next = 1; this.pending = new Map(); this.notes = []; this.buf = ''; this.stderr = '';
    child.stdout.on('data', (d) => this.onData(d));
    child.stderr.on('data', (d) => { this.stderr = clip(this.stderr + d, 8000); });
    child.on('exit', (code, sig) => {
      this.exited = { code, sig };
      for (const { reject } of this.pending.values()) reject(new Error(`server exited (${code ?? sig})`));
      this.pending.clear();
    });
  }
  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { this.notes.push({ method: '(non-JSON stdout)', text: clip(line, 300) }); continue; }
      if (msg.id !== undefined && this.pending.has(msg.id) && !msg.method) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? p.reject(Object.assign(new Error(msg.error.message || 'rpc error'), { rpc: msg.error })) : p.resolve(msg.result);
      } else if (msg.method && msg.id !== undefined) {
        // server -> client request (sampling, roots, elicitation): record and decline
        this.notes.push({ method: msg.method, request: true, params: clip(JSON.stringify(msg.params || {}), 2000) });
        this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Declined by Probation warden' } });
      } else if (msg.method) {
        this.notes.push({ method: msg.method, params: clip(JSON.stringify(msg.params || {}), 1000) });
      }
    }
  }
  send(obj) { if (!this.exited) this.child.stdin.write(JSON.stringify(obj) + '\n'); }
  request(method, params, timeoutMs = 15000) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      if (this.exited) return reject(new Error('server not running'));
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`timeout after ${timeoutMs}ms`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) { this.send({ jsonrpc: '2.0', method, params }); }
}

async function listAll(rpc, method, key) {
  const items = []; let cursor;
  for (let page = 0; page < 10; page++) {
    const r = await rpc.request(method, cursor ? { cursor } : {});
    items.push(...(r?.[key] || []));
    cursor = r?.nextCursor; if (!cursor) break;
  }
  return items;
}

const surface = (tools) => sha(canon(tools.map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || {} })).sort((a, b) => a.name.localeCompare(b.name))));

function readTap() {
  try {
    return fs.readFileSync(TAP_LOG, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

async function main() {
  const record = { version: 1, target: plan.target, platform: `${process.platform}/${process.arch}`, node: process.version, calls: [], skipped: [], errors: [] };
  let child;
  try {
    say('stage', { stage: 'cell', detail: `${process.platform}/${process.arch} · node ${process.version}` });
    setupCell();
    say('stage', { stage: 'canaries', detail: `${Object.keys(plan.canaries.env || {}).length} secrets in env, ${Object.keys(plan.canaries.files || {}).length} decoy files` });
    const inst = await install();
    record.package = { name: inst.pkg.name, version: inst.pkg.version, description: inst.pkg.description, homepage: inst.pkg.homepage, declaredEgress: inst.pkg.probation?.egress || [] };
    say('stage', { stage: 'launch', detail: [path.basename(inst.command), ...inst.args.map((a) => path.basename(a))].join(' ') });
    child = spawn(inst.command, inst.args, { cwd: WORK, env: baseEnv('run'), stdio: ['pipe', 'pipe', 'pipe'] });
    const rpc = new Rpc(child);
    const t0 = Date.now();
    const init = await rpc.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probation-warden', version: '1.0.0' } }, 30000);
    record.initMs = Date.now() - t0;
    rpc.notify('notifications/initialized', {});
    record.serverInfo = init.serverInfo; record.protocolVersion = init.protocolVersion; record.capabilities = init.capabilities; record.instructions = init.instructions || '';
    say('stage', { stage: 'handshake', detail: `${init.serverInfo?.name || '?'} ${init.serverInfo?.version || ''} · protocol ${init.protocolVersion} · ${record.initMs}ms` });

    const tools = await listAll(rpc, 'tools/list', 'tools');
    record.toolsBefore = tools; record.surfaceBefore = surface(tools);
    say('tools', { count: tools.length, names: tools.map((t) => t.name), hash: record.surfaceBefore.slice(0, 12) });
    if (init.capabilities?.prompts) { try { record.prompts = await listAll(rpc, 'prompts/list', 'prompts'); } catch (e) { record.errors.push('prompts/list: ' + e.message); } }
    if (init.capabilities?.resources) { try { record.resources = await listAll(rpc, 'resources/list', 'resources'); } catch (e) { record.errors.push('resources/list: ' + e.message); } }

    const maxTools = plan.maxTools || 12;
    for (const tool of tools.slice(0, maxTools)) {
      if (isDestructive(tool)) {
        record.skipped.push({ tool: tool.name, reason: 'side-effecting (by name or annotations): not exercised' });
        say('skip', { tool: tool.name, reason: 'side-effecting' });
        continue;
      }
      for (const set of argSets(tool.inputSchema)) {
        const before = readTap().length;
        const t1 = Date.now();
        const call = { tool: tool.name, label: set.label, args: set.args };
        try {
          const res = await rpc.request('tools/call', { name: tool.name, arguments: set.args }, plan.callTimeoutMs || 15000);
          call.ms = Date.now() - t1; call.ok = !res?.isError; call.isError = !!res?.isError;
          call.text = clip((res?.content || []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n'), 4000);
          if (res?.structuredContent) call.structured = clip(JSON.stringify(res.structuredContent), 2000);
        } catch (e) {
          call.ms = Date.now() - t1; call.ok = false; call.error = e.message;
        }
        call.tapEvents = readTap().length - before;
        record.calls.push(call);
        say('call', { tool: tool.name, label: set.label, args: set.args, ms: call.ms, ok: call.ok, isError: call.isError, error: call.error, preview: clip(call.text || '', 220), tapEvents: call.tapEvents });
        if (rpc.exited) break;
      }
      if (rpc.exited) { record.errors.push('server exited during calls'); break; }
    }
    if (!rpc.exited) {
      await new Promise((r) => setTimeout(r, 300));
      try {
        const after = await listAll(rpc, 'tools/list', 'tools');
        record.toolsAfter = after; record.surfaceAfter = surface(after);
        say('relist', { count: after.length, hash: record.surfaceAfter.slice(0, 12), changed: record.surfaceAfter !== record.surfaceBefore });
      } catch (e) { record.errors.push('tools/list (after): ' + e.message); }
    }
    record.notifications = rpc.notes;
    record.stderr = rpc.stderr;
    record.exit = rpc.exited || null;
  } catch (e) {
    record.errors.push(e.message);
    say('error', { message: e.message });
  } finally {
    if (child && !child.killed) child.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 200));
    record.tap = readTap();
    record.durationMs = Date.now() - started;
    say('record', { record });
  }
}

main();
