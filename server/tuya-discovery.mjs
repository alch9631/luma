import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isPrivateIp, lanInterfaces } from './wiz.mjs';
import { discoverTuyaLan } from './tuya-lan.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const messages = {
  runtime_unavailable: 'Tuya network discovery is unavailable on the home server. Install Luma’s Tuya support and restart the bridge.',
  discovery_failed: 'Tuya network discovery could not finish. Check the home server’s home-network connection and try again.',
  invalid_config: 'Tuya discovery requires an active private home-network interface.',
};
const integerIp = value => value.split('.').reduce((result, part) => (result * 256 + Number(part)) >>> 0, 0);
export function discoveryInterfaces(interfaces) {
  return (Array.isArray(interfaces) ? interfaces : []).slice(0, 8).flatMap(row => {
    if (!row || !isPrivateIp(row.address) || typeof row.netmask !== 'string' || !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(row.netmask) || row.netmask.split('.').some(value => +value > 255)) return [];
    const mask = integerIp(row.netmask), inverse = (~mask) >>> 0;
    if ((inverse & (inverse + 1)) !== 0 || mask < 0xff000000 || mask > 0xfffffffc) return [];
    const network = (integerIp(row.address) & mask) >>> 0;
    const broadcast = (network | inverse) >>> 0;
    if (integerIp(row.address) === network || integerIp(row.address) === broadcast) return [];
    return [{ address: row.address, netmask: row.netmask, broadcast: [24, 16, 8, 0].map(shift => (broadcast >>> shift) & 255).join('.') }];
  });
}
export function sanitizeTuyaDiscovery(rows, { interfaces = lanInterfaces(), now = Date.now } = {}) {
  const networks = discoveryInterfaces(interfaces);
  const observedAt = new Date(typeof now === 'function' ? now() : now).toISOString();
  const found = new Map();
  const entries = Array.isArray(rows) ? rows.map((row, index) => [index, row]) : rows && typeof rows === 'object' ? Object.entries(rows) : [];
  for (const [mapId, row] of entries.slice(0, 200)) {
    if (!row || typeof row !== 'object' || !isPrivateIp(row.ip) || !networks.some(info => ((integerIp(row.ip) & integerIp(info.netmask)) >>> 0) === ((integerIp(info.address) & integerIp(info.netmask)) >>> 0) && row.ip !== info.broadcast && integerIp(row.ip) !== ((integerIp(info.address) & integerIp(info.netmask)) >>> 0))) continue;
    const rowId = typeof row.id === 'string' && row.id.startsWith('tuya.') ? row.id.slice(5) : row.id;
    const ids = [row.gwId, row.deviceId, rowId].filter(Boolean);
    if (!ids.length && typeof mapId === 'string') ids.push(mapId);
    if (!ids.length || ids.some(value => typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(value)) || new Set(ids).size !== 1) continue;
    const deviceId = ids[0], protocol = String(row.protocol ?? row.version ?? '');
    if (!['3.1', '3.2', '3.3', '3.4', '3.5'].includes(protocol)) continue;
    const candidateMac = typeof row.mac === 'string' ? row.mac.replace(/[:-]/g, '').toLowerCase() : '';
    const mac = /^[a-f0-9]{12}$/.test(candidateMac) && !['000000000000', 'ffffffffffff'].includes(candidateMac) ? candidateMac : '';
    const rawProduct = row.productId ?? row.productKey;
    const productId = typeof rawProduct === 'string' && rawProduct.trim() ? rawProduct.trim().slice(0, 64) : null;
    found.set(deviceId, { id: `tuya.${deviceId}`, deviceId, ip: row.ip, mac, productId, protocol,
      observedAt, name: 'Tuya device', ecosystem: 'Tuya', port: 6668, status: 'needs_key',
      brand: null, model: null, currentState: null, source: 'lan', reachable: true, lastSeen: observedAt });
  }
  return [...found.values()];
}
export function runTuyaDiscovery(input) {
  return new Promise((resolve, reject) => {
    const child = spawn(join(project, '.luma', 'tuya-env', 'bin', 'python'), [join(project, 'server', 'tuya-discovery-worker.py')], { stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '', ended = false;
    const finish = (error, value) => { if (ended) return; ended = true; clearTimeout(timer); if (error) { child.kill(); reject(error); } else resolve(value); };
    const timer = setTimeout(() => finish(new Error(messages.discovery_failed)), 8000);
    child.on('error', () => finish(new Error(messages.runtime_unavailable)));
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 256 * 1024) finish(new Error(messages.discovery_failed)); });
    child.on('close', () => {
      if (ended) return;
      try {
        const response = JSON.parse(output);
        if (!response.ok || !Array.isArray(response.devices)) finish(new Error(messages[response.code] || messages.discovery_failed));
        else finish(null, response.devices);
      } catch { finish(new Error(messages.discovery_failed)); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
export async function discoverTuya({ interfaces = lanInterfaces(), duration = 4000, worker = discoverTuyaLan, now = Date.now } = {}) {
  const selected = discoveryInterfaces(interfaces);
  if (!selected.length) return [];
  const rows = await worker({ interfaces: selected, duration });
  return sanitizeTuyaDiscovery(rows, { interfaces: selected, now });
}
