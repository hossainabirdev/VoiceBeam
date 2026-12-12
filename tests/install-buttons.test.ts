import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('web visitor: PWA install + separate APK, native: neither',()=>{
  const pwa=read('src/components/PWAInstallButton.tsx');
  const apk=read('src/components/ApkDownloadButton.tsx');
  assert.match(pwa,/Install Web App/); assert.match(pwa,/isNativeCapacitor\(\)/);
  assert.match(apk,/Download Android APK/); assert.match(apk,/isNativeCapacitor\(\)/);
  for(const f of ['src/components/AppHeader.tsx','src/components/AuthScreen.tsx']){
    const s=read(f); assert.match(s,/<PWAInstallButton \/>/); assert.match(s,/<ApkDownloadButton \/>/);
  }
  const hook=read('src/hooks/usePWAInstall.ts');
  assert.match(hook,/beforeinstallprompt/);
  const vite=read('vite.config.ts');
  assert.match(vite,/display: 'standalone'/); assert.match(vite,/pwa-512x512/);
});
