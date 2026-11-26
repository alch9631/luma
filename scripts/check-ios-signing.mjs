import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const team = 'YOURTEAMID';
const sharedGroup = `${team}.com.almohab.luma.widgets`;
const multicast = 'com.apple.developer.networking.multicast';
const permits = (pattern, value) => typeof pattern === 'string'
  && (pattern === value || pattern.endsWith('*') && value.startsWith(pattern.slice(0, -1)));

// Compilation and a successful upload do not prove that the final package
// preserved capabilities. Unsigned archives have no entitlements for Xcode to
// carry through export, so inspect both signatures and provisioning profiles.
export function validateSigningEntitlements({ app, widget, appProfile, widgetProfile, distribution = false, now = Date.now() }) {
  const errors = [];
  for (const [id, entitlements, profile, groups] of [
    ['com.almohab.luma', app, appProfile, [`${team}.com.almohab.luma`, sharedGroup]],
    ['com.almohab.luma.widgets', widget, widgetProfile, [sharedGroup]],
  ]) {
    const allowed = profile?.Entitlements || {};
    const identity = `${team}.${id}`;
    const signedGroups = Array.isArray(entitlements?.['keychain-access-groups']) ? entitlements['keychain-access-groups'] : [];
    const allowedGroups = Array.isArray(allowed['keychain-access-groups']) ? allowed['keychain-access-groups'] : [];
    if (entitlements?.['application-identifier'] !== identity || entitlements?.['com.apple.developer.team-identifier'] !== team) errors.push(`${id}: incorrect signing identity/team.`);
    for (const group of groups) {
      if (!signedGroups.includes(group)) errors.push(`${id}: missing signed Keychain group ${group}.`);
      if (!allowedGroups.some(pattern => permits(pattern, group))) errors.push(`${id}: provisioning profile does not allow Keychain group ${group}.`);
    }
    if (!permits(allowed['application-identifier'], identity) || allowed['com.apple.developer.team-identifier'] !== team) errors.push(`${id}: provisioning profile has the wrong identity/team.`);
    if (!(Date.parse(profile?.ExpirationDate) > now)) errors.push(`${id}: provisioning profile is missing or expired.`);
    if (distribution && (entitlements?.['get-task-allow'] !== false || allowed['get-task-allow'] !== false)) errors.push(`${id}: TestFlight requires a distribution signature and profile.`);
  }
  if (app?.[multicast] !== true) errors.push('App signature is missing Multicast Networking; do not upload it as a Tuya-discovery build.');
  if (appProfile?.Entitlements?.[multicast] !== true) errors.push('App provisioning profile lacks Apple-approved Multicast Networking.');
  if (errors.length) throw new Error(errors.join('\n'));
}

function run(command, args, input) {
  const result = spawnSync(command, args, { input, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr?.toString().trim() || 'unsigned or invalid package'}`);
  return result.stdout;
}
export function decodeSigningPlist(bytes) { return JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', '-'], bytes)); }
const plist = decodeSigningPlist;
export function decodeSigningProfile(bytes) {
  // Profiles contain certificate Data and Date values that cannot be converted
  // wholesale with plutil. Decode locally and return only the checked fields.
  return JSON.parse(run('python3', ['-c', 'import sys,plistlib,json; p=plistlib.loads(sys.stdin.buffer.read()); d=p.get("ExpirationDate"); print(json.dumps({"Entitlements":p.get("Entitlements",{}),"ExpirationDate":d.isoformat()+"Z" if d is not None and d.tzinfo is None else d.isoformat() if d is not None else None}))'], bytes));
}

export async function checkIosSigning(input, { distribution = false } = {}) {
  const path = resolve(input);
  let directory;
  try {
    let app;
    if (path.endsWith('.ipa')) {
      distribution = true;
      directory = await mkdtemp(join(tmpdir(), 'luma-signing-check-'));
      run('/usr/bin/ditto', ['-x', '-k', path, directory]);
      const apps = (await readdir(join(directory, 'Payload'))).filter(name => name.endsWith('.app'));
      if (apps.length !== 1) throw new Error('Expected one main app in the IPA.');
      app = join(directory, 'Payload', apps[0]);
    } else app = path.endsWith('.xcarchive') ? join(path, 'Products/Applications/App.app') : path;
    const widget = join(app, 'PlugIns/LumaWidgets.appex');
    const signature = bundle => {
      const bytes = run('/usr/bin/codesign', ['--display', '--entitlements', ':-', bundle]);
      return bytes.length ? plist(bytes) : {};
    };
    const profile = bundle => decodeSigningProfile(run('/usr/bin/security', ['cms', '-D', '-i', join(bundle, 'embedded.mobileprovision')]));
    const appEntitlements = signature(app), widgetEntitlements = signature(widget);
    validateSigningEntitlements({ app: appEntitlements, widget: widgetEntitlements, appProfile: profile(app), widgetProfile: profile(widget), distribution });
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    const appInfo = plist(await readFile(join(app, 'Info.plist')));
    const widgetInfo = plist(await readFile(join(widget, 'Info.plist')));
    if (appInfo.CFBundleVersion !== widgetInfo.CFBundleVersion) throw new Error('App and widget build numbers differ.');
    const source = JSON.parse(await readFile(join(app, 'public/ios-build.json'), 'utf8'));
    if (source.nativeBuild !== appInfo.CFBundleVersion) throw new Error('Signed package and source provenance build numbers differ.');
    return { build: appInfo.CFBundleVersion, sourceCommit: source.sourceCommit, sharedKeychain: true, multicast: true, distribution };
  } finally { if (directory) await rm(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('Pass a signed .xcarchive, .app, or .ipa. Check the signed archive BEFORE export and the final IPA BEFORE upload.');
    console.log(JSON.stringify(await checkIosSigning(process.argv[2], { distribution: process.argv.includes('--distribution') }), null, 2));
  } catch (error) { console.error(`iOS signing check failed: ${error.message}`); process.exitCode = 1; }
}
