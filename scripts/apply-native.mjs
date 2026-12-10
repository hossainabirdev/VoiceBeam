import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

const androidTarget = path.join(rootDir, 'android');
if (fs.existsSync(androidTarget)) {
  copyRecursive(
    path.join(rootDir, 'native/android/app/src/main'),
    path.join(androidTarget, 'app/src/main')
  );
  console.log('Applied VoiceBeam Android native manifest, Kotlin services, and plugin.');
} else {
  console.log('Skipped Android (run "npx cap add android" first).');
}

const iosTarget = path.join(rootDir, 'ios');
if (fs.existsSync(iosTarget)) {
  copyRecursive(
    path.join(rootDir, 'native/ios/App/App'),
    path.join(iosTarget, 'App/App')
  );
  console.log('Applied VoiceBeam iOS CallKit manager, plugin, and entitlements.');
} else {
  console.log('Skipped iOS (run "npx cap add ios" first on macOS).');
}
