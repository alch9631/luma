import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function buildOffline(root = '.') {
  const dist = join(root, 'dist');
  const assets = (await readdir(join(dist, 'assets'))).filter(name => /\.(js|css)$/.test(name)).sort().map(name => `/assets/${name}`);
  const html = await readFile(join(dist, 'index.html'));
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.webmanifest'), 'utf8'));
  const icons = (await readdir(dist)).filter(name => /^(?:icon[^/]*\.(?:png|svg)|apple-touch-icon(?:-[^/]*)?\.png)$/.test(name)).sort().map(name => `/${name}`);
  const linkedIcons = [...html.toString().matchAll(/<link\b[^>]*\brel=["'](?:icon|apple-touch-icon)["'][^>]*>/g)]
    .map(([tag]) => tag.match(/\bhref=["']([^"']+)["']/)?.[1]).filter(Boolean);
  const files = [...new Set(['/', '/manifest.webmanifest', ...icons, ...linkedIcons, ...(manifest.icons || []).map(icon => icon.src), ...assets])];
  // Refresh the shell when only an icon changes, even if its URL and HTML are unchanged.
  const hash = createHash('sha256').update(html);
  for (const path of files.filter(path => path !== '/')) {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('..')) throw new Error(`Offline asset must use a local absolute path: ${path}`);
    const pathname = new URL(path, 'https://luma.invalid').pathname;
    hash.update(path).update(await readFile(join(dist, pathname.slice(1))));
  }
  const version = hash.digest('hex').slice(0, 12);
  const worker = (await readFile(join(root, 'public/sw.js'), 'utf8'))
    .replace("'luma-shell-v1'", JSON.stringify(`luma-shell-${version}`))
    .replace('const ASSETS = [];', `const ASSETS = ${JSON.stringify(files)};`);
  await writeFile(join(dist, 'sw.js'), worker);
  return { version, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { files } = await buildOffline();
  console.log(`Offline shell prepared: ${files.length} assets.`);
}
