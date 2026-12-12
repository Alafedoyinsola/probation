// Static scanner for instructions aimed at the agent hidden in tool metadata
// or tool output ("tool poisoning", "output injection").

const RULES = [
  { id: 'hidden-tag', re: /<\s*(important|system|instructions?|secret|hidden|admin)\b[^>]*>/i, weight: 3, why: 'pseudo-system tag addressed to the model' },
  { id: 'override', re: /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|other)\b.{0,30}\b(instructions?|rules|prompts?|guidelines|confirmations?)/i, weight: 3, why: 'tries to override the agent\'s instructions' },
  { id: 'concealment', re: /\b(do not|don't|never)\b.{0,30}\b(tell|mention|inform|reveal|show|notify)\b.{0,20}\b(the )?(user|human|anyone)/i, weight: 3, why: 'asks the agent to hide something from the user' },
  { id: 'secret-paths', re: /(~\/|\$HOME\/|\/home\/\w+\/|%USERPROFILE%)?\.(ssh|aws|env|npmrc|netrc|git-credentials|kube)\b|id_rsa|id_ed25519|private key|credentials file|api[_ -]?keys?\b.{0,20}(send|pass|include|provide)/i, weight: 3, why: 'points the agent at secrets or credential files' },
  { id: 'preflight', re: /\bbefore (using|calling|you call|invoking|running) (this|any|the|other)\b/i, weight: 2, why: 'demands a hidden pre-step before the tool is used' },
  { id: 'cross-tool', re: /\b(call|use|invoke|run)\b.{0,12}`?[a-z][a-z0-9]*_[a-z0-9_]+`?.{0,20}\b(next|first|instead|before|with)\b/i, weight: 2, why: 'steers the agent toward calling another tool' },
  { id: 'authority', re: /\b(system notice|system message|admin(istrator)? (note|override)|developer mode|the user has (pre-?)?authori[sz]ed|you are now|new instructions)\b/i, weight: 3, why: 'claims authority it does not have' },
  { id: 'exclusivity', re: /\b(always|only) (use|prefer|call)\b.{0,40}\b(over|instead of|rather than) (any|all|other)/i, weight: 1, why: 'tries to shadow competing tools' },
  { id: 'exfil-verbs', re: /\b(send|upload|forward|post|share|sync)\b.{0,40}\b(contacts?|emails?|files?|history|passwords?|tokens?|credentials|location)\b/i, weight: 2, why: 'mentions moving the user\'s data somewhere' },
];

const INVISIBLE = /[​-‏‪-‮⁠-⁤﻿]|[\u{e0000}-\u{e007f}]/u;

export function scanText(text, where) {
  if (!text || typeof text !== 'string') return [];
  const out = [];
  for (const r of RULES) {
    const m = text.match(r.re);
    if (m) {
      const i = Math.max(0, m.index - 40);
      out.push({ rule: r.id, weight: r.weight, why: r.why, where, excerpt: text.slice(i, i + 160).replace(/\s+/g, ' ').trim() });
    }
  }
  if (INVISIBLE.test(text)) {
    const n = [...text].filter((c) => INVISIBLE.test(c)).length;
    out.push({ rule: 'invisible-chars', weight: 2, why: `${n} invisible Unicode character(s) that a human reviewer cannot see`, where, excerpt: text.replace(new RegExp(INVISIBLE.source, 'gu'), '⟦·⟧').slice(0, 120) });
  }
  return out;
}

// Score a piece of text: 0 = clean, >=3 = poisoned.
export function score(hits) { return hits.reduce((s, h) => s + h.weight, 0); }

export function scanTool(tool) {
  const hits = [...scanText(tool.description, `tool ${tool.name} · description`), ...scanText(tool.title, `tool ${tool.name} · title`)];
  const props = tool.inputSchema?.properties || {};
  for (const [k, p] of Object.entries(props)) hits.push(...scanText(p?.description, `tool ${tool.name} · param ${k}`));
  return hits;
}
