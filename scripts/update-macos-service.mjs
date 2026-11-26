import { execFileSync } from 'node:child_process';
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Give the existing user service its own app identity for macOS Local Network consent.
// Never inherit another app's permission or change the system's network privacy settings.
if (process.platform !== 'darwin') throw new Error('This service updater requires macOS.');
const install = process.argv.includes('--install');
if (process.argv.slice(2).some(argument => !['--prepare', '--install'].includes(argument))) throw new Error('Use --prepare or --install.');
const project = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(homedir(), 'Library/Application Support/Luma');
const label = 'com.luma.home-bridge';
const installedApp = join(runtime, 'Luma Bridge.app');
const staging = join(project, '.output/macos-service');
const stagedApp = join(staging, 'Luma Bridge.app');
const contents = join(stagedApp, 'Contents');
const agent = join(homedir(), 'Library/LaunchAgents', `${label}.plist`);
const domain = `gui/${process.getuid()}`;
const xml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
const plist = dictionary => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${Object.entries(dictionary).map(([key, value]) => `<key>${xml(key)}</key>${typeof value === 'boolean' ? `<${value}/>` : typeof value === 'number' ? `<integer>${value}</integer>` : Array.isArray(value) ? `<array>${value.map(item => `<string>${xml(item)}</string>`).join('')}</array>` : `<string>${xml(value)}</string>`}`).join('')}</dict></plist>\n`;
const run = (command, arguments_) => execFileSync(command, arguments_, { stdio: 'inherit' });

await access(join(runtime, '.luma')); // Update only the established runtime; do not migrate private data.
await access(join(project, 'dist/index.html'));
await mkdir(join(contents, 'MacOS'), { recursive: true });
let node = process.execPath;
try { await access('/usr/local/bin/node'); node = '/usr/local/bin/node'; } catch { /* Use the current Node installation. */ }
const appInfo = plist({ CFBundleIdentifier: label, CFBundleExecutable: 'LumaBridge', CFBundleName: 'Luma Bridge', CFBundleDisplayName: 'Luma Bridge', CFBundlePackageType: 'APPL', CFBundleVersion: '1', LSUIElement: true, NSLocalNetworkUsageDescription: 'Luma discovers and controls your smart bulbs on your home network.', LumaNodePath: node, LumaRuntimeRoot: runtime });
await writeFile(join(contents, 'Info.plist'), appInfo);
run('xcrun', ['clang', '-fobjc-arc', '-fblocks', '-framework', 'AppKit', join(project, 'scripts/macos-bridge-launcher.m'), '-o', join(contents, 'MacOS/LumaBridge')]);
run('codesign', ['--force', '--sign', '-', '--identifier', label, stagedApp]);
const agentInfo = plist({ Label: label, AssociatedBundleIdentifiers: [label], ProgramArguments: [join(installedApp, 'Contents/MacOS/LumaBridge')], WorkingDirectory: runtime, RunAtLoad: true, KeepAlive: true, ThrottleInterval: 10, Umask: 63, StandardOutPath: join(runtime, '.luma/service.stdout.log'), StandardErrorPath: join(runtime, '.luma/service.stderr.log') });
const stagedAgent = join(staging, `${label}.plist`);
await writeFile(stagedAgent, agentInfo);
run('plutil', ['-lint', join(contents, 'Info.plist'), stagedAgent]);
if (!install) {
  console.log(`Prepared ${stagedApp}\nReview ${stagedAgent}, then run npm run update:macos -- --install.`);
} else {
  const previousAgent = await readFile(agent);
  // Keep an unchanged launcher binary: its UUID is part of macOS's consent identity.
  let sameLauncher = false;
  try {
    sameLauncher = (await readFile(join(installedApp, 'Contents/Info.plist'), 'utf8')) === appInfo && (await readFile(join(runtime, 'macos-bridge-launcher.m'), 'utf8')) === (await readFile(join(project, 'scripts/macos-bridge-launcher.m'), 'utf8'));
    await access(join(installedApp, 'Contents/MacOS/LumaBridge'));
  } catch { sameLauncher = false; }
  if (!sameLauncher) await cp(stagedApp, installedApp, { recursive: true });
  await cp(join(project, 'scripts/macos-bridge-launcher.m'), join(runtime, 'macos-bridge-launcher.m'));
  for (const folder of ['server', 'dist']) await cp(join(project, folder), join(runtime, folder), { recursive: true });
  run('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', installedApp]);
  run('launchctl', ['bootout', `${domain}/${label}`]);
  try {
    await mkdir(dirname(agent), { recursive: true });
    await writeFile(agent, agentInfo, { mode: 0o600 });
    run('launchctl', ['bootstrap', domain, agent]);
  } catch (error) {
    await writeFile(agent, previousAgent, { mode: 0o600 });
    run('launchctl', ['bootstrap', domain, agent]);
    throw error;
  }
  console.log('Luma Bridge is installed. Allow its Local Network request so it can reach your bulbs.');
}
