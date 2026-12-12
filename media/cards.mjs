// Title cards shared by the demo video, cover image and slide deck.
export const SEAL = (size = 120) => `<svg viewBox="0 0 40 40" width="${size}" height="${size}"><circle cx="20" cy="20" r="17" fill="#0b0d11" stroke="#2a3242" stroke-width="1"/><circle cx="20" cy="20" r="13" fill="none" stroke="#f2b544" stroke-width="1.6"/><path d="M14 20.5l4 4 8-9" fill="none" stroke="#f2b544" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const STYLE = `
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter+Tight:wght@400;500;600&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<style>
 *{box-sizing:border-box}
 body{margin:0;width:100vw;height:100vh;display:grid;place-items:center;color:#eef0f4;font-family:'Inter Tight',sans-serif;overflow:hidden;
  background:radial-gradient(900px 520px at 85% -5%,rgba(242,181,68,.13),transparent 60%),radial-gradient(800px 520px at -5% 105%,rgba(122,167,255,.08),transparent 60%),#07080b}
 body:before{content:"";position:fixed;inset:0;background-image:linear-gradient(rgba(255,255,255,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.025) 1px,transparent 1px);background-size:56px 56px;mask-image:radial-gradient(ellipse at center,#000 30%,transparent 75%)}
 .in{animation:in 1.1s cubic-bezier(.2,.7,.2,1) both} .d1{animation-delay:.35s}.d2{animation-delay:.8s}.d3{animation-delay:1.3s}.d4{animation-delay:1.8s}.d5{animation-delay:2.3s}
 @keyframes in{from{opacity:0;transform:translateY(14px)}}
 .c{text-align:center;position:relative} .l{text-align:left;position:relative}
 h1{font:400 128px/1 'Instrument Serif',serif;margin:0;letter-spacing:-1.5px} h2{font:400 64px/1.06 'Instrument Serif',serif;margin:0;letter-spacing:-.5px}
 em{color:#f2b544;font-style:italic} .eb{font:500 14px/1 'JetBrains Mono',monospace;letter-spacing:4px;text-transform:uppercase;color:#f2b544}
 .sub{font-size:25px;color:#b6bdca;margin-top:24px}
 .row{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:46px;text-align:left}
 .box{border:1px solid #1e2430;background:linear-gradient(180deg,#11151c,#0c0f14);border-radius:16px;padding:26px 28px;width:330px}
 .box b{display:block;font:400 30px/1.15 'Instrument Serif',serif;margin-bottom:10px} .box span{color:#b6bdca;font-size:17px;line-height:1.45}
 .tag{display:inline-block;font:700 12px/1 'JetBrains Mono',monospace;letter-spacing:1.5px;padding:9px 12px;border-radius:7px;margin:0 6px;border:1px solid}
 .g{color:#3ddc97;border-color:rgba(61,220,151,.35);background:rgba(61,220,151,.08)} .y{color:#f2b544;border-color:rgba(242,181,68,.35);background:rgba(242,181,68,.08)} .r{color:#ff5a5f;border-color:rgba(255,90,95,.35);background:rgba(255,90,95,.08)}
 .b{color:#7aa7ff;border-color:rgba(122,167,255,.3);background:rgba(122,167,255,.08)}
</style>`;

export const page = (inner) => `<!DOCTYPE html><html><head>${STYLE}</head><body><div class="c">${inner}</div></body></html>`;

export const TITLE = page(`<div class="in" style="margin-bottom:30px">${SEAL(118)}</div><div class="eb in d1">Background checks for AI agent tools</div>
  <h1 class="in d1" style="margin-top:22px">Probation</h1><div class="sub in d2">Don't let your agent <em>hire a stranger.</em></div>`);

export const PROBLEM = page(`<div class="eb in">The problem</div><h2 class="in d1" style="margin-top:18px">Connecting an MCP server is a hire.</h2>
  <div class="row"><div class="box in d2"><b>Your secrets</b><span>It runs with your API keys and tokens in its environment.</span></div>
  <div class="box in d3"><b>Your files</b><span>It can read <code>~/.ssh</code>, <code>~/.aws</code>, every <code>.env</code>.</span></div>
  <div class="box in d4"><b>Your agent's trust</b><span>Its descriptions and outputs go straight into the model's context.</span></div></div>
  <div class="sub in d5">Three servers can look identical on paper. Only a trial tells them apart.</div>`);

export const OUTRO = page(`<div class="in" style="margin-bottom:26px">${SEAL(92)}</div>
  <h2 class="in d1">Discovered on Wellknown.<br>Tried in a sealed cell.<br><em>Hired only under a policy.</em></h2>
  <div class="in d3" style="margin-top:38px"><span class="tag g">CLEARED</span><span class="tag y">CONDITIONAL</span><span class="tag r">REJECTED</span></div>
  <div class="sub in d4">Probation · an MCP server your agent calls before it trusts one</div>`);

export const COVER = page(`<div style="display:grid;grid-template-columns:auto 1fr;gap:56px;align-items:center;text-align:left;width:1560px">
  <div>${SEAL(300)}</div>
  <div><div class="eb">Agent Stack 48 · Tools &amp; Toolkits for AI Agents</div>
  <h1 style="font-size:168px;margin-top:20px">Probation</h1>
  <div class="sub" style="font-size:38px;margin-top:18px">Background checks for AI agent tools.<br><em>Every MCP server goes on trial before your agent trusts it.</em></div>
  <div style="margin-top:42px"><span class="tag r">REJECTED · 0</span><span class="tag y">CONDITIONAL · 75</span><span class="tag g">CLEARED · 100</span><span class="tag b">WELLKNOWN × SANDCOVERY</span></div></div></div>`);
