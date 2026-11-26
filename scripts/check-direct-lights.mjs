import { spawnSync } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

if (process.platform !== 'darwin') throw new Error('Native Wi-Fi checks require Apple’s Swift toolchain on macOS.');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, '.output/direct-lights-check');
const cache = process.env.CLANG_MODULE_CACHE_PATH || join(tmpdir(), 'luma-direct-lights-module-cache');
await mkdir(output, { recursive: true });
await mkdir(cache, { recursive: true });
const directory = join(root, 'ios/WidgetSupport/Sources/LumaWidgetSupport');
const sources = (await readdir(directory)).filter(name => name.endsWith('.swift')).sort().map(name => join(directory, name));
const binary = join(output, 'check-direct-lights');
const compilation = spawnSync('swiftc', ['-parse-as-library', '-module-cache-path', cache, ...sources,
  join(root, 'ios/WidgetSupport/Tests/LumaWidgetSupportTests/DirectLightsTests.swift'),
  join(root, 'scripts/check-direct-lights.swift'), '-o', binary], { cwd: root, stdio: 'inherit' });
if (compilation.status !== 0) process.exit(compilation.status || 1);
const check = spawnSync(binary, [], { cwd: root, stdio: 'inherit' });
if (check.status !== 0) process.exit(check.status || 1);
if (process.env.LUMA_TINYTUYA_PYTHON) {
  const sessions = spawnSync(process.env.LUMA_TINYTUYA_PYTHON, [join(root, 'scripts/test-native-tuya.py'), binary], { cwd: root, stdio: 'inherit' });
  if (sessions.status !== 0) process.exit(sessions.status || 1);
}
