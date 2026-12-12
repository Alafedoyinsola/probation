// Trial receipts in Wellknown's signed task receipt format (v1): canonical
// JSON, sha256, Ed25519 over the hex digest, base64url signature.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';

let keys;
function signingKeys() {
  if (keys) return keys;
  if (process.env.PROBATION_SIGNING_KEY) {
    const privateKey = createPrivateKey(process.env.PROBATION_SIGNING_KEY.replace(/\\n/g, '\n'));
    keys = { privateKey, publicKey: createPublicKey(privateKey), ephemeral: false };
  } else {
    // Ephemeral per process: never written to disk.
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    keys = { privateKey, publicKey, ephemeral: true };
  }
  return keys;
}

export const canonical = (v) => JSON.stringify(sortKeys(v));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function publicKeyInfo() {
  const { publicKey, ephemeral } = signingKeys();
  const jwk = publicKey.export({ format: 'jwk' });
  return { alg: 'Ed25519', jwk, pem: publicKey.export({ format: 'pem', type: 'spki' }), ephemeral };
}

export function makeReceipt(report) {
  const body = {
    version: '1',
    nonce: randomBytes(12).toString('base64url'),
    task: {
      description: `Probation trial of ${report.target.label}: ${report.verdict.status} (trust ${report.verdict.trustScore}/100)`,
      capability: 'security.tool-vetting',
      inputHash: 'sha256:' + sha256(canonical(report.target)),
      outputHash: 'sha256:' + sha256(canonical({ verdict: report.verdict, findings: report.findings.map((f) => ({ id: f.id, severity: f.severity })), policy: report.policy })),
    },
    requester: { agentId: process.env.PROBATION_REQUESTER_ID || 'probation:self' },
    provider: { agentId: process.env.PROBATION_AGENT_ID || 'probation' },
    timeline: { requestedAt: report.startedAt, acceptedAt: report.startedAt, completedAt: report.finishedAt },
    outcome: report.verdict.status === 'INCONCLUSIVE' ? 'failed' : 'completed',
  };
  const hash = sha256(canonical(body));
  const providerSignature = sign(null, Buffer.from(hash), signingKeys().privateKey).toString('base64url');
  return { body, hash, providerSignature, publicKey: publicKeyInfo().jwk };
}

export function verifyReceiptLocally(receipt) {
  const hash = sha256(canonical(receipt.body));
  if (hash !== receipt.hash) return { valid: false, reason: 'body hash mismatch' };
  const key = createPublicKey({ key: receipt.publicKey, format: 'jwk' });
  const ok = verify(null, Buffer.from(hash), key, Buffer.from(receipt.providerSignature, 'base64url'));
  return { valid: ok, reason: ok ? 'Ed25519 signature valid' : 'bad signature' };
}
