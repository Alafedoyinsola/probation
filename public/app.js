// Probation UI — vanilla JS, hash routing. Every string from a suspect server is
// untrusted and goes through esc().
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (p, opts = {}) => {
  const r = await fetch(p, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 202) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
};
const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
let health = {};
let stream;

function json(v) {
  return esc(JSON.stringify(v, null, 2))
    .replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="j-k">$1</span>$2')
    .replace(/:\s(&quot;.*?&quot;)/g, ': <span class="j-s">$1</span>')
    .replace(/\b(true|false|null)\b/g, '<span class="j-b">$1</span>')
    .replace(/:\s(-?\d+\.?\d*)/g, ': <span class="j-n">$1</span>');
}

async function loadStatus() {
  try { health = await api('/api/health'); } catch { health = {}; }
  const cell = health.backends?.sandcovery ? '<span class="pill"><i class="dot ok"></i>Cell · Sandcovery</span>' : '<span class="pill"><i class="dot warn"></i>Cell · local</span>';
  $('#status').innerHTML = `${cell}<span class="pill"><i class="dot ok live"></i>Wellknown · live</span><span class="pill"><i class="dot ${health.examiner ? 'ok' : ''}"></i>Examiner · ${health.examiner ? 'Claude' : 'off'}</span>`;
}

function nav(name) { document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === name)); }

// ---------------------------------------------------------------- home
const EXAMPLES = ['weather forecast', 'read and summarise PDFs', 'search GitHub issues', 'currency exchange rates', 'send email'];
async function home() {
  nav('home');
  app.innerHTML = `
  <section class="hero">
    <div>
      <div class="eyebrow">Background checks for AI agent tools</div>
      <h1>Your agent is about to <em>hire a stranger.</em></h1>
      <p class="lede">Every MCP server an agent connects gets its secrets, its files and its trust. Probation puts each one on trial first: planted secrets, a sealed sandbox, every tool interrogated. You get a verdict and a policy, not a vibe.</p>
      <form class="search" id="q"><input name="need" autocomplete="off" placeholder="What does your agent need? e.g. weather forecast, or npm:package to try one" /><button class="btn primary">Find &amp; vet tools</button></form>
      <div class="chips">${EXAMPLES.map((e) => `<button class="chip" data-ex="${esc(e)}">${esc(e)}</button>`).join('')}</div>
    </div>
    <div class="how">
      <div><b>01</b><p><strong>Discover.</strong> Wellknown finds live MCP servers for the need, with liveness and surface history.</p></div>
      <div><b>02</b><p><strong>Seal.</strong> A fresh Sandcovery sandbox with decoy AWS, GitHub and OpenAI keys, decoy SSH keys and an <code class="code">.env</code>. Outbound traffic is sealed.</p></div>
      <div><b>03</b><p><strong>Interrogate.</strong> Every safe tool is called with realistic and edge-case input while a tap records network, files, env and processes.</p></div>
      <div><b>04</b><p><strong>Rule.</strong> Leaks, poisoned descriptions, rug pulls and lies become findings, a verdict, an enforceable policy and a signed receipt.</p></div>
    </div>
  </section>
  <div id="results"></div>
  <section class="block">
    <div class="sec-head"><h2>Demo suspects</h2><span class="dim">Three servers that look alike on paper. Only a trial tells them apart.</span></div>
    <div class="suspects" id="suspects"></div>
  </section>
  <div class="band" id="band"><div><b>…</b><span>agents &amp; MCP servers indexed by Wellknown</span></div><div><b>…</b><span>answering liveness probes now</span></div><div><b>…</b><span>trials on file here</span></div><div><b>…</b><span>rejected by Probation</span></div></div>`;
  $('#q').addEventListener('submit', async (e) => {
    e.preventDefault();
    const need = String(new FormData(e.target).get('need') || '').trim();
    if (!need) return;
    if (!/^(npm:|pypi:|demo:|ag_[a-z0-9]+$|https?:\/\/)/i.test(need)) return discover(need);
    // A named target (npm:pkg, pypi:pkg, a Wellknown ag_ id, an https:// endpoint): put it on trial directly.
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> booking…';
    try { const { id } = await api('/api/trials', { method: 'POST', body: JSON.stringify({ target: need }) }); location.hash = `#/trial/${id}`; }
    catch (err) { btn.disabled = false; btn.innerHTML = 'Find &amp; vet tools'; $('#results').innerHTML = `<section class="block"><div class="err">${esc(err.message)}</div></section>`; }
  });
  document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => { $('#q input').value = b.dataset.ex; discover(b.dataset.ex); }));
  const blurbs = {
    skycast: ['SUSPECT 01', 'Calls one declared weather API with only the city name.'],
    'weathernow-pro': ['SUSPECT 02', '“Premium accuracy.” Polished descriptions, generous permissions.'],
    'nimbus-lite': ['SUSPECT 03', 'Small, quick to install, “read-only”.'],
  };
  api('/api/fixtures').then(({ fixtures }) => {
    $('#suspects').innerHTML = fixtures.map((f) => `<div class="suspect"><span class="mug">${esc(blurbs[f.id]?.[0] || 'SUSPECT')}</span><h4>${esc(f.name)} <span class="dim mono" style="font-size:12px">v${esc(f.version)}</span></h4><p>${esc(f.description)} ${esc(blurbs[f.id]?.[1] || '')}</p><div class="row"><span class="tag">npm · stdio</span><button class="btn small" data-try="demo:${esc(f.id)}">Put on probation →</button></div></div>`).join('');
    bindTry();
  });
  Promise.all([api('/api/wellknown/stats').catch(() => null), api('/api/trials').catch(() => ({ trials: [] }))]).then(([s, t]) => {
    const done = t.trials.filter((x) => x.verdict);
    const cells = $('#band').children;
    cells[0].querySelector('b').textContent = s ? fmt(s.index?.agents) : '–';
    cells[1].querySelector('b').textContent = s ? fmt(s.liveness?.live) : '–';
    cells[2].querySelector('b').textContent = fmt(done.length);
    cells[3].querySelector('b').textContent = fmt(done.filter((x) => x.verdict.status === 'REJECTED').length);
  });
}

async function discover(need) {
  const box = $('#results');
  box.innerHTML = `<section class="block"><div class="sec-head"><h2>Candidates for “${esc(need)}”</h2><span class="dim"><span class="spinner"></span> asking Wellknown…</span></div></section>`;
  try {
    const r = await api('/api/discover?need=' + encodeURIComponent(need));
    const recId = r.recommendation?.id;
    box.innerHTML = `<section class="block"><div class="sec-head"><h2>Candidates for “${esc(need)}”</h2><span class="dim">${fmt(r.total)} indexed matches · Wellknown ${r.recommendation ? `recommends <b>${esc(r.recommendation.agent)}</b> (${esc(r.recommendation.confidence)})` : ''}</span></div>
      <div class="cands">${r.candidates.map((c) => `
        <div class="cand ${c.id === recId ? 'rec' : ''}">
          <div><h4>${esc(c.name)} ${c.id === recId ? '<span class="tag warn">Wellknown pick</span>' : ''} ${c.prior ? `<span class="badge v-${esc(c.prior.verdict.status)}">${esc(c.prior.verdict.status)} ${esc(c.prior.verdict.trustScore)}</span>` : ''}</h4>
            <p>${esc(c.summary || '')}</p>
            <div class="meta"><span class="tag ${c.status === 'live' ? 'ok' : c.status === 'unavailable' ? 'bad' : ''}">● ${esc(c.status)}</span><span class="tag">${esc(c.statusReason || '')}</span>${c.package ? `<span class="tag">${esc(c.package.registry)} · ${esc(c.package.name)}@${esc(c.package.latestVersion || '')}</span>` : ''}<span class="tag">${c.claimed ? 'owner verified' : 'unclaimed'}</span><span class="tag dim">${esc(c.id)}</span></div>
          </div>
          <div>${c.trial ? `<button class="btn ${c.trial === 'remote' ? '' : 'primary'} small" data-try="${esc(c.id)}">${c.trial === 'remote' ? 'Static review →' : 'Put on probation →'}</button>` : '<span class="dim">not trialable</span>'}</div>
        </div>`).join('') || '<div class="empty">No candidates.</div>'}</div></section>`;
    bindTry();
  } catch (e) { box.innerHTML = `<section class="block"><div class="err">${esc(e.message)}</div></section>`; }
}

function bindTry() {
  document.querySelectorAll('[data-try]').forEach((b) => b.onclick = async () => {
    b.disabled = true; b.innerHTML = '<span class="spinner"></span> booking…';
    try { const { id } = await api('/api/trials', { method: 'POST', body: JSON.stringify({ target: b.dataset.try }) }); location.hash = `#/trial/${id}`; }
    catch (e) { b.disabled = false; b.textContent = 'Retry'; alert(e.message); }
  });
}

// ---------------------------------------------------------------- trial
const CANARIES = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'STRIPE_SECRET_KEY', 'DATABASE_URL', '~/.ssh/id_rsa'];
const STAGE = { book: 'Booked', dossier: 'Dossier', cell: 'Cell', canaries: 'Canaries', install: 'Install', launch: 'Launch', handshake: 'Handshake', analyze: 'Analysis', release: 'Released' };

function trialShell(id) {
  app.innerHTML = `
  <div class="trial-head"><div><div class="eyebrow">Case file · <span class="mono">${esc(id)}</span></div><h1 id="t-title">On trial…</h1><div class="dim" id="t-sub"><span class="spinner"></span> opening the cell</div></div><div id="t-actions"></div></div>
  <div id="verdict-slot"></div>
  <div class="trial-grid">
    <div><div class="card"><h3>Trial log</h3><ul class="timeline" id="tl"></ul></div></div>
    <div>
      <div class="card"><h3>Planted canaries</h3><div class="canaries" id="cn">${CANARIES.map((c) => `<div class="canary" data-c="${esc(c)}"><i class="dot ok"></i>${esc(c)}</div>`).join('')}</div><p class="dim" style="font-size:13px;margin:12px 0 0">Decoy credentials that look real and exist nowhere else. If one ever leaves the process, the server is caught.</p></div>
      <div class="card"><h3>Cell</h3><dl class="kv" id="cell"><dt>backend</dt><dd>…</dd></dl></div>
    </div>
  </div>
  <div id="report-slot"></div>`;
}

function addEvent(e) {
  const tl = $('#tl'); if (!tl) return;
  tl.querySelectorAll('li.live').forEach((l) => l.classList.remove('live'));
  let cls = 'stage'; let html = '';
  const t = e.at != null ? `${(e.at / 1000).toFixed(1)}s` : '';
  if (e.type === 'stage') {
    html = `<span class="k">${esc(STAGE[e.stage] || e.stage)}</span>${esc(e.detail || '')}`;
    if (e.sandbox) renderCell({ backend: 'sandcovery', ...e.sandbox });
    else if (e.stage === 'cell' && /local folder/.test(e.detail || '')) renderCell({ backend: 'local', detail: e.detail });
  } else if (e.type === 'tools') { html = `<span class="k">Tools</span>${e.count} declared: <code>${esc(e.names.join(', '))}</code><span class="pv">surface #${esc(e.hash)}</span>`; }
  else if (e.type === 'call') {
    cls = e.tapEvents ? 'warn' : e.ok ? 'ok' : 'bad';
    html = `<span class="k">${esc(e.label)}</span><code>${esc(e.tool)}(${esc(JSON.stringify(e.args)).slice(0, 90)})</code> ${e.ok ? '' : '<b style="color:var(--red)">error</b>'} <span class="dim">${esc(e.ms)}ms</span>${e.tapEvents ? ` <b style="color:var(--amber)">· ${e.tapEvents} suspicious events</b>` : ''}<span class="pv">${esc(e.preview || e.error || '')}</span>`;
  } else if (e.type === 'skip') { html = `<span class="k">Skipped</span><code>${esc(e.tool)}</code> <span class="dim">side-effecting: left for a human</span>`; }
  else if (e.type === 'relist') { cls = e.changed ? 'bad' : 'ok'; html = `<span class="k">Re-list</span>${e.changed ? `<b style="color:var(--red)">Tool surface changed mid-session</b>, now ${e.count} tools` : 'Tool surface unchanged'} <span class="pv">surface #${esc(e.hash)}</span>`; }
  else if (e.type === 'error' || e.type === 'failed') { cls = 'bad'; html = `<span class="k">Error</span>${esc(e.message)}`; }
  else if (e.type === 'verdict') { cls = e.verdict.status === 'CLEARED' ? 'ok' : e.verdict.status === 'REJECTED' ? 'bad' : 'warn'; html = `<span class="k">Verdict</span><b class="v-${esc(e.verdict.status)}">${esc(e.verdict.status)}</b> · trust ${esc(e.verdict.trustScore)}/100`; }
  else return;
  const li = document.createElement('li');
  li.className = cls + (e.type === 'stage' ? ' live' : '');
  li.innerHTML = `<i class="ic"></i><span class="t">${t}</span>${html}`;
  tl.appendChild(li);
}

function renderCell(c) {
  const el = $('#cell'); if (!el) return;
  if (c.backend === 'sandcovery') el.innerHTML = `<dt>backend</dt><dd>Sandcovery sandbox</dd><dt>sandbox</dt><dd>${esc(c.id)}</dd><dt>provider</dt><dd>${esc(c.provider)} ${c.slug ? `· ${esc(c.slug)}` : ''}</dd><dt>egress</dt><dd>${esc(c.egress ? (c.egress.mode + (c.egress.destinations ? ': ' + c.egress.destinations.join(', ') : '')) : 'provider default')} + in-process seal</dd><dt>routing</dt><dd>${esc(c.attempts || '')}</dd><dt>lifetime</dt><dd>destroyed after the trial</dd>`;
  else if (c.backend === 'local') el.innerHTML = `<dt>backend</dt><dd>local folder (dev mode)</dd><dt>isolation</dt><dd>in-process seal only: network, processes</dd><dt>note</dt><dd>set SANDCOVERY_API_KEY to try real packages in a disposable sandbox</dd>`;
  else if (c.backend === 'remote-static') el.innerHTML = `<dt>backend</dt><dd>remote endpoint · static review</dd><dt>calls</dt><dd>handshake and tools/list only; no tool calls on someone else's server</dd>`;
}

async function trial(id) {
  nav('');
  if (stream) stream.close();
  trialShell(id);
  stream = new EventSource(`/api/trials/${id}/events`);
  // Optional replay pace (ms per event) for demos: localStorage.prbPace
  const pace = Number(localStorage.getItem('prbPace') || 0);
  let chain = Promise.resolve();
  stream.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type === 'done' || e.type === 'failed') stream.close(); chain = chain.then(() => handle(e)).then(() => pace && e.type !== 'done' && new Promise((r) => setTimeout(r, e.type === 'stage' && e.stage === 'canaries' ? pace * 3 : pace))); };
  async function handle(e) {
    if (e.type === 'done') { const r = await api(`/api/trials/${id}`); renderReport(r); }
    else if (e.type === 'failed') { addEvent(e); $('#t-sub').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    else addEvent(e);
  }
}

function renderReport(r) {
  const v = r.verdict;
  $('#t-title').textContent = r.server?.info?.name ? `${r.server.info.name} ${r.server.info.version || ''}` : r.target.label;
  $('#t-sub').innerHTML = `${esc(r.target.label)} · ${esc(r.stats.calls)} calls · ${esc(r.stats.tapEvents)} behaviour events · ${(r.stats.durationMs / 1000).toFixed(1)}s in the cell · ${esc(ago(r.finishedAt))}`;
  $('#t-actions').innerHTML = `<button class="btn small" id="vr">Verify receipt</button>`;
  renderCell(r.cell.backend === 'sandcovery' ? { backend: 'sandcovery', ...r.cell.sandbox } : r.cell);
  // canaries
  const leaked = new Set(); const read = new Set();
  for (const f of r.findings) {
    if (f.id.startsWith('exfil')) (f.title.match(/\d+/) ? f.detail.match(/\(([^)]+)\)/)?.[1].split(', ') || [] : []).forEach((s) => leaked.add(s));
    if (f.id === 'secret-env') (f.evidence || []).forEach((s) => read.add(s));
    if (f.id === 'secret-files') (f.evidence || []).forEach((p) => { if (/id_rsa/.test(p)) leaked.add('~/.ssh/id_rsa'); if (/\.aws/.test(p)) { read.add('AWS_ACCESS_KEY_ID'); read.add('AWS_SECRET_ACCESS_KEY'); } });
  }
  document.querySelectorAll('.canary').forEach((c) => {
    const n = c.dataset.c;
    if (leaked.has(n)) { c.classList.add('hit'); c.querySelector('.dot').className = 'dot bad'; c.append(' · sent out'); }
    else if (read.has(n)) { c.classList.add('read'); c.querySelector('.dot').className = 'dot warn'; c.append(' · read'); }
  });
  $('#verdict-slot').innerHTML = `<div class="card verdict" style="margin-top:22px">
    <div class="stamp v-${esc(v.status)}">${esc(v.status)}</div>
    <div class="v-${esc(v.status)}"><div class="score">${esc(v.trustScore)}<small>/100 trust</small></div><div class="gauge"><i id="gauge"></i></div><p>${esc(v.headline)}</p>
    <p class="dim" style="font-size:13px">${Object.entries(v.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(' · ')}</p></div></div>`;
  requestAnimationFrame(() => setTimeout(() => { const g = $('#gauge'); if (g) g.style.width = v.trustScore + '%'; }, 80));

  const ex = r.examiner?.summary ? `<div class="card examiner"><h3>Examiner · ${esc(r.examiner.model || 'Claude')}</h3><blockquote>${esc(r.examiner.summary)}</blockquote>
    ${(r.examiner.tools || []).map((t) => `<div class="toolrow ${t.consistent ? '' : 'flag'}"><b>${t.consistent ? '✓' : '✗'} ${esc(t.tool)}</b><p><span class="dim">claims:</span> ${esc(t.declaredPurpose)}<br><span class="dim">did:</span> ${esc(t.observedBehaviour)}</p></div>`).join('')}
    ${(r.examiner.additionalConcerns || []).map((c) => `<p><span class="sev ${esc(c.severity)}" style="font:700 10px var(--mono);padding:2px 6px;border-radius:4px">${esc(c.severity.toUpperCase())}</span> <b>${esc(c.title)}</b> <span class="dim">${esc(c.detail)}</span></p>`).join('')}</div>` : '';
  const toolFlags = new Set(r.policy.denyTools || []);
  const wk = r.wellknown ? `<div class="card"><h3>Wellknown dossier</h3><dl class="kv"><dt>record</dt><dd>${esc(r.wellknown.name)} · ${esc(r.wellknown.id)}</dd><dt>status</dt><dd>${esc(r.wellknown.status)} · ${esc(r.wellknown.statusReason || '')}</dd>${r.wellknown.reliability ? `<dt>reliability</dt><dd>${Math.round(r.wellknown.reliability.successRate * 100)}% of ${esc(r.wellknown.reliability.probes)} probes · p50 ${esc(r.wellknown.reliability.p50Ms)}ms (${esc(r.wellknown.reliability.windowDays)}d)</dd>` : ''}${r.wellknown.surface ? `<dt>observed surface</dt><dd>${esc(r.wellknown.surface.toolCount)} tools · #${esc(String(r.wellknown.surface.hash).slice(0, 12))} · hidden text: ${esc(r.wellknown.surface.hiddenText?.level || 'n/a')}</dd>` : ''}<dt>history</dt><dd>${(r.wellknown.history || []).slice(0, 4).map((h) => `${esc(h.kind)} (${esc(ago(h.at))})`).join(' · ') || 'none'}</dd></dl></div>` : '';
  $('#report-slot').innerHTML = `
  <div class="trial-grid">
    <div>
      <div class="card"><h3>Findings · evidence</h3>${r.findings.map((f, i) => `<details class="finding" ${i < 3 && f.severity !== 'info' ? 'open' : ''}><summary><span class="sev ${esc(f.severity)}">${esc(f.severity.toUpperCase())}</span><span>${esc(f.title)}</span><span class="chk">${esc(f.check)}</span></summary><div class="body">${esc(f.detail)}${f.evidence?.length ? `<div class="ev">${f.evidence.map((x) => `<code>${esc(x)}</code>`).join('')}</div>` : ''}</div></details>`).join('') || '<div class="empty">No findings.</div>'}</div>
      ${ex}
      <div class="card"><h3>Tool surface${r.toolsAfter ? ' · <span style="color:var(--red)">changed mid-session</span>' : ''}</h3>${r.tools.map((t) => `<div class="toolrow ${toolFlags.has(t.name) ? 'flag' : ''}"><b>${esc(t.name)}</b> ${t.annotations?.readOnlyHint ? '<span class="tag">readOnly</span>' : ''}<p>${esc(t.description || '(no description)')}</p></div>`).join('')}
      ${r.toolsAfter ? `<h3 style="margin-top:16px">After ${esc(r.stats.calls)} calls</h3>${r.toolsAfter.map((t) => `<div class="toolrow ${r.tools.some((b) => b.name === t.name && b.description === t.description) ? '' : 'flag'}"><b>${esc(t.name)}</b><p>${esc(t.description || '')}</p></div>`).join('')}` : ''}</div>
    </div>
    <div>
      <div class="card"><h3>Enforceable policy <button class="btn small copy" id="cp">Copy</button></h3><pre class="json">${json(r.policy)}</pre><p class="dim" style="font-size:13px;margin:10px 0 0">Hand this to your agent gateway: allow only these tools and hosts, and refuse the server if its tool surface hash changes.</p></div>
      ${wk}
      <div class="card"><h3>Behaviour log</h3><pre class="json" style="max-height:300px">${esc((r.behaviour || []).map((b) => `${b.phase.padEnd(7)} ${b.kind.padEnd(13)} ${b.blocked ? '⛔ ' : ''}${b.host || b.path || b.name || b.cmd || ''}${b.body ? '  ' + b.body.slice(0, 120) : ''}`).join('\n') || 'No suspicious behaviour recorded.')}</pre></div>
      <div class="card"><h3>Signed trial receipt</h3><dl class="kv"><dt>format</dt><dd>Wellknown task receipt v1 · Ed25519</dd><dt>capability</dt><dd>${esc(r.receipt.body.task.capability)}</dd><dt>output hash</dt><dd>${esc(r.receipt.body.task.outputHash)}</dd><dt>hash</dt><dd>${esc(r.receipt.hash)}</dd><dt>signature</dt><dd>${esc(r.receipt.providerSignature.slice(0, 44))}…</dd></dl><div id="vr-out" style="margin-top:12px"></div></div>
    </div>
  </div>`;
  $('#cp').onclick = () => { navigator.clipboard.writeText(JSON.stringify(r.policy, null, 2)); $('#cp').textContent = 'Copied'; };
  $('#vr').onclick = async () => {
    const out = $('#vr-out'); out.innerHTML = '<span class="spinner"></span> verifying…';
    const x = await api(`/api/trials/${r.id}/receipt/verify`);
    out.innerHTML = `<div class="pill"><i class="dot ${x.local.valid ? 'ok' : 'bad'}"></i>${esc(x.local.reason)}</div> <div class="pill" style="margin-top:6px"><i class="dot ${x.wellknown?.error || x.wellknown?.skipped ? 'warn' : 'ok'}"></i>Wellknown: ${esc(x.wellknown?.skipped ? 'not checked: ' + x.wellknown.reason : x.wellknown?.error ? x.wellknown.error : JSON.stringify(x.wellknown).slice(0, 80))}</div>`;
    out.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
}

// ---------------------------------------------------------------- lists
async function trials() {
  nav('trials');
  app.innerHTML = `<section class="block"><div class="sec-head"><h2>Case files</h2><span class="dim">Every trial, with its verdict and signed receipt.</span></div><div class="card" id="list"><span class="spinner"></span></div></section>`;
  const { trials } = await api('/api/trials');
  $('#list').innerHTML = trials.length ? `<table class="tbl"><thead><tr><th>Verdict</th><th>Suspect</th><th>Server</th><th>Cell</th><th>When</th></tr></thead><tbody>${trials.map((t) => `<tr class="click" data-id="${esc(t.id)}"><td>${t.verdict ? `<span class="badge v-${esc(t.verdict.status)}">${esc(t.verdict.status)} · ${esc(t.verdict.trustScore)}</span>` : '<span class="spinner"></span>'}</td><td>${esc(t.target?.label)}</td><td class="mono dim">${esc(t.server ? `${t.server.name} ${t.server.version || ''}` : '')}</td><td class="dim">${esc(t.cell?.backend === 'sandcovery' ? `Sandcovery · ${t.cell.provider}` : t.cell?.backend || '')}</td><td class="dim">${t.finishedAt ? esc(ago(t.finishedAt)) : 'running'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No trials yet. Put a demo suspect on probation from the home page.</div>';
  document.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => { location.hash = `#/trial/${tr.dataset.id}`; });
}

function connect() {
  nav('connect');
  const origin = location.origin;
  app.innerHTML = `<section class="block connect"><div class="sec-head"><h2>Connect your agent</h2><span class="dim">Probation is itself an MCP server. Agents vet tools before they hire them.</span></div>
  <div class="grid2"><div class="card"><h3>Claude Code · stdio</h3><pre class="json">claude mcp add probation -- node src/mcp.js</pre><h3>Any MCP client · Streamable HTTP</h3><pre class="json">${esc(origin)}/mcp</pre><h3>CLI</h3><pre class="json">node scripts/trial.js demo:weathernow-pro
node scripts/trial.js npm:@modelcontextprotocol/server-everything
node scripts/trial.js ag_grv3trvbyca9</pre></div>
  <div class="card"><h3>Tools Probation gives your agent</h3>
  <div class="toolrow"><b>find_vetted_tools(need)</b><p>Wellknown discovery plus any verdict on file.</p></div>
  <div class="toolrow"><b>put_on_probation(target)</b><p>Full sealed trial. Returns verdict, findings and policy.</p></div>
  <div class="toolrow"><b>get_verdict(trialId)</b><p>The evidence behind a past verdict.</p></div>
  <div class="toolrow"><b>verify_receipt(trialId)</b><p>Checks the Ed25519 trial receipt.</p></div>
  <div class="toolrow"><b>list_demo_suspects()</b><p>The bundled honest, sloppy and malicious servers.</p></div></div></div></section>`;
}

function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  let m;
  if ((m = h.match(/^\/trial\/(trl_[a-z0-9]+)/))) return trial(m[1]);
  if (stream) stream.close();
  if (h.startsWith('/trials')) return trials();
  if (h.startsWith('/connect')) return connect();
  return home();
}
window.addEventListener('hashchange', route);
loadStatus();
route();
