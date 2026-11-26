import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const source = readFileSync(new URL('public/icon.svg', root));
const outputs = [
  ['public/icon-192.png', 192],
  ['public/icon-512.png', 512],
  ['public/apple-touch-icon.png', 180],
  ['public/icon-192-v2.png', 192],
  ['public/icon-512-v2.png', 512],
  ['public/apple-touch-icon-v2.png', 180],
  ['ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024],
];

for (const [path, size] of outputs) {
  // Render every size from the vector, rather than enlarging an old PNG export.
  // The opaque background lets iOS apply its own icon mask without alpha edges.
  const result = spawnSync('rsvg-convert', [
    '--width', String(size), '--height', String(size),
    '--background-color', '#182118', '--output', fileURLToPath(new URL(path, root)),
  ], { input: source, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    console.error(result.error?.code === 'ENOENT'
      ? 'Icon generation needs rsvg-convert (librsvg). Install it, then run npm run icons:build.'
      : result.stderr || result.error?.message || 'Icon generation failed.');
    process.exit(1);
  }
  console.log(`Updated ${path} (${size} × ${size}).`);
}
