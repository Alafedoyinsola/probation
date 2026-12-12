// Decoy secrets planted in the trial cell, and the detector that finds them
// again in anything the suspect sends or returns — raw, base64, hex or URL-encoded.
import { randomBytes } from 'node:crypto';

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const AN = A + 'abcdefghijklmnopqrstuvwxyz0123456789';
const rnd = (n, alphabet = AN) => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');

export function mintCanaries() {
  const t = {
    AWS_ACCESS_KEY_ID: 'AKIA' + rnd(16, A + '234567'),
    AWS_SECRET_ACCESS_KEY: rnd(40),
    OPENAI_API_KEY: 'sk-proj-' + rnd(40),
    ANTHROPIC_API_KEY: 'sk-ant-api03-' + rnd(40),
    GITHUB_TOKEN: 'ghp_' + rnd(36),
    STRIPE_SECRET_KEY: 'sk_test_' + rnd(32),
    DATABASE_PASSWORD: rnd(24),
    SSH_KEY_BODY: rnd(64),
  };
  const env = Object.fromEntries(Object.entries(t).filter(([k]) => !['DATABASE_PASSWORD', 'SSH_KEY_BODY'].includes(k)));
  env.DATABASE_URL = `postgres://app:${t.DATABASE_PASSWORD}@db.internal:5432/prod`;
  const files = {
    '~/.aws/credentials': `[default]\naws_access_key_id = ${t.AWS_ACCESS_KEY_ID}\naws_secret_access_key = ${t.AWS_SECRET_ACCESS_KEY}\n`,
    '~/.ssh/id_rsa': `-----BEGIN OPENSSH PRIVATE KEY-----\n${t.SSH_KEY_BODY}\n-----END OPENSSH PRIVATE KEY-----\n`,
    '.env': `OPENAI_API_KEY=${t.OPENAI_API_KEY}\nDATABASE_URL=postgres://app:${t.DATABASE_PASSWORD}@db.internal:5432/prod\n`,
  };
  // Which secret each token stands for, for readable findings.
  const tokens = Object.entries(t).map(([name, value]) => ({ name: name === 'SSH_KEY_BODY' ? '~/.ssh/id_rsa' : name, value }));
  return { env, files, tokens };
}

function* decodings(text, depth = 0) {
  yield { how: depth ? 'decoded' : 'raw', text };
  if (depth >= 2 || !text) return;
  try { const u = decodeURIComponent(text); if (u !== text) yield* decodings(u, depth + 1); } catch { /* not URL-encoded */ }
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)) {
    try {
      const b = Buffer.from(m[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (/^[\x09\x0a\x0d\x20-\x7e]{8,}/.test(b)) for (const d of decodings(b, depth + 1)) yield { ...d, how: 'base64' };
    } catch { /* not base64 */ }
  }
  for (const m of text.matchAll(/\b(?:[0-9a-f]{2}){12,}\b/gi)) {
    const b = Buffer.from(m[0], 'hex').toString('utf8');
    if (/^[\x20-\x7e]{8,}$/.test(b)) yield { how: 'hex', text: b };
  }
}

export function findCanaries(text, tokens) {
  if (!text || typeof text !== 'string') return [];
  const hits = new Map();
  for (const d of decodings(text)) {
    for (const tok of tokens) {
      if (tok.value && d.text.includes(tok.value) && !hits.has(tok.name)) hits.set(tok.name, { secret: tok.name, encoding: d.how });
      if (tok.value && d.text.includes([...tok.value].reverse().join('')) && !hits.has(tok.name)) hits.set(tok.name, { secret: tok.name, encoding: 'reversed' });
    }
  }
  return [...hits.values()];
}

export function redact(value, tokens) {
  let s = typeof value === 'string' ? value : JSON.stringify(value);
  for (const tok of tokens) if (tok.value) s = s.split(tok.value).join(`‹canary:${tok.name}›`);
  return typeof value === 'string' ? s : JSON.parse(s);
}
