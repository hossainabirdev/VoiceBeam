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
    // Voice translate engine (VoiceTranslateEngine.kt) uses ML Kit
    // on-device translation + language identification — free, no API
    // keys. SLIM: language-id is the UNBUNDLED Play Services variant
    // (model downloads on demand, not in the APK); translate models
    // are likewise on-demand downloads, never bundled. The translate
    // native library is the size driver, so abiFilters below keep
    // only real-phone ABIs (arm64 + armv7, no x86 emulator libs).
    let gradleText = fs.readFileSync(appBuildGradle, 'utf8');
    // Remove the old bundled language-id dep if a previous run added it.
    gradleText = gradleText.replace(
      /\n\s*implementation 'com\.google\.mlkit:language-id:[^']*'/g, '');
    fs.writeFileSync(appBuildGradle, gradleText);
    const mlkitDeps = [
      "    implementation 'com.google.mlkit:translate:17.0.3'",
      "    implementation 'com.google.android.gms:play-services-mlkit-language-id:17.0.0'",
    ];
    const missing = mlkitDeps.filter((d) => !gradleText.includes(d.split("'")[1]));
    if (missing.length > 0) {
      const lines = gradleText.split('\n');
      const idx = lines.findIndex((l) => l.includes("implementation project(':capacitor-android')"));
      if (idx !== -1) {
        lines.splice(idx + 1, 0, ...missing);
        fs.writeFileSync(appBuildGradle, lines.join('\n'));
        console.log('Added ML Kit translate + language-id to app/build.gradle.');
      } else {
        console.log('WARNING: could not find capacitor-android dependency line in app/build.gradle; ML Kit deps NOT added.');
      }
    } else {
      console.log('ML Kit translate + language-id already present in app/build.gradle.');
    }
  }

  // Stamp APK versionName/versionCode from LATEST_APK_VERSION in
  // worker/index.ts — one bump per release drives /api/version, the
  // in-app update banner, and the APK's own reported version.
  if (fs.existsSync(appBuildGradle)) {
    let gradle = fs.readFileSync(appBuildGradle, 'utf8');
    const workerSrc = fs.readFileSync(path.join(rootDir, 'worker/index.ts'), 'utf8');
    const m = workerSrc.match(/LATEST_APK_VERSION\s*=\s*'(\d+)\.(\d+)\.(\d+)'/);
    if (m) {
      const versionName = `${m[1]}.${m[2]}.${m[3]}`;
      const versionCode = Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
      gradle = gradle
        .replace(/versionCode\s+\d+/, `versionCode ${versionCode}`)
        .replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
      console.log(`Stamped APK version ${versionName} (${versionCode}) from worker LATEST_APK_VERSION.`);
    } else {
      console.log('WARNING: LATEST_APK_VERSION not found in worker/index.ts; APK version NOT stamped.');
    }
    if (!gradle.includes('abiFilters')) {
      gradle = gradle.replace(
        /(defaultConfig\s*\{)/,
        '$1\n        // Slim APK: real-phone ABIs only (ML Kit native lib per ABI is large)\n        ndk { abiFilters "arm64-v8a", "armeabi-v7a" }'
      );
    }
    if (!gradle.includes('useLegacyPackaging')) {
      gradle = gradle.replace(
        /(defaultConfig\s*\{)/,
        '$1\n        packagingOptions { jniLibs { useLegacyPackaging = true } }'
      );
    }
    if (!gradle.includes('resConfigs')) {
      gradle = gradle.replace(
        /(defaultConfig\s*\{)/,
        '$1\n        // Trim unused Play Services / AndroidX locale resources to keep APK small\n        resConfigs "en"'
      );
    }
    fs.writeFileSync(appBuildGradle, gradle);
  }

  // Release build: signing from environment (CI secrets) + R8 minify.
  // android/ is generated fresh in CI, so the signing config cannot be
  // committed in build.gradle — it is injected here, idempotently.
  // Env: KEYSTORE_PATH, KEYSTORE_PASSWORD, KEY_ALIAS, KEY_PASSWORD.
  // Local debug builds without env vars are untouched.
  const proguardSrc = path.join(rootDir, 'native/android/app/proguard-rules.pro');
  const proguardDest = path.join(androidTarget, 'app/proguard-rules.pro');
  if (fs.existsSync(proguardSrc)) {
    fs.copyFileSync(proguardSrc, proguardDest);
    console.log('Copied proguard-rules.pro (R8 keep rules).');
  }
  if (fs.existsSync(appBuildGradle)) {
    let gradle = fs.readFileSync(appBuildGradle, 'utf8');
    if (!gradle.includes('voicebeam-release-signing')) {
      const signingBlock = `
    // voicebeam-release-signing (injected by apply-native.mjs)
    signingConfigs {
        release {
            storeFile file(System.getenv('KEYSTORE_PATH') ?: 'voicebeam-release.keystore')
            storePassword System.getenv('KEYSTORE_PASSWORD')
            keyAlias System.getenv('KEY_ALIAS')
            keyPassword System.getenv('KEY_PASSWORD')
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled true
            shrinkResources true
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
`;
      // Insert before the closing brace of the android { } block:
      // Capacitor's template ends android{} right before dependencies{}.
      const depIdx = gradle.indexOf('\ndependencies {');
      if (depIdx !== -1) {
        const before = gradle.slice(0, depIdx);
        const closeIdx = before.lastIndexOf('}');
        gradle = before.slice(0, closeIdx) + signingBlock + before.slice(closeIdx) + gradle.slice(depIdx);
        fs.writeFileSync(appBuildGradle, gradle);
        console.log('Injected release signing + R8 config into app/build.gradle.');
      } else {
        console.log('WARNING: dependencies block not found; release signing NOT injected.');
      }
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
