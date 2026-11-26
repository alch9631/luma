import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { HomeDiscovery } from '../server/discovery.mjs';
import { DeviceStore } from '../server/device-store.mjs';
import { TuyaStore } from '../server/tuya-store.mjs';
import { createBridge } from '../server/bridge.mjs';
import { onLanSubnet } from '../server/wiz.mjs';

const directories: string[] = [];
async function directory() { const value = await mkdtemp(join(tmpdir(), 'luma-scan-')); directories.push(value); return value; }
afterEach(async () => { vi.useRealTimers(); await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const candidate = { id: 'tuya.testdevice12345', deviceId: 'testdevice12345', ip: '192.168.1.30', mac: '', productId: 'product123456789', protocol: '3.4', name: 'Tuya device', ecosystem: 'Tuya', port: 6668, status: 'needs_key', source: 'lan', reachable: true, lastSeen: '2026-10-30T12:00:00Z', observedAt: '2026-10-30T12:00:00Z', currentState: null, brand: null, model: null };
const wiz = { id: 'wiz.112233445566', mac: '112233445566', ip: '192.168.1.20', name: 'My WiZ', pilot: { mac: '112233445566', state: false, dimming: 50 } };
const interfaces = [{ address: '192.168.1.10', netmask: '255.255.255.0' }];
function coordinator() {
  const store = { scan: vi.fn(async () => []), list: () => [{ available: true }], mergeDiscoveredTuya: vi.fn(async () => {}) };
  const tuya = { reconnectDiscovered: vi.fn(async () => {}) };
  const findTuya = vi.fn(async () => [candidate]);
  const discovery = new HomeDiscovery({ store, tuya, findTuya, interfaces: () => interfaces, now: () => Date.parse(candidate.lastSeen) });
  return { store, tuya, findTuya, discovery };
}
describe('automatic home-network discovery', () => {
  it('starts immediately and scans every minute without another user approval', async () => {
    vi.useFakeTimers(); const { discovery, store, findTuya } = coordinator();
    discovery.start(); await discovery.running;
    expect(store.scan).toHaveBeenCalledTimes(1); expect(findTuya).toHaveBeenCalledWith({ interfaces });
    await vi.advanceTimersByTimeAsync(60000);
    expect(store.scan).toHaveBeenCalledTimes(2);
    discovery.stop(); await vi.advanceTimersByTimeAsync(60000); expect(store.scan).toHaveBeenCalledTimes(2);
  });
  it('coalesces manual and automatic scans and returns a completed summary', async () => {
    const { discovery, store, tuya } = coordinator();
    const [first, second] = await Promise.all([discovery.scan(), discovery.scan()]);
    expect(store.scan).toHaveBeenCalledTimes(1); expect(tuya.reconnectDiscovered).toHaveBeenCalledWith([candidate]);
    expect(first).toEqual(second); expect(first).toMatchObject({ scanning: false, found: { wiz: 1, tuya: 1 }, warnings: [] });
  });
  it('preserves WiZ success when Tuya discovery or persistence fails', async () => {
    const { discovery, store, findTuya } = coordinator();
    findTuya.mockRejectedValueOnce(new Error('UDP unavailable'));
    expect(await discovery.scan()).toMatchObject({ found: { wiz: 1, tuya: 0 }, warnings: [expect.stringContaining('Tuya discovery')] });
    store.mergeDiscoveredTuya.mockRejectedValueOnce(new Error('Disk unavailable'));
    expect(await discovery.scan()).toMatchObject({ lastScanAt: expect.any(String), found: { wiz: 1, tuya: 1 }, warnings: [expect.stringContaining('could not be saved')] });
  });
  it('limits discovered addresses to connected private LAN subnets', () => {
    expect(onLanSubnet('192.168.1.20', interfaces)).toBe(true);
    for (const ip of ['192.168.2.20', '10.0.0.1', '8.8.8.8', '127.0.0.1']) expect(onLanSubnet(ip, interfaces)).toBe(false);
  });
  it('waits for home Wi-Fi and resumes discovery automatically when it returns', async () => {
    vi.useFakeTimers();
    let connected = false;
    const { store, tuya, findTuya } = coordinator();
    const discovery = new HomeDiscovery({ store, tuya, findTuya, interfaces: () => connected ? interfaces : [] });
    discovery.start(); await discovery.running;
    expect(discovery.status()).toMatchObject({ scanning: false, networkConnected: false, warnings: [expect.stringContaining('home Wi-Fi')] });
    expect(store.scan).not.toHaveBeenCalled(); expect(findTuya).not.toHaveBeenCalled();
    connected = true;
    await vi.advanceTimersByTimeAsync(60000);
    expect(discovery.status()).toMatchObject({ networkConnected: true, warnings: [], found: { wiz: 1, tuya: 1 } });
    expect(store.scan).toHaveBeenCalledWith({ interfaces });
    discovery.stop();
  });
});
describe('discovery updates known identities without fabricating access', () => {
  it('merges changed Tuya addresses once, preserves real metadata, and persists unknown state', async () => {
    const store = new DeviceStore(join(await directory(), 'wiz.json'));
    store.pendingDevices.set(candidate.id, { ...candidate, name: 'Fitop bulb', mac: 'aabbccddeeff', brand: 'Fitop' });
    await store.mergeDiscoveredTuya([candidate]);
    await store.mergeDiscoveredTuya([{ ...candidate, ip: '192.168.1.31' }]);
    expect(store.listPending()).toHaveLength(1);
    expect(store.listPending()[0]).toMatchObject({ ip: '192.168.1.31', name: 'Fitop bulb', mac: 'aabbccddeeff', brand: 'Fitop', reachable: true, currentState: null });
    expect(store.list()).toHaveLength(0);
    await store.mergeDiscoveredTuya([]); expect(store.listPending()[0].reachable).toBe(false);
    const restored = new DeviceStore(store.file); await restored.load();
    expect(restored.listPending()[0]).toMatchObject({ reachable: false, currentState: null, lastSeen: candidate.lastSeen });
  });
  it('does not mark a WiZ reply as controllable without a matching current pilot', async () => {
    const query = vi.fn(async (_ip, method) => method === 'getPilot' ? { mac: 'ffffffffffff' } : {});
    const store = new DeviceStore(join(await directory(), 'wiz.json'), { query, discover: async () => [{ ...wiz, pilot: undefined }] });
    expect((await store.scan())[0].available).toBe(false);
    expect(query.mock.calls.every(call => call[1] !== 'setPilot')).toBe(true);
  });
  it('checks missing known WiZ lights instead of counting stale availability', async () => {
    const query = vi.fn(async () => { throw new Error('Offline'); });
    const store = new DeviceStore(join(await directory(), 'wiz.json'), { query, discover: async () => [] });
    store.devices.set(wiz.id, { ...wiz, available: true });
    expect((await store.scan())[0].available).toBe(false);
    expect(query).toHaveBeenCalledWith(wiz.ip, 'getPilot');
  });
  it('does not let a concurrent old-address refresh undo a newly discovered WiZ address', async () => {
    let finish;
    const waiting = new Promise(resolve => { finish = resolve; });
    const query = vi.fn(async (ip, method) => { if (ip === wiz.ip && method === 'getPilot') await waiting; return method === 'getPilot' ? wiz.pilot : {}; });
    const store = new DeviceStore(join(await directory(), 'wiz.json'), { query, discover: async () => [{ ...wiz, ip: '192.168.1.21' }] });
    store.devices.set(wiz.id, { ...wiz, available: true });
    const refreshing = store.refresh(); const scanning = store.scan(); finish();
    await Promise.all([refreshing, scanning]); expect(store.list()[0].deviceInfo.ip).toBe('192.168.1.21');
  });
  it('restores a power-cycled WiZ bulb at its original or a changed address and can control it again', async () => {
    let online = false, ip = wiz.ip, pilot = { ...wiz.pilot };
    const query = vi.fn(async (address, method, params) => {
      if (!online || address !== ip) throw new Error('Offline');
      if (method === 'setPilot') { pilot = { ...pilot, ...params }; return { success: true }; }
      return method === 'getPilot' ? pilot : {};
    });
    const path = join(await directory(), 'wiz.json');
    const store = new DeviceStore(path, { query, discover: async () => online ? [{ ...wiz, ip, pilot }] : [] });
    store.devices.set(wiz.id, { ...wiz, available: true });
    await store.refresh(); expect(store.list()[0].available).toBe(false);
    online = true;
    await store.refresh(); expect(store.list()[0].available).toBe(true);
    expect(query.mock.calls.every(call => call[1] !== 'setPilot')).toBe(true);
    expect((await store.update(wiz.id, { on: true })).on).toBe(true);

    online = false; await store.refresh(); expect(store.list()[0].available).toBe(false);
    online = true; ip = '192.168.1.21'; query.mockClear();
    await store.refresh(); expect(store.list()[0].available).toBe(false);
    await store.scan();
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ id: wiz.id, name: wiz.name, available: true, deviceInfo: { ip } });
    expect(query.mock.calls.every(call => call[1] !== 'setPilot')).toBe(true);
    expect(JSON.parse(await readFile(path, 'utf8'))[0].ip).toBe(ip);
    expect((await store.update(wiz.id, { on: false })).on).toBe(false);
    expect(query).toHaveBeenCalledWith(ip, 'setPilot', { state: false });
  });
  it('reuses saved Tuya keys for an address/protocol change only after a read-only check', async () => {
    const dir = await directory(), key = 'demo$Key12345678';
    const dps = { '20': false, '21': 'white', '22': 500, '23': 500 };
    const query = vi.fn(async () => dps); const store = new TuyaStore(dir, { query });
    await store.authorize(candidate, { localKey: key, name: 'Fitop bulb' });
    query.mockClear();
    await store.reconnectDiscovered([{ ...candidate, ip: '192.168.1.31', protocol: '3.5' }]);
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ ip: '192.168.1.31', protocol: '3.5', key }), 'read');
    expect(store.list()[0].deviceInfo.ip).toBe('192.168.1.31');
    expect(await readFile(join(dir, 'tuya-connections.json'), 'utf8')).not.toContain(key);
    query.mockRejectedValueOnce(new Error('Wrong host'));
    await store.reconnectDiscovered([{ ...candidate, ip: '192.168.1.32' }]);
    expect(store.list()[0].deviceInfo.ip).toBe('192.168.1.31');
    expect(store.connections.get(candidate.id).key).toBe(key);
  });
  it('returns cached panel state while a slow device refresh continues', async () => {
    let finish;
    const waiting = new Promise(resolve => { finish = resolve; });
    const server = createBridge({ store: { list: () => [wiz], listPending: () => [], refresh: () => waiting }, pairing: { paired: () => true }, interfaces: [] });
    const response = await new Promise(resolve => {
      const request = Readable.from([]);
      Object.assign(request, { method: 'GET', url: '/api/local/lights', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:5174' } });
      server.emit('request', request, { setHeader() {}, writeHead() {}, end(value) { resolve(JSON.parse(value)); } });
    });
    expect(response.lights).toEqual([wiz]); finish([]);
  });
  it('advertises only the private HTTPS endpoint when LAN listening is disabled', async () => {
    const origin = 'https://test.tail-example.ts.net:8452';
    const server = createBridge({ store: { list: () => [wiz] }, pairing: { paired: () => true }, interfaces, tailscaleOrigin: origin, lanAccess: false });
    const response = await new Promise(resolve => {
      const request = Readable.from([]);
      Object.assign(request, { method: 'GET', url: '/api/local/status', socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:5174' } });
      server.emit('request', request, { setHeader() {}, writeHead() {}, end(value) { resolve(JSON.parse(value)); } });
    });
    expect(response.phoneUrls).toEqual([origin]);
  });
});
