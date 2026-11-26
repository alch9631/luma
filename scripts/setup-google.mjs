import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const python = join(root, '.luma', 'google-env', 'bin', 'python');
function run(args) { const result = spawnSync('uv', args, { cwd: root, stdio: 'inherit' }); if (result.error) throw new Error('Install uv on this home server to set up Google command support.'); if (result.status !== 0) process.exit(result.status || 1); }
if (!existsSync(python)) run(['venv', '.luma/google-env', '--python', 'python3']);
run(['pip', 'install', '--python', python, '-r', 'server/requirements-google.txt']);
