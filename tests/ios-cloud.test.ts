import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeIosBuildInfo } from '../scripts/write-ios-build-info.mjs';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
const git = (directory: string, ...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'luma-ios-cloud-')); directories.push(directory);
  for (const name of ['src', 'public', 'ios/App/App.xcodeproj', 'ios/App/ci_scripts']) await mkdir(join(directory, name), { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'src/main.tsx'), 'export const app = "Luma";'),
    writeFile(join(directory, 'public/icon.svg'), '<svg/>'),
    writeFile(join(directory, 'index.html'), '<main/>'),
    writeFile(join(directory, 'capacitor.config.ts'), 'export default {};'),
    writeFile(join(directory, 'package.json'), '{"version":"0.1.0"}'),
    writeFile(join(directory, 'ios/App/App.xcodeproj/project.pbxproj'), 'CURRENT_PROJECT_VERSION = 3;'),
  ]);
  git(directory, 'init', '-q', '--initial-branch=main');
  git(directory, 'add', '.');
  git(directory, '-c', 'user.name=Luma CI Tests', '-c', 'user.email=ci@example.invalid', 'commit', '-qm', 'Initial fixture');
  git(directory, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return directory;
}

describe('iOS source provenance on Xcode Cloud', () => {
  it('keeps local build numbering and excludes generated provenance from the source digest', async () => {
    const directory = await fixture();
    const first = await writeIosBuildInfo(directory, {});
    const second = await writeIosBuildInfo(directory, {});
    expect(first).toMatchObject({ nativeBuild: '3', buildEnvironment: 'local', upstreamVerified: true });
    expect(first.sourceCommit).toBe(git(directory, 'rev-parse', 'HEAD'));
    expect(second.sourceDigest).toBe(first.sourceDigest);
  });

  it('records the cloud build number and exact commit when remote refs are absent', async () => {
    const directory = await fixture();
    git(directory, 'update-ref', '-d', 'refs/remotes/origin/main');
    const info = await writeIosBuildInfo(directory, { CI_XCODE_CLOUD: 'TRUE', CI_BUILD_NUMBER: '4' });
    expect(info).toMatchObject({ nativeBuild: '4', buildEnvironment: 'xcode-cloud', upstreamCommit: null, upstreamVerified: false });
    expect(info.sourceCommit).toBe(git(directory, 'rev-parse', 'HEAD'));
    expect(await readFile(join(directory, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8')).toBe('CURRENT_PROJECT_VERSION = 3;');
  });

  it('identifies a GitHub-hosted compilation while enforcing its upstream source check', async () => {
    const directory = await fixture();
    const info = await writeIosBuildInfo(directory, { GITHUB_ACTIONS: 'true' });
    expect(info).toMatchObject({ buildEnvironment: 'github-actions', nativeBuild: '3', upstreamVerified: true });
    expect(info.sourceCommit).toBe(git(directory, 'rev-parse', 'HEAD'));
    git(directory, 'update-ref', '-d', 'refs/remotes/origin/main');
    await expect(writeIosBuildInfo(directory, { GITHUB_ACTIONS: 'true' })).rejects.toThrow('Missing origin/main');
  });

  it.each([undefined, '0', '3', '-1', '4.1', 'abc'])('rejects missing, invalid, or already-used cloud build number %s', async build => {
    await expect(writeIosBuildInfo(await fixture(), { CI_XCODE_CLOUD: 'TRUE', CI_BUILD_NUMBER: build })).rejects.toThrow(/build number/);
  });

  it('still rejects a known-stale checkout locally and on the cloud with complete history', async () => {
    const directory = await fixture(), original = git(directory, 'rev-parse', 'HEAD');
    git(directory, '-c', 'user.name=Luma CI Tests', '-c', 'user.email=ci@example.invalid', 'commit', '--allow-empty', '-qm', 'New upstream');
    git(directory, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(directory, 'checkout', '-q', '--detach', original);
    await expect(writeIosBuildInfo(directory, {})).rejects.toThrow('does not include origin/main');
    await expect(writeIosBuildInfo(directory, { CI_XCODE_CLOUD: 'TRUE', CI_BUILD_NUMBER: '4' })).rejects.toThrow('does not include origin/main');
    await writeFile(join(directory, '.git/shallow'), original + '\n');
    await expect(writeIosBuildInfo(directory, { CI_XCODE_CLOUD: 'TRUE', CI_BUILD_NUMBER: '4' })).rejects.toThrow('does not include origin/main');
  });

  it('requires origin/main for local preparation', async () => {
    const directory = await fixture(); git(directory, 'update-ref', '-d', 'refs/remotes/origin/main');
    await expect(writeIosBuildInfo(directory, {})).rejects.toThrow('Missing origin/main');
  });

  it('marks unavailable shallow ancestry honestly without blocking a cloud checkout', async () => {
    const directory = await fixture();
    git(directory, '-c', 'user.name=Luma CI Tests', '-c', 'user.email=ci@example.invalid', 'commit', '--allow-empty', '-qm', 'Cloud source');
    await writeFile(join(directory, '.git/shallow'), git(directory, 'rev-parse', 'HEAD') + '\n');
    const info = await writeIosBuildInfo(directory, { CI_XCODE_CLOUD: 'TRUE', CI_BUILD_NUMBER: '4' });
    expect(info.upstreamVerified).toBe(false);
    expect(info.upstreamCommit).toBe(git(directory, 'rev-parse', 'origin/main'));
    expect(info.sourceCommit).toBe(git(directory, 'rev-parse', 'HEAD'));
  });
});

describe('Xcode Cloud post-clone hook', () => {
  it('runs dependency installation, tests, and bundle preparation from the repository root, stopping on failure', async () => {
    const directory = await fixture(), bin = join(directory, 'bin'), trace = join(directory, 'commands');
    await mkdir(bin);
    const hook = join(directory, 'ios/App/ci_scripts/ci_post_clone.sh');
    await copyFile(new URL('../ios/App/ci_scripts/ci_post_clone.sh', import.meta.url), hook);
    await writeFile(join(bin, 'brew'), '#!/bin/sh\nif [ "$1" = "--prefix" ]; then printf "%s\\n" "$LUMA_TEST_BIN"; else printf "brew %s\\n" "$*" >> "$LUMA_TEST_TRACE"; fi\n');
    await writeFile(join(bin, 'npm'), '#!/bin/sh\nprintf "%s: npm %s\\n" "$PWD" "$*" >> "$LUMA_TEST_TRACE"\nif [ "$1" = "test" ]; then exit "${LUMA_TEST_FAILURE:-0}"; fi\n');
    await writeFile(join(bin, 'swift'), '#!/bin/sh\nprintf "%s: swift %s\\n" "$PWD" "$*" >> "$LUMA_TEST_TRACE"\n');
    await chmod(join(bin, 'swift'), 0o755);
    await chmod(join(bin, 'brew'), 0o755); await chmod(join(bin, 'npm'), 0o755);
    const env = { ...process.env, CI_XCODE_CLOUD: 'TRUE', PATH: `${bin}:${process.env.PATH}`, LUMA_TEST_BIN: directory, LUMA_TEST_TRACE: trace };
    const success = spawnSync('/bin/sh', [hook], { cwd: tmpdir(), env, encoding: 'utf8' });
    expect(success.status, success.stderr).toBe(0);
    expect((await readFile(trace, 'utf8')).split('\n')).toEqual([
      'brew install node@22 librsvg', `${directory}: npm ci --no-audit --no-fund`, `${directory}: npm test`, `${directory}: swift test --package-path ios/WidgetSupport`, `${directory}: npm run ios:prepare`, '',
    ]);
    await writeFile(trace, '');
    const failed = spawnSync('/bin/sh', [hook], { env: { ...env, LUMA_TEST_FAILURE: '17' }, encoding: 'utf8' });
    expect(failed.status).toBe(17);
    expect(await readFile(trace, 'utf8')).not.toContain('ios:prepare');
  });

  it('does not install tools or build anything when invoked outside Xcode Cloud', () => {
    const result = spawnSync('/bin/sh', [new URL('../ios/App/ci_scripts/ci_post_clone.sh', import.meta.url).pathname], { env: { CI_XCODE_CLOUD: '' }, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('No local dependencies were installed');
  });
});
