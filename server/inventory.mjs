import { isPrivateIp } from './wiz.mjs';
export function normalizeMac(value) { return typeof value === 'string' ? value.replace(/[:-]/g, '').toLowerCase() : ''; }
const text = (value, limit = 120) => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
export function parseInventory(document) {
  if (!document || typeof document !== 'object' || !Array.isArray(document.bulbs) || (document.additional_candidates !== undefined && !Array.isArray(document.additional_candidates))) throw new Error('Expected a bulbs array and an optional additional_candidates array.');
  const entries = [...document.bulbs, ...(document.additional_candidates || [])];
  if (entries.length > 200) throw new Error('Import up to 200 devices at a time.');
  const wiz = new Map(); const pending = new Map(); let skipped = 0;
  for (const item of entries) {
    if (!item || !['WiZ', 'Tuya'].includes(item.ecosystem)) { skipped++; continue; }
    if (!isPrivateIp(item.ip)) throw new Error('Inventory devices must use private IPv4 home-network addresses.');
    const mac = normalizeMac(item.mac);
    if (!/^[a-f0-9]{12}$/.test(mac)) throw new Error('Each device needs a valid MAC address.');
    const observedAt = timestamp(item.observed_at || document.observed_at);
    if (item.ecosystem === 'WiZ') {
      if (item.local_api?.port !== undefined && item.local_api.port !== 38899) throw new Error('WiZ inventory entries must use UDP port 38899.');
      const model = {};
      for (const field of ['pwmRange', 'cctRange']) {
        const values = item.model_config?.[field];
        if (Array.isArray(values) && values.length <= 8 && values.every(value => Number.isFinite(value) && value >= 0 && value <= 10000)) model[field] = values;
      }
      const pilot = { mac };
      if (typeof item.light_on === 'boolean') pilot.state = item.light_on;
      if (Number.isFinite(item.brightness_setting_percent) && item.brightness_setting_percent >= 1 && item.brightness_setting_percent <= 100) pilot.dimming = item.brightness_setting_percent;
      if (Array.isArray(item.rgb_setting) && item.rgb_setting.length === 3 && item.rgb_setting.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) [pilot.r, pilot.g, pilot.b] = item.rgb_setting;
      const id = `wiz.${mac}`;
      wiz.set(id, { id, ip: item.ip, mac, name: text(item.name, 45) || undefined, system: { moduleName: text(item.module_name), fwVersion: text(item.firmware_version) }, model, pilot, available: false, inventory: { observedAt, matterObserved: item.matter_service_observed === true, vendorRoomId: item.room_id ?? null, vendorHomeId: item.home_id ?? null } });
    } else {
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(item.device_id || '')) throw new Error('Tuya inventory entries need a valid device ID.');
      const protocol = String(item.local_protocol_version || '');
      if (!['3.1', '3.2', '3.3', '3.4', '3.5'].includes(protocol)) throw new Error('Unsupported Tuya protocol version.');
      const id = `tuya.${item.device_id}`;
      // Product IDs identify a model; they are never device access keys.
      pending.set(id, { id, ecosystem: 'Tuya', name: text(item.name, 45) || 'Tuya device', ip: item.ip, mac, deviceId: item.device_id, productId: text(item.product_id, 64), protocol, port: 6668, brand: text(item.retail_brand, 45), model: text(item.model, 80), observedAt, status: 'needs_key', currentState: null });
    }
  }
  return { wiz: [...wiz.values()], pending: [...pending.values()], skipped };
}
