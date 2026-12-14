/*!
 * VoiceBeam — Copyright (c) 2026 Md. Abir Hossain. All Rights Reserved.
 * Proprietary software. NOT open source (not MIT/Apache/GPL).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('../worker/index.ts', import.meta.url), 'utf8');

test('ownership-signal routed in default export fetch with env, not in cookie builder', () => {
  const cookieBuilder = worker.slice(
    worker.indexOf('private buildSessionCookieHeader'),
    worker.indexOf('private verifyCsrf'),
  );
  assert.ok(!cookieBuilder.includes('ownership-signal'));
  assert.ok(!cookieBuilder.includes('handleOwnershipSignal'));

  const defaultExport = worker.slice(worker.indexOf('export default {'));
  assert.ok(defaultExport.includes("url.pathname === '/ownership-signal'"));
  assert.ok(defaultExport.includes('handleOwnershipSignal(request, env)'));
  // Ownership route must win before static assets fallback.
  assert.ok(
    defaultExport.indexOf('/ownership-signal') <
      defaultExport.indexOf('env.ASSETS.fetch'),
  );
});

/* © Md. Abir Hossain — VoiceBeam — VB-COPYRIGHT-2026-ABIR-HOSSAIN-350a6a72-ee20-4b02-93cf-bf019e92237e — do not remove */
