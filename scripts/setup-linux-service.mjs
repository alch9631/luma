import { execFileSync } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lanListenAddress } from '../server/wiz.mjs';

const install = process.argv.includes('--install');
if (process.argv.slice(2).some(argument => !['--prepare', '--install'].includes(argument))) throw new Error('Use --prepare or --install.');
if (install && process.platform !== 'linux') throw new Error('Installing the Linux service requires Linux.');
const project = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.LUMA_PORT || 5174);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('LUMA_PORT must be between 1024 and 65535.');
const bindAddress = process.env.LUMA_BIND_ADDRESS || '0.0.0.0';
if (!['0.0.0.0', '127.0.0.1'].includes(bindAddress)) throw new Error('LUMA_BIND_ADDRESS must be 0.0.0.0 or 127.0.0.1.');
const interfaces = process.env.LUMA_LAN_INTERFACES || '';
if (interfaces && !/^[a-zA-Z0-9_.:-]+(?:,[a-zA-Z0-9_.:-]+)*$/.test(interfaces)) throw new Error('LUMA_LAN_INTERFACES must be a comma-separated list of interface names.');
const lanInterface = process.env.LUMA_LAN_LISTEN_INTERFACE || '';
if (lanInterface && !/^[a-zA-Z0-9_.:-]+$/.test(lanInterface)) throw new Error('LUMA_LAN_LISTEN_INTERFACE must be one interface name.');
const lanAddress = lanListenAddress(lanInterface);
if (lanAddress && bindAddress !== '127.0.0.1') throw new Error('An additional LAN listener requires LUMA_BIND_ADDRESS=127.0.0.1.');
// systemd parses these values itself; shell quoting is not used. Escape specifiers too.
const quote = value => {
  if (/[\r\n\0]/.test(value)) throw new Error('Service paths must not contain control characters.');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
};
await access(join(project, 'dist/index.html'));
await access(join(project, 'server/bridge.mjs'));
const unit = `[Unit]
Description=Luma home lighting bridge
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${project.replace(/%/g, '%%')}
ExecStart=${quote(process.execPath)} ${quote(join(project, 'server/bridge.mjs'))}
Environment=NODE_ENV=production
Environment=LUMA_PORT=${port}
Environment=LUMA_BIND_ADDRESS=${bindAddress}
${interfaces ? `Environment=LUMA_LAN_INTERFACES=${interfaces}\n` : ''}${lanInterface ? `Environment=LUMA_LAN_LISTEN_INTERFACE=${lanInterface}\n` : ''}Restart=on-failure
RestartSec=5
TimeoutStopSec=15
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
`;
const staging = join(project, '.output/linux-service');
await mkdir(staging, { recursive: true });
const stagedUnit = join(staging, 'luma.service');
await writeFile(stagedUnit, unit);
if (lanAddress) console.log(`Additional paired LAN listener: ${lanAddress}:${port} on ${lanInterface}.`);
if (!install) {
  console.log(`Prepared ${stagedUnit}\nReview it, then run npm run setup:linux -- --install on the Linux host.`);
} else {
  const run = (command, arguments_) => execFileSync(command, arguments_, { stdio: 'inherit' });
  run('systemd-analyze', ['--user', 'verify', stagedUnit]);
  await mkdir(join(project, '.luma'), { recursive: true, mode: 0o700 });
  const units = join(homedir(), '.config/systemd/user');
  await mkdir(units, { recursive: true });
  await writeFile(join(units, 'luma.service'), unit, { mode: 0o600 });
  run('systemctl', ['--user', 'daemon-reload']);
  run('systemctl', ['--user', 'enable', 'luma.service']);
  run('systemctl', ['--user', 'restart', 'luma.service']);
  run('systemctl', ['--user', 'is-active', 'luma.service']);
  console.log('Luma is running as your user service. Enable user lingering with loginctl if this host must start it before login.');
}
