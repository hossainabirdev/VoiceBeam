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

  // The native MainActivity.kt replaces Capacitor's generated MainActivity.java.
  // Both define the same class, so the .java must go or the build fails
  // with "Redeclaration: class MainActivity".
  const ktMain = path.join(androidTarget, 'app/src/main/java/dev/hossainabir/voicebeam/MainActivity.kt');
  const javaMain = path.join(androidTarget, 'app/src/main/java/dev/hossainabir/voicebeam/MainActivity.java');
  if (fs.existsSync(ktMain) && fs.existsSync(javaMain)) {
    fs.unlinkSync(javaMain);
    console.log('Removed duplicate MainActivity.java (MainActivity.kt is the real one).');
  }

  // VoiceBeamMessagingService / VoiceBeamNativePlugin import
  // com.google.firebase.messaging, but Capacitor's push-notifications plugin
  // keeps that dependency private, so the app module cannot see it.
  // Add it to the app module (same version the plugin uses: 25.0.1).
  const appBuildGradle = path.join(androidTarget, 'app/build.gradle');
  if (fs.existsSync(appBuildGradle)) {
    const text = fs.readFileSync(appBuildGradle, 'utf8');
    if (!text.includes('firebase-messaging')) {
      const lines = text.split('\n');
      const idx = lines.findIndex((l) => l.includes("implementation project(':capacitor-android')"));
      if (idx !== -1) {
        lines.splice(idx + 1, 0, "    implementation 'com.google.firebase:firebase-messaging:25.0.1'");
        fs.writeFileSync(appBuildGradle, lines.join('\n'));
        console.log('Added firebase-messaging 25.0.1 to app/build.gradle.');
      } else {
        console.log('WARNING: could not find capacitor-android dependency line in app/build.gradle; firebase-messaging NOT added.');
      }
    } else {
      console.log('firebase-messaging already present in app/build.gradle.');
    }
  }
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
