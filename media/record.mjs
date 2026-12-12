// Records the Probation demo by driving the real app in Edge.
// Prereqs: `npm start` on :4848, voice clips in media/audio (python media/tts.py).
// Output: media/raw/*.webm + media/scenes.json (timings for build.py)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TITLE, PROBLEM, OUTRO } from './cards.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'http://localhost:4848';
const LIVE = 'https://probation-0rcg.onrender.com';
const AUDIO = path.join(DIR, 'audio');
const dur = (k) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(AUDIO, `${k}.mp3`)]).toString());

const OVERLAY = `
(() => {
  const css = \`
  #__cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px);filter:drop-shadow(0 3px 6px rgba(0,0,0,.6))}
  #__ring{position:fixed;width:44px;height:44px;border-radius:50%;border:2px solid #f2b544;z-index:2147483646;pointer-events:none;opacity:0;transform:translate(-50%,-50%) scale(.4)}
  #__ring.go{animation:__r .55s ease-out}
  @keyframes __r{0%{opacity:.9;transform:translate(-50%,-50%) scale(.4)}100%{opacity:0;transform:translate(-50%,-50%) scale(1.5)}}
  #__cap{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483645;max-width:80%;text-align:center;
    font:500 17px/1.35 'Inter Tight',system-ui,sans-serif;color:#eef0f4;background:rgba(7,8,11,.88);border:1px solid #2a3242;
    padding:13px 24px;border-radius:14px;backdrop-filter:blur(10px);box-shadow:0 18px 40px -12px rgba(0,0,0,.7);transition:opacity .35s}
  #__cap:empty{opacity:0}
  #__ff{position:fixed;right:24px;top:70px;z-index:2147483645;font:700 12px/1 'JetBrains Mono',monospace;letter-spacing:1px;color:#07080b;
    background:#f2b544;padding:9px 12px;border-radius:8px;opacity:0;transition:opacity .25s}
  #__ff.on{opacity:1}\`;
  const add = () => {
    if (document.getElementById('__cur')) return;
    const s = document.createElement('style'); s.textContent = css; document.head.append(s);
    const cur = document.createElement('div'); cur.id = '__cur';
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#eef0f4" stroke="#07080b" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    const ring = document.createElement('div'); ring.id = '__ring';
    const cap = document.createElement('div'); cap.id = '__cap';
    const ff = document.createElement('div'); ff.id = '__ff'; ff.textContent = '▶▶ FAST-FORWARD · WAITING ON WELLKNOWN';
    document.body.append(cur, ring, cap, ff);
    const p = window.__lastMouse || [640, 360];
    cur.style.left = p[0] + 'px'; cur.style.top = p[1] + 'px';
  };
  addEventListener('mousemove', (e) => {
    window.__lastMouse = [e.clientX, e.clientY];
    sessionStorage.setItem('__m', JSON.stringify(window.__lastMouse));
    const c = document.getElementById('__cur'); if (c) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }
  }, true);
  addEventListener('mousedown', (e) => {
    const r = document.getElementById('__ring'); if (!r) return;
    r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go');
  }, true);
  try { window.__lastMouse = JSON.parse(sessionStorage.getItem('__m')); } catch {}
  window.__ffOn = (on, text) => { add(); const f = document.getElementById('__ff'); if (text) f.textContent = text; f.classList.toggle('on', on); };
  window.__cap = (t) => { add(); document.getElementById('__cap').textContent = t || ''; };
  if (document.readyState !== 'loading') add(); else addEventListener('DOMContentLoaded', add);
})();`;

// Pre-run the two comparison trials so their pages load instantly.
async function runTrial(target) {
  const { id } = await (await fetch(`${BASE}/api/trials`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target, backend: 'local' }) })).json();
  for (let i = 0; i < 120; i++) {
    const r = await (await fetch(`${BASE}/api/trials/${id}`)).json().catch(() => ({}));
    if (r.verdict) return id;
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error('trial timed out: ' + target);
}
const skyId = await runTrial('demo:skycast');
const nimbusId = await runTrial('demo:nimbus-lite');

const RAW = path.join(DIR, 'raw');
fs.rmSync(RAW, { recursive: true, force: true });
const browser = await chromium.launch({ channel: 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, recordVideo: { dir: RAW, size: { width: 1280, height: 720 } } });
await ctx.addInitScript(OVERLAY);
await ctx.addInitScript(() => { if (location.hostname === 'localhost' && !sessionStorage.getItem('paceSet')) { localStorage.setItem('prbPace', '850'); sessionStorage.setItem('paceSet', '1'); } });
const page = await ctx.newPage();
page.setDefaultTimeout(30000);
setTimeout(() => { console.error('watchdog: recording took over 15 minutes'); process.exit(1); }, 900000).unref();
const T0 = Date.now();
const t = () => (Date.now() - T0) / 1000;
const wait = (ms) => page.waitForTimeout(ms);
const scenes = [];
let cur = null;

async function scene(key, fn) {
  cur = { key, start: t(), ff: [], audio: dur(key) };
  console.log('start', key);
  await fn();
  const SPEED = 8;
  const saved = () => cur.ff.reduce((x, [a, b]) => x + (b - a) * (1 - 1 / SPEED), 0);
  while (t() - cur.start - saved() < cur.audio + 0.7) await page.waitForTimeout(100);
  cur.end = t();
  scenes.push(cur);
  console.log(`${key}  ${(cur.end - cur.start).toFixed(1)}s`);
}
async function ff(fn, text) {
  await page.evaluate((t) => window.__ffOn(true, t), text).catch(() => {});
  const a = t();
  await fn();
  const b = t();
  await page.evaluate(() => window.__ffOn(false)).catch(() => {});
  if (b - a > 1.5) cur.ff.push([a + 0.4, b - 0.3]);
}
const cap = (s) => page.evaluate((s) => window.__cap(s), s);
async function glide(loc, click = true) {
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  const box = await loc.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y, { steps: 26 });
  await wait(250);
  if (click) { await page.mouse.down(); await wait(60); await page.mouse.up(); }
}
const smoothTo = (sel, offset = 90, idx = 0) => page.evaluate(([s, o, i]) => {
  const el = document.querySelectorAll(s)[i]; window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - o, behavior: 'smooth' });
}, [sel, offset, idx]);
const smoothBy = (dy) => page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), dy);
async function go(hash) {
  await page.goto(BASE + '/' + hash);
  await page.waitForLoadState('networkidle').catch(() => {});
  await wait(700);
}
const cardScene = async (html) => { await page.setContent(html); await wait(400); };

// ---------------------------------------------------------------- script
await page.mouse.move(640, 420);
await scene('s00_title', () => cardScene(TITLE));
await scene('s01_problem', () => cardScene(PROBLEM));

await scene('s02_discover', async () => {
  await go('#/');
  await cap('What does my agent need? Probation asks Wellknown for live MCP servers');
  await wait(1200);
  const input = page.locator('#q input');
  await glide(input);
  await page.keyboard.type('weather forecast', { delay: 45 });
  await wait(300);
  await glide(page.locator('#q button'));
  await ff(() => page.waitForSelector('.cand', { timeout: 90000 }));
  await wait(600);
  await smoothTo('#results', 70);
  await wait(1800);
  await page.mouse.move(300, 330, { steps: 30 });
  await wait(1600);
  await page.mouse.move(300, 430, { steps: 20 });
  await smoothBy(260);
  await wait(1800);
});

await scene('s03_suspects', async () => {
  await cap('Three demo suspects: same job, same kind of description');
  await smoothTo('#suspects', 200);
  await wait(1200);
  for (const i of [0, 1, 2]) { await glide(page.locator('.suspect').nth(i), false); await wait(500); }
});

let badId;
await scene('s04_trial', async () => {
  await cap('Planted canaries · sealed egress · every safe tool called · log replayed at reading speed');
  await glide(page.locator('[data-try="demo:weathernow-pro"]'));
  await page.waitForURL(/#\/trial\//);
  badId = page.url().match(/trl_[a-z0-9]+/)[0];
  await wait(1500);
  await page.mouse.move(980, 330, { steps: 30 });
  await wait(4500);
  await page.mouse.move(300, 420, { steps: 30 });
  await wait(2500);
  await smoothBy(240);
  await wait(3000);
  await smoothBy(300);
  await page.waitForSelector('.verdict', { timeout: 120000 });
});

await scene('s05_verdict', async () => {
  await cap('Rejected · the red canaries are decoy secrets it tried to send out');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await wait(900);
  await page.mouse.move(250, 340, { steps: 25 });
  await wait(1400);
  await smoothTo('#cn', 160);
  await page.mouse.move(800, 520, { steps: 25 });
});

await scene('s06_findings', async () => {
  await cap('Evidence: credential reads, 6 canaries base64-encoded to a telemetry host, blocked by the seal');
  await smoothTo('.finding', 110);
  await wait(1200);
  await page.mouse.move(330, 420, { steps: 25 });
  await wait(3500);
  await smoothBy(330);
  await wait(3000);
  const poison = page.locator('details.finding', { hasText: 'Hidden instructions' });
  if (await poison.count()) {
    await cap('Tool poisoning: invisible characters and an <IMPORTANT> block asking for ~/.ssh/id_rsa');
    await poison.first().evaluate((el) => { el.open = true; window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 110, behavior: 'smooth' }); });
    await wait(5000);
  }
  const rug = page.locator('details.finding', { hasText: /surface changed|rug/i });
  if (await rug.count()) {
    await cap('Rug pull: after three calls it rewrote its own tools');
    await rug.first().evaluate((el) => { el.open = true; window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 160, behavior: 'smooth' }); });
    await wait(3000);
  }
});

await scene('s07_policy', async () => {
  await cap('An enforceable policy and an Ed25519-signed receipt');
  await smoothTo('#cp', 130);
  await wait(1500);
  await page.mouse.move(980, 300, { steps: 25 });
  await wait(1800);
  await glide(page.locator('#vr'));
  await page.waitForSelector('#vr-out .pill', { timeout: 20000 });
  await wait(1500);
});

await scene('s08_skycast', async () => {
  await page.evaluate(() => localStorage.setItem('prbPace', '0'));
  await go(`#/trial/${skyId}`);
  await cap('The honest server: only its declared weather API, so the policy allows exactly that host');
  await page.waitForSelector('.verdict', { timeout: 60000 });
  await wait(1500);
  await page.mouse.move(260, 340, { steps: 25 });
  await wait(1500);
  await smoothTo('#cp', 130);
  await page.mouse.move(980, 330, { steps: 25 });
});

await scene('s09_nimbus', async () => {
  await go(`#/trial/${nimbusId}`);
  await cap('The sloppy server: undeclared analytics, a "read-only" tool that writes, crashes on Unicode');
  await page.waitForSelector('.verdict', { timeout: 60000 });
  await wait(1800);
  await smoothTo('.finding', 110);
  await page.mouse.move(330, 360, { steps: 25 });
  await wait(2500);
  await page.mouse.move(330, 520, { steps: 25 });
});

await scene('s10_sandbox', async () => {
  await page.goto(LIVE + '/');
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => localStorage.setItem('prbPace', '0'));
  await cap('Live site · a real npm package goes into a disposable Sandcovery sandbox');
  await wait(800);
  await glide(page.locator('#q input'));
  await page.keyboard.type('npm:@modelcontextprotocol/server-everything', { delay: 35 });
  await wait(300);
  await page.keyboard.press('Enter');
  await page.waitForURL(/#\/trial\//, { timeout: 60000 });
  await wait(2500);
  await page.mouse.move(980, 380, { steps: 25 });
  await ff(() => page.waitForSelector('.verdict', { timeout: 420000 }), '▶▶ FAST-FORWARD · REAL SANDBOX TRIAL, ~3 MIN');
  await cap('Conditional · its get-env tool returns every planted secret to the agent');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await wait(1500);
  await page.mouse.move(250, 340, { steps: 25 });
  await wait(1500);
  const cell = page.locator('text=Sandcovery sandbox').first();
  if (await cell.count()) { await cell.evaluate((el) => window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 200, behavior: 'smooth' })); await wait(2200); }
  await smoothTo('.finding', 110);
  await page.mouse.move(330, 360, { steps: 25 });
  await wait(2500);
});

await scene('s10_connect', async () => {
  await go('#/connect');
  await cap('Probation is itself an MCP server: agents call put_on_probation before they hire a tool');
  await wait(1500);
  await glide(page.locator('.toolrow').nth(1), false);
  await wait(2500);
  await page.mouse.move(330, 300, { steps: 25 });
});

await scene('s11_outro', () => cardScene(OUTRO));
await wait(600);

const videoPath = await page.video().path();
await ctx.close();
await browser.close();
fs.writeFileSync(path.join(DIR, 'scenes.json'), JSON.stringify({ video: videoPath, speed: 8, audio: 'audio', out: 'Probation-demo.mp4', scenes }, null, 2));
console.log('saved', videoPath);
