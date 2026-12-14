/* Per-brand push-reliability steps. Only the user's own brand shows. */
import type { DeviceBrand } from './nativeBridge';

export interface OemStep { id: string; label: string }
export interface OemGuide { title: string; intro: string; steps: OemStep[] }

const common = (auto: string, battery: string, popup: string): OemStep[] => [
  { id: 'autostart', label: auto },
  { id: 'oem_battery', label: battery },
  { id: 'app_info', label: popup },
  { id: 'notifications', label: 'Notifications allowed (high importance, lock screen shown)' },
];

export const OEM_GUIDES: Record<DeviceBrand, OemGuide> = {
  xiaomi: {
    title: 'Xiaomi push setup (MIUI / HyperOS)',
    intro: 'Xiaomi phones stop closed apps from receiving push unless these are on. Turn each one on for VoiceBeam — this is what makes voice arrive with the app closed.',
    steps: [
      { id: 'xiaomi_autostart', label: '1. Autostart ON' },
      { id: 'xiaomi_battery', label: '2. Battery saver: No restrictions' },
      { id: 'xiaomi_popup', label: '3. Background pop-up + lock-screen display allowed' },
      { id: 'notifications', label: '4. Notifications allowed (high importance)' },
      { id: 'app_info', label: '5. App info — also lock VoiceBeam in Recents' },
    ],
  },
  samsung: {
    title: 'Samsung push setup (One UI)',
    intro: 'Samsung puts unused apps to sleep, which delays push. Keep VoiceBeam awake with these:',
    steps: common(
      '1. Battery → Background usage limits → Never sleeping apps → add VoiceBeam',
      '2. Apps → VoiceBeam → Battery → Unrestricted',
      '3. App info — notifications on lock screen allowed'
    ),
  },
  oppo: {
    title: 'OPPO / Realme push setup (ColorOS)',
    intro: 'ColorOS stops closed apps from receiving push unless auto-launch and background running are on:',
    steps: common(
      '1. Allow auto-launch ON for VoiceBeam',
      '2. Battery → VoiceBeam → Allow background running, Unrestricted',
      '3. App info — background pop-up allowed if shown'
    ),
  },
  vivo: {
    title: 'Vivo / iQOO push setup',
    intro: 'Vivo stops closed apps from receiving push unless autostart and background power are allowed:',
    steps: common(
      '1. Autostart ON + Allow background running',
      '2. Battery → Background power → Allow high background power for VoiceBeam',
      '3. App info — lock VoiceBeam in Recents too'
    ),
  },
  infinix: {
    title: 'Infinix / Tecno push setup (XOS)',
    intro: 'Infinix/Tecno kill closed apps aggressively — both Phone Master and battery switches matter for push:',
    steps: common(
      '1. Phone Master → Auto-start → enable VoiceBeam',
      '2. Battery → VoiceBeam → No restriction',
      '3. App info — allow background running / auto-launch'
    ),
  },
  huawei: {
    title: 'Huawei / Honor push setup',
    intro: 'Huawei/Honor manage app launch automatically by default, which blocks closed-app push. Switch VoiceBeam to manual:',
    steps: common(
      '1. App launch → Manage manually: Auto-launch + Secondary launch + Run in background ON',
      '2. Battery → allow background activity for VoiceBeam',
      '3. App info — notifications on lock screen allowed'
    ),
  },
  oneplus: {
    title: 'OnePlus push setup (OxygenOS)',
    intro: 'OnePlus battery optimization can delay push for closed apps. Keep VoiceBeam unrestricted:',
    steps: common(
      '1. Allow auto-launch / background running ON',
      '2. Battery → VoiceBeam → Unrestricted (deep optimization off)',
      '3. App info — lock VoiceBeam in Recents too'
    ),
  },
  generic: {
    title: 'Push setup for your phone',
    intro: 'Many phones stop closed apps from receiving push. Allow VoiceBeam to autostart and run in the background:',
    steps: common(
      '1. Autostart / App launch → enable VoiceBeam',
      '2. Battery → VoiceBeam → Unrestricted',
      '3. App info — background activity allowed'
    ),
  },
};
