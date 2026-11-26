import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFile(new URL(`../${path}`, import.meta.url));
const check = (condition, message) => { if (!condition) throw new Error(message); };

try {
  const config = JSON.parse(await read('ios/App/App/capacitor.config.json'));
  check(config.appId === 'com.almohab.luma' && config.appName === 'Luma', 'The native app identity is out of sync. Run npm run ios:prepare.');
  check(!config.server?.url && !config.server?.allowNavigation?.length, 'Ship bundled assets without a remote development server or navigation wildcard.');
  const [web, native] = await Promise.all([read('dist/index.html'), read('ios/App/App/public/index.html')]);
  check(web.equals(native), 'The iOS web bundle is stale. Run npm run ios:prepare.');
  const sourceInfo = await read('dist/ios-build.json');
  check(sourceInfo.equals(await read('ios/App/App/public/ios-build.json')), 'The native source provenance is stale. Run npm run ios:prepare.');
  const provenance = JSON.parse(sourceInfo);
  const project = (await read('ios/App/App.xcodeproj/project.pbxproj')).toString();
  const expectedBuild = process.env.CI_XCODE_CLOUD === 'TRUE'
    ? process.env.CI_BUILD_NUMBER : project.match(/CURRENT_PROJECT_VERSION = (\d+);/)?.[1];
  check(provenance.nativeBuild === expectedBuild, 'The bundled build number does not match this local or Xcode Cloud build.');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  check(head.status === 0 && provenance.sourceCommit === head.stdout.trim(), 'The iOS bundle was built from a different Git checkout.');
  const iconDigest = createHash('sha256').update(await read('public/icon.svg')).digest('hex');
  check(provenance.iconDigest === iconDigest, 'The bundled icon source is stale. Run npm run ios:prepare.');
  check(!config.ios?.backgroundColor && config.plugins?.SystemBars?.style === 'DEFAULT', 'Native chrome must support both light and dark appearance.');
  check(project.includes('PrivacyInfo.xcprivacy in Resources'), 'The app privacy manifest must be a target resource.');
  const plist = (await read('ios/App/App/Info.plist')).toString();
  check(!plist.includes('<key>UIUserInterfaceStyle</key>') && !plist.includes('<key>UIStatusBarStyle</key>'), 'Let the iPhone appearance control the initial interface and status bar style.');
  const widgetPlist = (await read('ios/App/LumaWidgets/Info.plist')).toString();
  check(widgetPlist.includes('com.apple.widgetkit-extension') && project.includes('Embed App Extensions'), 'The WidgetKit target must be embedded in the app.');
  const sharedGroup = '$(AppIdentifierPrefix)com.almohab.luma.widgets';
  for (const path of ['ios/App/App/App.entitlements', 'ios/App/LumaWidgets/LumaWidgets.entitlements']) {
    check((await read(path)).toString().includes(sharedGroup), 'The app and widget require the same secure Keychain access group.');
  }
  check(plist.includes('NSLocalNetworkUsageDescription') && plist.includes('NSAllowsLocalNetworking'), 'Local network permissions are missing.');
  check(project.includes('LumaLANPlugin.swift in Sources'), 'The native Wi-Fi plugin must be compiled into the app.');
  const bridgeController = (await read('ios/App/App/LumaNavigationPlugin.swift')).toString();
  check(bridgeController.includes('registerPluginInstance(LumaLANPlugin())'), 'Register the native Wi-Fi plugin before loading the interface.');
  check(project.includes('LumaNavigationPlugin.swift in Sources') && bridgeController.includes('registerPluginInstance(LumaNavigationPlugin())'), 'Compile and register the native navigation plugin.');
  check((await read('ios/App/App/App.entitlements')).toString().includes('com.apple.developer.networking.multicast'), 'Tuya broadcast discovery requires the multicast networking entitlement and a matching provisioning profile.');
  check(!plist.includes('NSAllowsArbitraryLoads'), 'Use the local-network ATS exception, without a blanket transport-security bypass.');
  const icon = await read('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
  check(icon.readUInt32BE(16) === 1024 && icon.readUInt32BE(20) === 1024, 'The app icon must be 1024 × 1024.');
  if (process.platform === 'darwin') {
    const lint = spawnSync('plutil', ['-lint', 'ios/App/App/Info.plist', 'ios/App/App/PrivacyInfo.xcprivacy', 'ios/App/App.xcodeproj/project.pbxproj', 'ios/App/LumaWidgets/Info.plist', 'ios/App/App/App.entitlements', 'ios/App/LumaWidgets/LumaWidgets.entitlements'], { cwd: root, encoding: 'utf8' });
    check(lint.status === 0, lint.stdout || lint.stderr || 'Native project property-list validation failed.');
    const xcode = spawnSync('xcodebuild', ['-version'], { encoding: 'utf8' });
    if (xcode.status === 0) console.log(xcode.stdout.trim());
    else console.log('Native build pending: install Xcode 26+ and select its developer tools.');
  } else console.log('Native builds require a Mac with Xcode 26+.');
  console.log(`iOS build ${provenance.nativeBuild} verified from Git ${provenance.sourceCommit}: bundled UI, current artwork, adaptive appearance, app identity, permissions, and privacy manifest.`);
} catch (error) {
  console.error(`iOS check failed: ${error.message}`);
  process.exitCode = 1;
}
