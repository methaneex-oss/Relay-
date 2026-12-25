import type { CapacitorConfig } from '@capacitor/cli';

const rawServerUrl = String(process.env.CAPACITOR_SERVER_URL || '').trim().replace(/\/+$/, '');
const useRemoteServer = rawServerUrl.startsWith('https://');

const config: CapacitorConfig = {
  appId: String(process.env.CAPACITOR_APP_ID || 'com.relayforge.app').trim(),
  appName: String(process.env.CAPACITOR_APP_NAME || 'RelayForge').trim(),
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
    errorPath: 'offline.html',
    ...(useRemoteServer ? { url: rawServerUrl } : {}),
  },
  android: {
    backgroundColor: '#0B0D10',
    allowMixedContent: false,
    captureInput: true,
  },
};

export default config;
