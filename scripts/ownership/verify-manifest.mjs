#!/usr/bin/env node
// Verify manifest hashes + owner signature. Anyone may run this.
// Usage: node scripts/ownership/verify-manifest.mjs
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
const m = JSON.parse(readFileSync('OWNERSHIP-MANIFEST.json', 'utf8'));
let bad = 0;
for (const [f, h] of Object.entries(m.files || {})) {
  if (!existsSync(f)) { console.log('MISSING', f); bad++; continue; }
  const got = createHash('sha256').update(readFileSync(f)).digest('hex');
  if (got !== h) { console.log('CHANGED', f); bad++; }
}
console.log(bad === 0 ? 'All listed files match the manifest.' : bad + ' file(s) differ/missing.');
if (m.signature && m.publicKeyPem) {
  const payload = JSON.stringify({ project: m.project, owner: m.owner,
    fingerprint: m.fingerprint, files: m.files });
  const ok = verify(null, Buffer.from(payload),
    createPublicKey(m.publicKeyPem), Buffer.from(m.signature, 'base64'));
  console.log(ok ? 'Owner signature VALID.' : 'Owner signature INVALID.');
  if (!ok) process.exit(1);
} else console.log('Manifest is unsigned (owner has not signed yet).');
process.exit(bad === 0 ? 0 : 1);
