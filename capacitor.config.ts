import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.almohab.luma',
  appName: 'Luma',
  webDir: 'dist',
  ios: { contentInset: 'never', preferredContentMode: 'mobile' },
  plugins: { SystemBars: { style: 'DEFAULT' } },
};
export default config;
