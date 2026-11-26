import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseInventory } from '../server/inventory.mjs';
import { DeviceStore } from '../server/device-store.mjs';

const source = {
  observed_at: '2026-10-30T10:11:16Z',
  bulbs: [{ ecosystem: 'WiZ', ip: '192.168.1.20', mac: '11:22:33:44:55:66', online: true, light_on: false, brightness_setting_percent: 20, rgb_setting: [255, 69, 0], module_name: 'ESP24_SHRGBC_01', firmware_version: '1.38.0', matter_service_observed: true, model_config: { pwmRange: [1, 100], cctRange: [2200, 2700, 6500, 6500] }, local_api: { transport: 'UDP', port: 38899 } }],
  additional_candidates: [{ ecosystem: 'Tuya', ip: '192.168.1.30', mac: 'aa:bb:cc:dd:ee:ff', device_id: 'testdevice12345', product_id: 'key123456789abcd', local_protocol_version: '3.4', online: true, retail_brand: null, model: null, light_on: null }],
};
const dirs: string[] = [];
async function directory() { const path = await mkdtemp(join(tmpdir(), 'luma-import-')); dirs.push(path); return path; }
afterEach(async () => { await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe('supplied bulb inventories', () => {
  it('imports capability data but does not treat historical readings as live', () => {
    const data = parseInventory(source);
    expect(data.wiz[0]).toMatchObject({ id: 'wiz.112233445566', available: false, model: { cctRange: [2200, 2700, 6500, 6500] }, inventory: { matterObserved: true } });
    expect(data.pending[0]).toMatchObject({ status: 'needs_key', currentState: null, brand: null, model: null, protocol: '3.4' });
    expect(data.pending[0].on).toBeUndefined();
  });
  it('never confuses a product ID with an authorization key or copies secrets', () => {
    const document = structuredClone(source);
    document.additional_candidates[0].local_key = 'do-not-copy-this';
    const data = parseInventory(document);
    expect(data.pending[0].productId).toBe('key123456789abcd');
    expect(data.pending[0].status).toBe('needs_key');
    expect(JSON.stringify(data)).not.toContain('do-not-copy-this');
  });
  it('rejects invalid device endpoints and identifiers before importing', () => {
    for (const change of [{ ip: '8.8.8.8' }, { mac: 'bad' }, { local_api: { port: 80 } }]) {
      const document = structuredClone(source); Object.assign(document.bulbs[0], change);
      expect(() => parseInventory(document)).toThrow();
    }
    const document = structuredClone(source); document.additional_candidates[0].local_protocol_version = '9.9';
    expect(() => parseInventory(document)).toThrow();
  });
  it('updates the existing WiZ entry, preserves its name, and persists pending devices', async () => {
    const file = join(await directory(), 'devices.json');
    const query = vi.fn(async () => ({ mac: '112233445566', state: false, dimming: 35, temp: 3000 }));
    const store = new DeviceStore(file, { query });
    store.devices.set('wiz.112233445566', { id: 'wiz.112233445566', mac: '112233445566', ip: '192.168.1.19', name: 'Favorite lamp' });
    await store.importInventory(source); await store.importInventory(source);
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ name: 'Favorite lamp', available: false, deviceInfo: { ip: '192.168.1.20', firmware: '1.38.0' } });
    expect(store.listPending()).toHaveLength(1);
    expect(query).not.toHaveBeenCalled();
    await store.refresh();
    expect(store.list()[0]).toMatchObject({ available: true, on: false, brightness: 35, temperature: 3000 });
    expect(query.mock.calls.every(call => call[1] !== 'setPilot')).toBe(true);
    const restored = new DeviceStore(file, { query }); await restored.load();
    expect(restored.listPending()[0]).toMatchObject({ currentState: null, deviceId: 'testdevice12345' });
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveLength(1);
  });
  it('does not enable control for pending Tuya devices', async () => {
    const query = vi.fn();
    const store = new DeviceStore(join(await directory(), 'devices.json'), { query });
    await store.importInventory(source);
    await expect(store.update('tuya.testdevice12345', { on: true })).rejects.toThrow('Unknown light');
    expect(query).not.toHaveBeenCalled();
  });
  it('checks WiZ identity before sending any command to an imported address', async () => {
    const query = vi.fn(async () => ({ mac: 'aabbccddeeff', state: true }));
    const store = new DeviceStore(join(await directory(), 'devices.json'), { query });
    await store.importInventory(source);
    await expect(store.update('wiz.112233445566', { on: true })).rejects.toThrow('another device');
    expect(query.mock.calls.map(call => call[1])).toEqual(['getPilot']);
    await store.refresh(); expect(store.list()[0].available).toBe(false);
  });
});
