#!/usr/bin/env node
/**
 * VoiceBeam copyright watermark applier — idempotent, zero dependencies.
 * Run from the repo root:  node scripts/apply-watermark.mjs
 * Safe to run more than once: already-watermarked files are left alone.
 * It only ADDS notices; it never rewrites or removes existing code.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const FINGERPRINT =
  'VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e';

const HEADER = `/*!
 * VoiceBeam — Copyright (c) 2026 Md. Abir Hossain. All Rights Reserved.
 * Proprietary software. NOT open source (not MIT/Apache/GPL).
 * No copying, redistribution, modification, rewriting in any language,
 * rebranding, hosting, or commercial use without prior written
 * permission of Md. Abir Hossain. See LICENSE in the repository root.
 * Protected under the Copyright Act, 2023 of Bangladesh (Act No. 34 of 2023),
 * and the Berne Convention. Do not remove this notice.
 */
`;

const FINGERPRINT_SNIPPET = `
// Embedded copyright fingerprint — evidence of origin; do not remove.
// (c) 2026 Md. Abir Hossain. All Rights Reserved. See LICENSE.
const __VOICEBEAM_COPYRIGHT_FINGERPRINT__ = '${FINGERPRINT}';
(globalThis as Record<string, unknown>).__VOICEBEAM_COPYRIGHT__ =
  __VOICEBEAM_COPYRIGHT_FINGERPRINT__;
`;

const README_SECTION = `## 📄 License

**Proprietary — © 2026 Md. Abir Hossain. All Rights Reserved.**
This is **not** open source (not MIT, Apache, or GPL).

- ✅ Source is visible for personal learning and evaluation only
- ✅ Official releases may be used for personal, non-commercial use
- ❌ No commercial use, selling, or paid services
- ❌ No copying or redistribution, in whole or in part
- ❌ No modification, derivative work, or rewriting in another language/framework
- ❌ No rebranding, white-labelling, or use of the VoiceBeam name/logo
- ❌ No hosting or operating it (or a derivative) as a service for others
- ❌ No removing copyright notices, attribution, or the embedded fingerprint

Protected under the Copyright Act, 2023 of Bangladesh (Act No. 34 of 2023), and the
Berne Convention. Infringing copies may face takedown and legal action.
Any use beyond the above requires prior written permission from
Md. Abir Hossain. See the full terms in [LICENSE](LICENSE) and
[COPYRIGHT.md](COPYRIGHT.md).
`;

const changed = [];
const warnings = [];

function patch(path, fn) {
  if (!existsSync(path)) {
    warnings.push(`SKIP (not found): ${path}`);
    return;
  }
  const before = readFileSync(path, 'utf8');
  const after = fn(before);
  if (after !== before) {
    writeFileSync(path, after);
    changed.push(path);
  }
}

// 1) Source headers + hidden fingerprint on the main entry points.
//    (main.tsx / sw.ts are watermarked too when present.)
for (const file of ['src/App.tsx', 'worker/index.ts', 'src/main.tsx', 'src/sw.ts']) {
  patch(file, (src) => {
    let out = src;
    if (!out.includes('Copyright (c) 2026 Md. Abir Hossain')) {
      out = HEADER + out;
    }
    if (!out.includes(FINGERPRINT)) {
      // Insert after the header block so imports stay untouched below it.
      const headerEnd = out.indexOf('*/');
      const at = headerEnd === -1 ? 0 : headerEnd + 2;
      out = out.slice(0, at) + '\n' + FINGERPRINT_SNIPPET + out.slice(at);
    }
    return out;
  });
}

// 2) package.json — UNLICENSED + author (formatting preserved by re-stringify
//    with the file's existing indent).
patch('package.json', (src) => {
  const indentMatch = src.match(/\n(\s+)"/);
  const indent = indentMatch ? indentMatch[1].length : 2;
  const pkg = JSON.parse(src);
  pkg.license = 'UNLICENSED';
  pkg.author = 'Md. Abir Hossain';
  pkg.private = true;
  pkg.copyright = 'Copyright (c) 2026 Md. Abir Hossain. All Rights Reserved.';
  return JSON.stringify(pkg, null, indent) + '\n';
});

// 3) README license section — replace an existing License section in place,
//    otherwise append. Keeps the rest of the README untouched.
patch('README.md', (src) => {
  if (src.includes('No removing copyright notices, attribution, or the embedded fingerprint')) {
    return src; // already watermarked
  }
  const heading = src.search(/^##\s+.*License\s*$/m);
  if (heading === -1) {
    return src.replace(/\s*$/, '\n\n') + README_SECTION;
  }
  const rest = src.slice(heading);
  const nextHeading = rest.slice(3).search(/^##\s+/m);
  const footerDiv = rest.search(/^<div align="center">/m);
  let end = rest.length;
  if (nextHeading !== -1) end = Math.min(end, nextHeading + 3);
  if (footerDiv !== -1) end = Math.min(end, footerDiv);
  return src.slice(0, heading) + README_SECTION + '\n' + rest.slice(end);
});

// 4) index.html copyright/author meta (when present).
patch('index.html', (src) => {
  if (src.includes('name="copyright"')) return src;
  const meta =
    '    <meta name="author" content="Md. Abir Hossain" />\n' +
    '    <meta name="copyright" content="Copyright (c) 2026 Md. Abir Hossain. All Rights Reserved. VoiceBeam is proprietary software — see LICENSE." />\n';
  if (/<meta charset[^>]*>/i.test(src)) {
    return src.replace(/(<meta charset[^>]*>\n?)/i, `$1${meta}`);
  }
  return src.replace(/(<head[^>]*>\n?)/i, `$1${meta}`);
});

// 5) Verify (do not guess-patch JSX): About attribution + LICENSE strength.
const aboutFiles = ['src/components/SettingsModal.tsx', 'src/App.tsx'];
const aboutOk = aboutFiles.some(
  (p) => existsSync(p) && /Developed by Md. Abir Hossain/.test(readFileSync(p, 'utf8')),
);
if (!aboutOk) {
  warnings.push(
    'WARNING: "Developed by Md. Abir Hossain" About attribution NOT found in ' +
      'SettingsModal.tsx/App.tsx — add it manually in Settings -> About.',
  );
}
if (!existsSync('LICENSE') || !/VoiceBeam Proprietary License/.test(readFileSync('LICENSE', 'utf8'))) {
  warnings.push('WARNING: strong proprietary LICENSE not in repo root — extract the pack ZIP first.');
}
if (!existsSync('src/lib/copyright.ts')) {
  warnings.push('WARNING: src/lib/copyright.ts missing — extract the pack ZIP first.');
}

console.log('Watermark applied.');
console.log(changed.length ? `Changed: ${changed.join(', ')}` : 'Changed: (nothing — already applied)');
for (const w of warnings) console.log(w);
if (warnings.some((w) => w.startsWith('WARNING'))) process.exitCode = 1;
