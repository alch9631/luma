import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

export async function writeIosBuildInfo(root = fileURLToPath(new URL('../', import.meta.url)), environment = process.env) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const cloud = environment.CI_XCODE_CLOUD === 'TRUE';
  const sourceCommit = git('rev-parse', 'HEAD');
  const upstream = spawnSync('git', ['rev-parse', '--verify', 'refs/remotes/origin/main'], { cwd: root, encoding: 'utf8' });
  const upstreamCommit = upstream.status === 0 ? upstream.stdout.trim() : null;
  let upstreamVerified = false;
  if (upstreamCommit) {
    const ancestry = spawnSync('git', ['merge-base', '--is-ancestor', upstreamCommit, sourceCommit], { cwd: root });
    upstreamVerified = ancestry.status === 0;
    if (!upstreamVerified) {
      const behind = spawnSync('git', ['merge-base', '--is-ancestor', sourceCommit, upstreamCommit], { cwd: root });
      if (behind.status === 0 || !(cloud && git('rev-parse', '--is-shallow-repository') === 'true')) {
        throw new Error('This checkout does not include origin/main. Fetch the latest source before preparing iOS.');
      }
    }
  } else if (!cloud) {
    throw new Error('Missing origin/main. Fetch the latest source before preparing iOS.');
  }
  // Cloud checkouts can omit remote refs or history. Always identify their exact
  // commit, and record unavailable ancestry instead of inventing an upstream SHA.
  if (!upstreamVerified) console.log('Xcode Cloud checkout has no verifiable origin/main ancestry; recording the exact source commit.');
  const plist = await readFile(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  const projectBuild = plist.match(/CURRENT_PROJECT_VERSION = (\d+);/)?.[1];
  if (!projectBuild) throw new Error('Missing native build number.');
  const nativeBuild = cloud ? environment.CI_BUILD_NUMBER : projectBuild;
  if (!/^[1-9]\d*$/.test(nativeBuild || '') || !Number.isSafeInteger(Number(nativeBuild))) throw new Error('Missing or invalid iOS build number.');
  if (cloud && Number(nativeBuild) <= Number(projectBuild)) {
    throw new Error(`Set Xcode Cloud's next build number above ${projectBuild} in App Store Connect → Xcode Cloud → Settings → Build Number before distributing this version.`);
  }
  async function files(directory) {
    const result = [];
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      const name = join(directory, entry.name);
      if (name === 'public/ios-build.json') continue;
      if (entry.isDirectory()) result.push(...await files(name));
      else if (entry.isFile()) result.push(name);
    }
    return result;
  }
  const digest = createHash('sha256');
  for (const name of [...await files('src'), ...await files('public'), 'index.html', 'capacitor.config.ts'].sort()) {
    digest.update(name).update('\0').update(await readFile(join(root, name)));
  }
  const info = {
    version: JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version,
    nativeBuild, sourceCommit, upstreamCommit, upstreamVerified,
    buildEnvironment: cloud ? 'xcode-cloud' : environment.GITHUB_ACTIONS === 'true' ? 'github-actions' : 'local',
    sourceDigest: digest.digest('hex'),
    iconDigest: createHash('sha256').update(await readFile(join(root, 'public/icon.svg'))).digest('hex'),
  };
  await writeFile(join(root, 'public/ios-build.json'), JSON.stringify(info, null, 2) + '\n');
  console.log(`iOS build ${nativeBuild} source: ${sourceCommit}`);
  return info;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await writeIosBuildInfo();
}
