import { isPrivateIp } from './wiz.mjs';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const hex = (number, width) => Math.round(number).toString(16).padStart(width, '0');
export function validateAuthorization(candidate, input) {
  if (!input || typeof input !== 'object' || !isPrivateIp(input.ip || candidate.ip)) throw new Error('Enter the bulb’s private home-network IPv4 address.');
  if (typeof input.localKey !== 'string' || !/^[\x20-\x7e]{16}$/.test(input.localKey)) throw new Error('Enter the 16-character Tuya local device key.');
  if (input.localKey === candidate.productId) throw new Error('That is the product ID. Enter the device’s local key instead.');
  const protocol = String(input.protocol || candidate.protocol);
  if (!['3.1', '3.2', '3.3', '3.4', '3.5'].includes(protocol)) throw new Error('Choose a supported Tuya protocol version.');
  const minKelvin = Number(input.minKelvin ?? 2700), maxKelvin = Number(input.maxKelvin ?? 6500);
  if (!Number.isInteger(minKelvin) || !Number.isInteger(maxKelvin) || minKelvin < 1000 || maxKelvin > 10000 || minKelvin >= maxKelvin) throw new Error('Enter a valid white-temperature range.');
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 45) : '';
  return { id: candidate.id, deviceId: candidate.deviceId, ip: input.ip || candidate.ip, mac: candidate.mac, protocol, name: name || 'Tuya bulb', key: input.localKey, minKelvin, maxKelvin };
}
export function bulbSchema(dps) {
  for (const [power, mode, brightness, temperature, color, max, min] of [['20', '21', '22', '23', '24', 1000, 10], ['1', '2', '3', '4', '5', 255, 25]]) {
    if (typeof dps?.[power] === 'boolean' && typeof dps[mode] === 'string' && Number.isFinite(dps[brightness])) return { power, mode, brightness, temperature, color, max, min };
  }
  throw new Error('The device responded, but it does not expose a supported Tuya bulb layout. No connection was saved.');
}
export function rgbToHsv(value) {
  const [r, g, b] = [1, 3, 5].map(start => parseInt(value.slice(start, start + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let h = 0;
  if (delta) { if (max === r) h = 60 * (((g - b) / delta) % 6); else if (max === g) h = 60 * ((b - r) / delta + 2); else h = 60 * ((r - g) / delta + 4); }
  return { h: (h + 360) % 360, s: max ? delta / max : 0, v: max };
}
export function hsvToRgb({ h, s, v }) {
  const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
  const channels = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${channels.map(value => hex(clamp((value + m) * 255, 0, 255), 2)).join('')}`;
}
function readColor(data, schema) {
  const value = data[schema.color];
  if (typeof value !== 'string' || !/^[a-f0-9]+$/i.test(value)) return null;
  if (schema.max === 1000 && value.length === 12) return { h: clamp(parseInt(value.slice(0, 4), 16), 0, 360), s: clamp(parseInt(value.slice(4, 8), 16) / 1000, 0, 1), v: clamp(parseInt(value.slice(8, 12), 16) / 1000, 0, 1) };
  if (schema.max === 255 && value.length === 14) return rgbToHsv(`#${value.slice(0, 6)}`);
  return null;
}
function colorValue(hsv, schema) {
  if (schema.max === 1000) return `${hex(hsv.h, 4)}${hex(hsv.s * 1000, 4)}${hex(hsv.v * 1000, 4)}`;
  return `${hsvToRgb(hsv).slice(1)}${hex(hsv.h, 4)}${hex(hsv.s * 255, 2)}${hex(hsv.v * 255, 2)}`;
}
export function tuyaLight(connection, dps, available = true) {
  const schema = bulbSchema(dps), hsv = readColor(dps, schema);
  const colorMode = ['colour', 'color'].includes(dps[schema.mode]);
  return { id: connection.id, name: connection.name, room: 'Home', brand: 'Tuya', on: dps[schema.power], available,
    brightness: clamp(Math.round(colorMode && hsv ? hsv.v * 100 : dps[schema.brightness] / schema.max * 100), 1, 100), color: hsv ? hsvToRgb({ ...hsv, v: 1 }) : '#ffc47c',
    temperature: Math.round(connection.minKelvin + clamp(Number(dps[schema.temperature] || 0) / schema.max, 0, 1) * (connection.maxKelvin - connection.minKelvin)),
    supportsBrightness: true, supportsColor: typeof dps[schema.color] === 'string', supportsTemperature: Number.isFinite(dps[schema.temperature]), minKelvin: connection.minKelvin, maxKelvin: connection.maxKelvin, mode: colorMode ? 'color' : 'temperature',
    deviceInfo: { ip: connection.ip, mac: connection.mac, module: 'Tuya bulb', firmware: null, protocol: `Tuya ${connection.protocol} TCP`, importedAt: null, matterObserved: null, authorized: true } };
}
export function tuyaCommand(connection, dps, change) {
  const schema = bulbSchema(dps), light = tuyaLight(connection, dps);
  if (!change || typeof change !== 'object' || !Object.keys(change).length || Object.keys(change).some(key => !['on', 'brightness', 'color', 'temperature', 'mode'].includes(key))) throw new Error('Unsupported light settings.');
  if (change.on !== undefined && typeof change.on !== 'boolean') throw new Error('Invalid power setting.');
  if (change.brightness !== undefined && (!Number.isFinite(change.brightness) || change.brightness < 1 || change.brightness > 100)) throw new Error('Brightness must be between 1 and 100.');
  if (change.mode !== undefined && !['color', 'temperature'].includes(change.mode)) throw new Error('Choose a valid color mode.');
  if (change.color !== undefined && !/^#[a-f0-9]{6}$/i.test(change.color)) throw new Error('Choose a valid color.');
  if (change.temperature !== undefined && !Number.isFinite(change.temperature)) throw new Error('Choose a valid temperature.');
  if (change.on === false) return { [schema.power]: false };
  const command = { [schema.power]: change.on ?? light.on };
  if (change.mode === 'color' && change.color && light.supportsColor) {
    const hsv = rgbToHsv(change.color); hsv.v = (change.brightness ?? light.brightness) / 100;
    command[schema.mode] = 'colour'; command[schema.color] = colorValue(hsv, schema);
  } else if ((change.mode === 'temperature' || change.temperature !== undefined) && light.supportsTemperature) {
    command[schema.mode] = 'white';
    command[schema.temperature] = Math.round(clamp(((change.temperature ?? light.temperature) - connection.minKelvin) / (connection.maxKelvin - connection.minKelvin), 0, 1) * schema.max);
    if (change.brightness !== undefined) command[schema.brightness] = Math.round(clamp(change.brightness / 100 * schema.max, schema.min, schema.max));
  } else if (change.brightness !== undefined) {
    const hsv = readColor(dps, schema);
    if (light.mode === 'color' && hsv) { hsv.v = change.brightness / 100; command[schema.color] = colorValue(hsv, schema); }
    else command[schema.brightness] = Math.round(clamp(change.brightness / 100 * schema.max, schema.min, schema.max));
  }
  return command;
}
