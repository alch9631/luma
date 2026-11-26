import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

export function isPrivateIp(ip) {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
export function lanInterfaces() {
  const selected = process.env.LUMA_LAN_INTERFACES?.split(',').map(name => name.trim()).filter(Boolean);
  return Object.entries(networkInterfaces()).flatMap(([name, rows]) =>
    (selected?.length && !selected.includes(name)) || /^(utun|tun|tap|bridge|docker|veth)/i.test(name) ? [] : (rows || []).filter(row => row.family === 'IPv4' && !row.internal && isPrivateIp(row.address)).map(row => ({
      name, address: row.address, netmask: row.netmask,
      broadcast: row.address.split('.').map((part, index) => (+part | (255 ^ +row.netmask.split('.')[index]))).join('.'),
    })));
}
export function lanListenAddress(name, interfaces = lanInterfaces()) {
  if (!name) return undefined;
  const matches = interfaces.filter(info => info.name === name && isPrivateIp(info.address));
  if (matches.length !== 1) throw new Error('LUMA_LAN_LISTEN_INTERFACE must select one active home-network IPv4 address.');
  return matches[0].address;
}
export function onLanSubnet(ip, interfaces = lanInterfaces()) {
  if (!isPrivateIp(ip)) return false;
  const number = value => value.split('.').reduce((result, part) => (result * 256 + Number(part)) >>> 0, 0);
  return interfaces.some(info => isPrivateIp(info.address) && isIP(info.netmask) === 4 && (number(ip) & number(info.netmask)) === (number(info.address) & number(info.netmask)));
}
export async function queryWiz(ip, method, params = {}, { port = 38899, timeout = 1800 } = {}) {
  if (!isPrivateIp(ip) && !(ip === '127.0.0.1' && process.env.NODE_ENV === 'test')) throw new Error('WiZ devices must be on the private home network.');
  if (!['getPilot', 'getSystemConfig', 'getModelConfig', 'setPilot'].includes(method)) throw new Error('Unsupported WiZ operation.');
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const finish = (error, result) => {
      if (settled) return; settled = true; clearTimeout(timer);
      socket.close(); error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('The WiZ light did not respond. Check its power and Wi-Fi.')), timeout);
    socket.on('error', error => finish(error));
    socket.on('message', (raw, source) => {
      if (source.address !== ip || source.port !== port) return;
      try {
        const data = JSON.parse(raw.toString());
        if (data.method !== method) return;
        if (data.error) finish(new Error(data.error.message || 'The light rejected this setting.'));
        else if (data.result && typeof data.result === 'object') finish(null, data.result);
      } catch { /* Ignore unrelated or malformed datagrams. */ }
    });
    socket.bind(0, () => socket.send(JSON.stringify({ method, params }), port, ip, error => { if (error) finish(error); }));
  });
}
export async function discoverWiz({ duration = 3500, interfaces = lanInterfaces(), createSocket = () => dgram.createSocket('udp4') } = {}) {
  const found = new Map();
  const results = await Promise.all(interfaces.map(info => new Promise(resolve => {
    const socket = createSocket();
    let interval, ended = false;
    const finish = success => {
      if (ended) return;
      ended = true; clearTimeout(timer); clearInterval(interval);
      try { socket.close(); } catch {} resolve(success);
    };
    const timer = setTimeout(() => finish(true), duration);
    socket.on('error', () => finish(false));
    socket.on('message', (raw, source) => {
      if (source.port !== 38899 || !onLanSubnet(source.address, [info])) return;
      try {
        const reply = JSON.parse(raw.toString());
        const result = reply.result;
        if (!['getPilot', 'getSystemConfig'].includes(reply.method) || !/^[a-f0-9]{12}$/i.test(result?.mac || '')) return;
        const id = `wiz.${result.mac.toLowerCase()}`;
        found.set(id, { ...found.get(id), id, ip: source.address, mac: result.mac.toLowerCase(), ...(reply.method === 'getSystemConfig' ? { system: result } : { pilot: result }) });
      } catch { /* Ignore unrelated replies. */ }
    });
    socket.bind(0, info.address, () => {
      if (ended) return;
      try {
        socket.setBroadcast(true);
        const send = () => {
          for (const method of ['getPilot', 'getSystemConfig']) {
            if (ended) return;
            try { socket.send(JSON.stringify({ method, params: {} }), 38899, info.broadcast, error => { if (error) finish(false); }); }
            catch { finish(false); }
          }
        };
        send(); if (!ended) interval = setInterval(send, 1000);
      } catch { finish(false); }
    });
  })));
  if (results.length && results.every(result => !result)) throw new Error('WiZ discovery needs local-network access. Check the home server’s Wi-Fi and permissions.');
  return [...found.values()];
}
export function toLight(device) {
  const pilot = device.pilot || {};
  const model = device.model || {};
  const range = (Array.isArray(model.cctRange) ? model.cctRange : []).filter(value => typeof value === 'number' && value >= 1000 && value <= 10000);
  const color = ['r', 'g', 'b'].every(key => typeof pilot[key] === 'number');
  return {
    id: device.id, name: device.name || 'WiZ light', room: 'Home', brand: 'WiZ',
    on: pilot.state === true, available: device.available !== false,
    brightness: typeof pilot.dimming === 'number' ? Math.max(1, Math.min(100, pilot.dimming)) : 100,
    color: color ? `#${['r', 'g', 'b'].map(key => Math.max(0, Math.min(255, Math.round(pilot[key]))).toString(16).padStart(2, '0')).join('')}` : '#ffc47c',
    temperature: pilot.temp > 0 ? pilot.temp : Math.min(...(range.length ? range : [2700])),
    supportsBrightness: typeof pilot.dimming === 'number' || Array.isArray(model.pwmRange),
    supportsColor: color || /RGB/.test(device.system?.moduleName || ''),
    supportsTemperature: range.length > 1 || pilot.temp > 0,
    minKelvin: range.length ? Math.min(...range) : 2200,
    maxKelvin: range.length ? Math.max(...range) : 6500,
    mode: pilot.temp > 0 ? 'temperature' : color ? 'color' : 'temperature',
    deviceInfo: { ip: device.ip, mac: device.mac, module: device.system?.moduleName || null, firmware: device.system?.fwVersion || null, protocol: 'WiZ UDP', importedAt: device.inventory?.observedAt || null, matterObserved: device.inventory?.matterObserved ?? null },
  };
}
export function toPilot(change, light) {
  if (!change || typeof change !== 'object' || Array.isArray(change)) throw new Error('Invalid light settings.');
  const allowed = new Set(['on', 'brightness', 'color', 'temperature', 'mode']);
  if (Object.keys(change).some(key => !allowed.has(key)) || !Object.keys(change).length) throw new Error('Unsupported light settings.');
  if (change.on !== undefined && typeof change.on !== 'boolean') throw new Error('Invalid power setting.');
  if (change.mode !== undefined && !['color', 'temperature'].includes(change.mode)) throw new Error('Invalid color mode.');
  if (change.on === false) return { state: false };
  const params = { state: change.on ?? light.on };
  if (change.brightness !== undefined) {
    if (!Number.isFinite(change.brightness) || change.brightness < 1 || change.brightness > 100) throw new Error('Brightness must be between 1 and 100.');
    if (light.supportsBrightness) params.dimming = Math.round(change.brightness);
  }
  if (change.mode === 'color' && light.supportsColor) {
    if (!/^#[a-f0-9]{6}$/i.test(change.color || '')) throw new Error('Choose a valid color.');
    [params.r, params.g, params.b] = [1, 3, 5].map(start => parseInt(change.color.slice(start, start + 2), 16));
  } else if (change.temperature !== undefined && light.supportsTemperature) {
    if (!Number.isFinite(change.temperature)) throw new Error('Choose a valid temperature.');
    params.temp = Math.round(Math.max(light.minKelvin, Math.min(light.maxKelvin, change.temperature)));
  }
  return params;
}
