import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkIosSigning } from './check-ios-signing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function run(command, args, input) {
  const env = { ...process.env };
  delete env.APP_STORE_CONNECT_PRIVATE_KEY;
  const result = spawnSync(command, args, { cwd: root, input, env, stdio: input === undefined ? 'inherit' : ['pipe', 'pipe', 'pipe'] });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal}).`);
  return result.stdout;
}

// Upload only from a signed archive that preserves all requested capabilities.
// First export to disk, validate the production IPA, then submit the same signed
// archive with the same export options. Never upload an unsigned archive directly.
try {
  const checkOnly = process.argv.includes('--check-only');
  const input = process.argv.slice(2).find(value => value !== '--check-only');
  if (!input) throw new Error('Pass the signed .xcarchive to upload. Use --check-only for validation without export or upload.');
  const archive = resolve(input);
  const before = await checkIosSigning(archive);
  if (checkOnly) { console.log(JSON.stringify(before, null, 2)); process.exit(0); }
  const output = join(dirname(archive), `Luma-${before.build}-verified-${Date.now()}`);
  await mkdir(output, { recursive: false });
  const original = join(root, 'ios/TestFlightExportOptions.plist');
  const conversion = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', original]);
  if (conversion.status !== 0) throw new Error('Could not read TestFlight export options.');
  const options = JSON.parse(conversion.stdout);
  if (options.destination !== 'upload' || options.testFlightInternalTestingOnly !== true) throw new Error('Use the internal TestFlight upload options.');
  const localOptions = join(output, 'ExportOptions.plist');
  await writeFile(localOptions, run('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '--', '-'], Buffer.from(JSON.stringify({ ...options, destination: 'export' }))));
  const authentication = [];
  if (process.env.LUMA_APPLE_KEY_PATH) {
    if (!process.env.APP_STORE_CONNECT_KEY_ID || !process.env.APP_STORE_CONNECT_ISSUER_ID) throw new Error('Apple key ID and issuer are required with the key path.');
    authentication.push('-authenticationKeyPath', process.env.LUMA_APPLE_KEY_PATH,
      '-authenticationKeyID', process.env.APP_STORE_CONNECT_KEY_ID, '-authenticationKeyIssuerID', process.env.APP_STORE_CONNECT_ISSUER_ID);
  }
  const exportTo = join(output, 'Export');
  const common = ['-exportArchive', '-archivePath', archive, '-allowProvisioningUpdates', ...authentication];
  run('xcodebuild', [...common, '-exportOptionsPlist', localOptions, '-exportPath', exportTo]);
  const files = (await readdir(exportTo)).filter(name => name.endsWith('.ipa'));
  if (files.length !== 1) throw new Error('Expected one production IPA before upload.');
  const verified = await checkIosSigning(join(exportTo, files[0]), { distribution: true });
  if (verified.sourceCommit !== before.sourceCommit || verified.build !== before.build) throw new Error('Export changed the source/build identity.');
  await writeFile(join(output, 'verified-signing.json'), JSON.stringify(verified, null, 2) + '\n');
  run('xcodebuild', [...common, '-exportOptionsPlist', original, '-exportPath', join(output, 'Upload')]);
  await writeFile(join(output, 'upload-succeeded.json'), JSON.stringify({ ...verified, uploadedAt: new Date().toISOString() }, null, 2) + '\n');
  console.log(`Verified build ${verified.build} uploaded to internal TestFlight. Receipt: ${output}`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
