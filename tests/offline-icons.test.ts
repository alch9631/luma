import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildOffline } from '../scripts/build-offline.mjs';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'luma-icon-cache-')); directories.push(directory);
  await mkdir(join(directory, 'dist/assets'), { recursive: true });
  await mkdir(join(directory, 'public'));
  await writeFile(join(directory, 'dist/index.html'), '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon-v2.png"><link rel="icon" href="/icon.svg?v=2">');
  await writeFile(join(directory, 'dist/manifest.webmanifest'), JSON.stringify({ icons: [{ src: '/icon-512-v2.png' }] }));
  await writeFile(join(directory, 'dist/apple-touch-icon-v2.png'), 'apple-icon');
  await writeFile(join(directory, 'dist/icon-512-v2.png'), 'manifest-icon');
  await writeFile(join(directory, 'dist/icon.svg'), '<svg/>');
  await writeFile(join(directory, 'public/sw.js'), "const CACHE = 'luma-shell-v1';\nconst ASSETS = [];");
  return directory;
}
async function build(directory: string) {
  await buildOffline(directory);
  return readFile(join(directory, 'dist/sw.js'), 'utf8');
}

describe('offline app icons', () => {
  it('preloads the versioned Apple and manifest icons, including the favicon query', async () => {
    const worker = await build(await fixture());
    expect(worker).toContain('"/apple-touch-icon-v2.png"');
    expect(worker).toContain('"/icon-512-v2.png"');
    expect(worker).toContain('"/icon.svg?v=2"');
  });
  it('changes the cache version when only the icon image changes', async () => {
    const directory = await fixture(), before = await build(directory);
    await writeFile(join(directory, 'dist/apple-touch-icon-v2.png'), 'replacement-icon');
    const after = await build(directory);
    expect(after.match(/const CACHE = (.*);/)?.[1]).not.toBe(before.match(/const CACHE = (.*);/)?.[1]);
  });
});
