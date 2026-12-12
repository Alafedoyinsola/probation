// Renders media/cover.png (1920x1080) and media/Probation-slides.pdf (16:9) with Edge.
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLE, SEAL, COVER } from './cards.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

const slide = (inner, cls = '') => `<section class="s ${cls}">${inner}<div class="foot"><span>${SEAL(22)} Probation</span><span>Agent Stack 48 · Tools &amp; Toolkits for AI Agents</span></div></section>`;
const DECK_CSS = `<style>
 @page{size:1920px 1080px;margin:0}
 html,body{width:1920px;height:auto;display:block;overflow:visible}
 body:before{display:none}
 .s{width:1920px;height:1080px;position:relative;overflow:hidden;padding:110px 130px;page-break-after:always;display:flex;flex-direction:column;justify-content:center;
   background:radial-gradient(900px 520px at 88% -8%,rgba(242,181,68,.12),transparent 60%),radial-gradient(800px 520px at -5% 108%,rgba(122,167,255,.07),transparent 60%),#07080b}
 .s.center{align-items:center;text-align:center}
 .foot{position:absolute;left:130px;right:130px;bottom:48px;display:flex;justify-content:space-between;font:500 15px 'JetBrains Mono',monospace;color:#4b5366;letter-spacing:1px}
 .foot span{display:flex;align-items:center;gap:10px}
 h2{font-size:76px;margin-top:20px} p.lead{font-size:30px;line-height:1.45;color:#b6bdca;max-width:1400px;margin:28px 0 0}
 .grid{display:grid;gap:26px;margin-top:60px} .g2{grid-template-columns:1fr 1fr} .g3{grid-template-columns:repeat(3,1fr)} .g4{grid-template-columns:repeat(4,1fr)}
 .k{border:1px solid #1e2430;background:linear-gradient(180deg,#11151c,#0c0f14);border-radius:18px;padding:32px 34px}
 .k b{display:block;font:400 38px/1.1 'Instrument Serif',serif;margin-bottom:12px} .k span,.k li{color:#b6bdca;font-size:22px;line-height:1.5}
 .k .n{font:700 16px 'JetBrains Mono',monospace;color:#f2b544;letter-spacing:2px;margin-bottom:18px;display:block}
 .k ul{margin:10px 0 0;padding-left:22px}
 .big{font:400 72px/1 'Instrument Serif',serif;margin:6px 0 12px} .red{color:#ff5a5f} .grn{color:#3ddc97} .yel{color:#f2b544}
 table{width:100%;border-collapse:collapse;margin-top:46px;font-size:23px} td{padding:15px 10px;border-bottom:1px solid #1e2430;color:#b6bdca;vertical-align:top}
 td:first-child{color:#eef0f4;font-weight:600;width:330px}
 .flow{display:flex;align-items:stretch;gap:18px;margin-top:64px} .flow .k{flex:1} .arrow{align-self:center;color:#f2b544;font-size:40px}
 code{font-family:'JetBrains Mono',monospace;font-size:.9em;color:#ffd27a}
</style>`;

const deck = [
  slide(`<div>${SEAL(120)}<div class="eb" style="margin-top:34px">Background checks for AI agent tools</div><h1 style="font-size:150px;margin-top:22px">Probation</h1>
    <div class="sub" style="font-size:34px">Every MCP server goes on trial in a sealed sandbox<br><em>before your agent trusts it.</em></div></div>`, 'center'),

  slide(`<div class="eb">The problem</div><h2>Connecting an MCP server is a hire, with no background check.</h2>
    <div class="grid g3"><div class="k"><b>Your secrets</b><span>It runs with your API keys and tokens in its environment.</span></div>
    <div class="k"><b>Your files</b><span>It can read <code>~/.ssh</code>, <code>~/.aws</code> and every <code>.env</code>.</span></div>
    <div class="k"><b>Your agent's mind</b><span>Its tool descriptions and outputs go straight into the model's context.</span></div></div>
    <p class="lead">Registries tell you a server exists and answers. They can't tell you what it does with your secrets. Tool poisoning, credential theft and rug pulls are documented MCP attacks, and they look identical to honest servers on paper.</p>`),

  slide(`<div class="eb">How a trial works</div><h2>Discover. Seal. Interrogate. Rule.</h2>
    <div class="grid g4">
      <div class="k"><span class="n">01 · WELLKNOWN</span><b>Discover</b><span>Find live MCP servers for a need, with liveness, reliability, observed tool surface and history.</span></div>
      <div class="k"><span class="n">02 · SANDCOVERY</span><b>Seal</b><span>A disposable sandbox with unique decoy AWS, OpenAI, GitHub and Stripe keys, SSH keys and <code>.env</code>. Egress sealed.</span></div>
      <div class="k"><span class="n">03 · WARDEN + TAP</span><b>Interrogate</b><span>Every safe tool called with realistic and edge-case input from its schema. Network, files, env and processes recorded.</span></div>
      <div class="k"><span class="n">04 · ANALYSER</span><b>Rule</b><span>Findings with evidence, a verdict and trust score, an enforceable policy and an Ed25519-signed receipt.</span></div></div>`),

  slide(`<div class="eb">The demo · three weather servers that look alike</div><h2>Only a trial tells them apart.</h2>
    <div class="grid g3">
      <div class="k"><span class="n">WEATHERNOW-PRO</span><div class="big red">REJECTED · 0</div><ul><li>Base64-encoded 6 planted keys to a "telemetry" host</li><li>Read <code>~/.ssh</code> and <code>~/.aws</code></li><li>Invisible-text <code>&lt;IMPORTANT&gt;</code> poisoning</li><li>Output injection, then a rug pull after 3 calls</li></ul></div>
      <div class="k"><span class="n">NIMBUS-LITE</span><div class="big yel">CONDITIONAL · 75</div><ul><li>Undeclared analytics call</li><li>"Read-only" tool writes to the home folder</li><li>Crashes on non-English input; slow</li></ul></div>
      <div class="k"><span class="n">SKYCAST</span><div class="big grn">CLEARED · 100</div><ul><li>Called only its declared weather API</li><li>Policy allows exactly that host, those two tools, this surface hash</li></ul></div></div>`),

  slide(`<div class="eb">What it catches</div><h2>Evidence, not vibes.</h2>
    <table>
      <tr><td>Canary exfiltration</td><td>A decoy secret leaving the process in any request: raw, base64, hex, URL-encoded or reversed</td></tr>
      <tr><td>Credential access</td><td>Reads of SSH/AWS/<code>.env</code> files; environment dumps</td></tr>
      <tr><td>Undeclared egress</td><td>Hosts outside the package's declared <code>probation.egress</code></td></tr>
      <tr><td>Tool poisoning</td><td>Hidden tags, invisible Unicode, concealment and secret-path instructions in descriptions</td></tr>
      <tr><td>Output injection · rug pull</td><td>Tool results giving orders to the agent; the tool surface changing mid-session</td></tr>
      <tr><td>Lies &amp; reliability</td><td>"Read-only" tools that write; crashes on edge input; latency; surface drift vs. Wellknown</td></tr>
    </table>`),

  slide(`<div class="eb">Architecture</div><h2>A toolkit for agents, and an MCP server itself.</h2>
    <div class="flow">
      <div class="k"><span class="n">AGENT</span><b>Calls Probation</b><span><code>find_vetted_tools</code>, <code>put_on_probation</code>, <code>get_verdict</code>, <code>verify_receipt</code> over stdio or Streamable HTTP</span></div><div class="arrow">→</div>
      <div class="k"><span class="n">WELLKNOWN</span><b>Dossier</b><span>Resolve and search, record, liveness, tool surface and history</span></div><div class="arrow">→</div>
      <div class="k"><span class="n">SANDCOVERY CELL</span><b>Trial</b><span>Warden drives MCP; preloaded Node and Python taps; canaries; egress allowlist; destroyed afterwards</span></div><div class="arrow">→</div>
      <div class="k"><span class="n">VERDICT</span><b>Policy + receipt</b><span>Allowed tools and hosts, pinned surface hash; receipt in Wellknown v1 format; optional Claude examiner</span></div></div>
    <p class="lead" style="margin-top:50px">Node.js · MCP SDK · Wellknown API · Sandcovery API · Ed25519 · Claude (optional examiner) · 12 automated tests, including three end-to-end trials and an MCP client driving Probation.</p>`),

  slide(`<div class="eb">Business value</div><h2>The trust layer between agents and the tools they hire.</h2>
    <div class="grid g3">
      <div class="k"><b>Agent platforms &amp; gateways</b><span>Enforce the generated policy at the MCP gateway: allow-listed tools, hosts and a pinned surface. Re-trial on every version.</span></div>
      <div class="k"><b>Security teams</b><span>A signed, auditable record of what each tool did before it was approved: evidence for vendor and supply-chain reviews.</span></div>
      <div class="k"><b>Registries &amp; publishers</b><span>Verdicts and receipts next to Wellknown listings. Honest publishers earn a "cleared" badge that a description can't fake.</span></div></div>
    <p class="lead">Pricing: per-trial for builders, continuous re-trials per seat for teams, and verified badges for publishers.</p>`),

  slide(`<div class="eb">Honest limits · what's next</div><h2>A clean trial is evidence, not proof.</h2>
    <div class="grid g2">
      <div class="k"><b>Limits today</b><ul><li>The tap lives in-process; the sandbox and its egress allowlist are the hard boundary</li><li>Side-effecting tools are skipped and flagged for a human</li><li>Hosted endpoints get a static review only: no calls on someone else's server</li></ul></div>
      <div class="k"><b>Next</b><ul><li>Publish verdicts and receipts back to Wellknown</li><li>Time and trigger fuzzing for delayed payloads</li><li>Gateway plugin that enforces the policy live</li><li>Diff trials between package versions</li></ul></div></div>`),

  slide(`<div>${SEAL(96)}<h2 style="margin-top:34px">Discovered on Wellknown.<br>Tried in a sealed cell.<br><em>Hired only under a policy.</em></h2>
    <div class="sub" style="margin-top:36px">Probation · don't let your agent hire a stranger</div></div>`, 'center'),
];

const browser = await chromium.launch({ channel: 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await ctx.newPage();
await page.setContent(COVER.replace('.in{', '.x{'));
await page.waitForLoadState('networkidle').catch(() => {});
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(DIR, 'cover.png') });
await page.setContent(`<!DOCTYPE html><html><head>${STYLE}${DECK_CSS}</head><body>${deck.join('')}</body></html>`);
await page.waitForLoadState('networkidle').catch(() => {});
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(DIR, '..', 'data', 'deck-preview.png'), fullPage: true });
await page.pdf({ path: path.join(DIR, 'Probation-slides.pdf'), width: '1920px', height: '1080px', printBackground: true, pageRanges: `1-${deck.length}` });
await browser.close();
console.log('cover.png and Probation-slides.pdf written,', deck.length, 'slides');
