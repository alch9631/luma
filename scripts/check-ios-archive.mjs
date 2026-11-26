import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const check = (condition, message) => { if (!condition) throw new Error(message); };
function plist(path) {
  const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' });
  check(result.status === 0, 'Could not read an archived property list: ' + path);
  return JSON.parse(result.stdout);
}
export async function checkIosArchive(archivePath) {
  const app = join(resolve(archivePath), 'Products/Applications/App.app');
  const extension = join(app, 'PlugIns/LumaWidgets.appex');
  const appInfo = plist(join(app, 'Info.plist'));
  const widgetInfo = plist(join(extension, 'Info.plist'));
  const provenance = JSON.parse(await readFile(join(app, 'public/ios-build.json'), 'utf8'));
  check(appInfo.CFBundleIdentifier === 'com.almohab.luma', 'Unexpected archived app.');
  check(widgetInfo.CFBundleIdentifier === 'com.almohab.luma.widgets', 'The Luma widget extension is missing or has the wrong identity.');
  check(widgetInfo.NSExtension?.NSExtensionPointIdentifier === 'com.apple.widgetkit-extension', 'The embedded extension must be a WidgetKit extension.');
  check(appInfo.CFBundleVersion === widgetInfo.CFBundleVersion && appInfo.CFBundleVersion === provenance.nativeBuild, 'The app, widget, and provenance build numbers must match.');
  check(appInfo.CFBundleShortVersionString === widgetInfo.CFBundleShortVersionString, 'The app and widget versions must match.');
  check(appInfo.LumaWidgetKeychainAccessGroup === 'YOURTEAMID.com.almohab.luma.widgets'
    && widgetInfo.LumaWidgetKeychainAccessGroup === appInfo.LumaWidgetKeychainAccessGroup, 'The app and widget must use the configured shared Keychain group.');
  check(Number.parseFloat(widgetInfo.MinimumOSVersion) >= 17, 'Interactive widgets require iOS 17 or later.');
  check(widgetInfo.CFBundleExecutable === 'LumaWidgets', 'Unexpected widget executable.');
  const binary = await readFile(join(extension, 'LumaWidgets'));
  check(binary.readUInt32LE(0) === 0xfeedfacf && binary.readUInt32LE(4) === 0x0100000c, 'The widget must contain an arm64 iPhone executable.');
  await readFile(join(extension, 'PrivacyInfo.xcprivacy'));
  console.log('Verified native WidgetKit extension embedded in Luma build ' + appInfo.CFBundleVersion + '.');
  return { build: appInfo.CFBundleVersion, widgetBundleId: widgetInfo.CFBundleIdentifier, sourceCommit: provenance.sourceCommit };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv[2], 'Pass the compiled .xcarchive path.');
    await checkIosArchive(process.argv[2]);
  } catch (error) {
    console.error('iOS archive check failed: ' + error.message);
    process.exitCode = 1;
  }
}
