import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { validateAuthorization, bulbSchema, tuyaLight, tuyaCommand } from '../server/tuya-protocol.mjs';
import { TuyaStore } from '../server/tuya-store.mjs';
import { createBridge } from '../server/bridge.mjs';
const candidate = { id: 'tuya.testdevice12345', deviceId: 'testdevice12345', ip: '192.168.1.30', mac: 'aabbccddeeff', productId: 'key123456789abcd', protocol: '3.4' };
const input = { name: 'My Fitop bulb', ip: candidate.ip, localKey: 'demo$Key12345678', protocol: '3.4', minKelvin: 2700, maxKelvin: 6500 };
const dps = { '20': false, '21': 'white', '22': 500, '23': 500, '24': '000003e803e8' };
const dirs: string[] = [];
async function directory() { const dir = await mkdtemp(join(tmpdir(), 'luma-tuya-')); dirs.push(dir); return dir; }
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

describe('Tuya authorization and bulb commands', () => {
  it('validates local keys and rejects product IDs or unsafe endpoints', () => {
    expect(validateAuthorization(candidate, input).key).toBe(input.localKey);
    expect(() => validateAuthorization(candidate, { ...input, localKey: candidate.productId })).toThrow('product ID');
    for (const invalid of [{ localKey: 'short' }, { ip: '8.8.8.8' }, { minKelvin: 7000, maxKelvin: 3000 }, { protocol: '9.9' }]) expect(() => validateAuthorization(candidate, { ...input, ...invalid })).toThrow();
  });
  it('detects supported light layouts and rejects sockets and unknown data', () => {
    expect(bulbSchema(dps).power).toBe('20');
    expect(bulbSchema({ '1': true, '2': 'white', '3': 255 }).power).toBe('1');
    expect(() => bulbSchema({ '1': true })).toThrow('supported Tuya bulb');
    const light = tuyaLight(validateAuthorization(candidate, input), dps);
    expect(light).toMatchObject({ name: input.name, brand: 'Tuya', on: false, brightness: 50, temperature: 4600, supportsColor: true, supportsTemperature: true });
  });
  it('maps power, brightness, color, and temperature into the device layout', () => {
    const connection = validateAuthorization(candidate, input);
    expect(tuyaCommand(connection, dps, { on: false, brightness: 70 })).toEqual({ '20': false });
    expect(tuyaCommand(connection, dps, { on: true, mode: 'color', color: '#ff0000', brightness: 50 })).toEqual({ '20': true, '21': 'colour', '24': '000003e801f4' });
    expect(tuyaCommand(connection, dps, { on: true, mode: 'temperature', temperature: 2700, brightness: 100 })).toEqual({ '20': true, '21': 'white', '22': 1000, '23': 0 });
    expect(tuyaCommand(connection, { ...dps, '21': 'colour' }, { brightness: 20 })).toEqual({ '20': false, '24': '000003e800c8' });
    for (const change of [{ reset: true }, { brightness: 200 }, { on: 'yes' }, { color: 'invalid' }]) expect(() => tuyaCommand(connection, dps, change)).toThrow();
  });
  it('reports color tone separately from brightness, including very dim colors', () => {
    const connection = validateAuthorization(candidate, input);
    for (const brightness of [1, 8, 35, 100]) {
      const command = tuyaCommand(connection, dps, { on: true, mode: 'color', color: '#8000ff', brightness });
      const state = { ...dps, ...command };
      const light = tuyaLight(connection, state);
      expect(light).toMatchObject({ color: '#8000ff', brightness, mode: 'color' });
      const dimmed = { ...state, ...tuyaCommand(connection, state, { brightness: 12 }) };
      expect(tuyaLight(connection, dimmed)).toMatchObject({ color: '#8000ff', brightness: 12 });
    }
  });
  it('verifies by reading, encrypts credentials, and restores after restart', async () => {
    const dir = await directory(), query = vi.fn(async () => dps);
    const store = new TuyaStore(dir, { query });
    const light = await store.authorize(candidate, input);
    expect(light.available).toBe(true);
    expect(query.mock.calls.map(call => call[1])).toEqual(['read']);
    const vault = await readFile(join(dir, 'tuya-connections.json'), 'utf8');
    expect(vault).not.toContain(input.localKey); expect(JSON.stringify(store.list())).not.toContain(input.localKey);
    expect((await stat(join(dir, 'tuya-connections.json'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(dir, 'tuya-master.key'))).mode & 0o777).toBe(0o600);
    const restored = new TuyaStore(dir, { query }); await restored.load();
    expect(restored.has(candidate.id)).toBe(true); expect(restored.list()[0].available).toBe(false);
    await restored.refresh(); expect(restored.list()[0].available).toBe(true);
    expect(query.mock.calls.at(-1)?.[0].key).toBe(input.localKey);
  });
  it('does not save failed verification or replace a working credential', async () => {
    const query = vi.fn(async () => { throw new Error('Rejected by device'); });
    const store = new TuyaStore(await directory(), { query });
    await expect(store.authorize(candidate, input)).rejects.toThrow('Rejected'); expect(store.has(candidate.id)).toBe(false);
    query.mockResolvedValue(dps); await store.authorize(candidate, input);
    query.mockRejectedValueOnce(new Error('Rejected by device'));
    await expect(store.authorize(candidate, { ...input, localKey: 'otherKey12345678' })).rejects.toThrow();
    expect(store.connections.get(candidate.id).key).toBe(input.localKey);
  });
  it('only enables physical commands after authorization and serializes device access', async () => {
    let active = 0, maximum = 0;
    const query = vi.fn(async (_connection, action, command) => { active++; maximum = Math.max(maximum, active); await new Promise(resolve => setTimeout(resolve, 1)); active--; return action === 'write' ? { ...dps, ...command } : dps; });
    const store = new TuyaStore(await directory(), { query });
    await expect(store.update(candidate.id, { on: true })).rejects.toThrow('Authorize');
    await store.authorize(candidate, input);
    const [, changed] = await Promise.all([store.refresh(), store.update(candidate.id, { on: true, brightness: 80 })]);
    expect(changed).toMatchObject({ on: true, brightness: 80 }); expect(maximum).toBe(1);
  });
  it('uses recently verified state while still reading back every write', async () => {
    let now = 10000;
    const query = vi.fn(async (_row, action, command) => action === 'write' ? { ...dps, ...command } : dps);
    const store = new TuyaStore(await directory(), { query, now: () => now });
    await store.authorize(candidate, input); query.mockClear();
    await store.update(candidate.id, { on: true, brightness: 80 });
    expect(query.mock.calls.map(call => call[1])).toEqual(['write']);
    expect(store.list()[0]).toMatchObject({ on: true, brightness: 80, available: true });
    now += 5000; query.mockClear();
    await store.update(candidate.id, { on: true, brightness: 60 });
    expect(query.mock.calls.map(call => call[1])).toEqual(['read', 'write']);
  });
  it('combines waiting edits and keeps polls from extending the command queue', async () => {
    let finish!: () => void;
    const query = vi.fn(async (_row, action, command) => {
      if (action === 'write' && command['22'] === 200) await new Promise<void>(resolve => { finish = resolve; });
      return action === 'write' ? { ...dps, ...command } : dps;
    });
    const store = new TuyaStore(await directory(), { query });
    await store.authorize(candidate, input); query.mockClear();
    const first = store.update(candidate.id, { on: true, brightness: 20 });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const waiting = [store.update(candidate.id, { brightness: 30 }), store.update(candidate.id, { brightness: 40 }), store.update(candidate.id, { brightness: 70 })];
    await store.refresh();
    expect(query).toHaveBeenCalledTimes(1);
    finish(); await first;
    const results = await Promise.all(waiting);
    expect(query.mock.calls.map(call => call[2]?.['22'])).toEqual([200, 700]);
    expect(results.every(light => light.brightness === 70)).toBe(true);
    expect(store.list()[0].brightness).toBe(70);
    expect(store.pendingUpdates.size).toBe(0); expect(store.queues.size).toBe(0);
  });
  it('invalidates cached state on failure and never replays a failed write', async () => {
    const query = vi.fn(async (_row, action, command) => action === 'write' ? { ...dps, ...command } : dps);
    const store = new TuyaStore(await directory(), { query });
    await store.authorize(candidate, input); query.mockClear();
    query.mockRejectedValueOnce(new Error('Connection lost'));
    await expect(store.update(candidate.id, { on: true })).rejects.toThrow('Connection lost');
    expect(store.list()[0].available).toBe(false);
    expect(query.mock.calls.map(call => call[1])).toEqual(['write']);
    query.mockClear();
    await store.update(candidate.id, { on: true });
    expect(query.mock.calls.map(call => call[1])).toEqual(['read', 'write']);
    expect(store.list()[0].available).toBe(true);
  });
  it('rejects invalid waiting edits rather than hiding them in a later command', async () => {
    const query = vi.fn(async () => dps);
    const store = new TuyaStore(await directory(), { query });
    await store.authorize(candidate, input); query.mockClear();
    const valid = store.update(candidate.id, { brightness: 50 });
    await expect(store.update(candidate.id, { brightness: 200 })).rejects.toThrow('Brightness');
    await valid;
    expect(query).toHaveBeenCalledTimes(1);
  });
  it('keeps the connection and state warm without a browser, and stops when closed', async () => {
    vi.useFakeTimers();
    const query = Object.assign(vi.fn(async () => dps), { close: vi.fn() });
    const store = new TuyaStore(await directory(), { query });
    try {
      await store.authorize(candidate, input); query.mockClear();
      store.start(); store.start();
      await vi.advanceTimersByTimeAsync(4000);
      expect(query).toHaveBeenCalledTimes(1);
      expect(store.list()[0].available).toBe(true);
      await vi.advanceTimersByTimeAsync(4000); expect(query).toHaveBeenCalledTimes(2);
      store.close(); await vi.advanceTimersByTimeAsync(12000);
      expect(query).toHaveBeenCalledTimes(2); expect(query.close).toHaveBeenCalledOnce();
    } finally { store.close(); vi.useRealTimers(); }
  });
});

function invoke(server, { owner = true, id = candidate.id, paired = true, data = input, method = 'POST', action = 'authorize' } = {}) {
  return new Promise<{ status: number; body: any; headers: any }>(resolve => {
    const origin = 'https://test.tail-example.ts.net:8443';
    const request = Readable.from([Buffer.from(JSON.stringify(data))]);
    Object.assign(request, { method, url: `/api/local/devices/${id}/${action}`, socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'test.tail-example.ts.net:8443', origin, 'content-type': 'application/json', 'x-forwarded-host': 'test.tail-example.ts.net:8443', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.1.20', 'tailscale-user-login': owner ? 'owner@example.test' : 'guest@example.test', 'test-paired': paired } });
    let status = 200;
    let headers = {};
    const response = { setHeader() {}, writeHead(code, value) { status = code; headers = value; }, end(value) { resolve({ status, body: JSON.parse(value), headers }); } };
    server.emit('request', request, response);
  });
}
describe('Tuya authorization endpoint', () => {
  function bridge() {
    let authorized = false;
    const light = tuyaLight(validateAuthorization(candidate, input), dps);
    const tuya = { has: () => authorized, list: () => authorized ? [light] : [], deviceKey: vi.fn(id => authorized && id === candidate.id ? input.localKey : null), authorize: vi.fn(async () => { authorized = true; return light; }) };
    const server = createBridge({ store: { list: () => [], listPending: () => [candidate] }, tuya, pairing: { paired: request => request.headers['test-paired'] }, interfaces: [], tailscaleOrigin: 'https://test.tail-example.ts.net:8443', tailscaleOwnerLogin: 'owner@example.test' });
    return { server, tuya };
  }
  it('allows the owner to authorize and returns controls without a secret', async () => {
    const { server, tuya } = bridge(); const response = await invoke(server);
    expect(response.status).toBe(200); expect(tuya.authorize).toHaveBeenCalledWith(candidate, input);
    expect(response.body.lights).toHaveLength(1); expect(response.body.pendingDevices).toHaveLength(0);
    expect(JSON.stringify(response.body)).not.toContain(input.localKey);
  });
  it('rejects guest authorization and unknown inventory devices', async () => {
    const { server, tuya } = bridge();
    expect((await invoke(server, { owner: false })).status).toBe(403);
    expect((await invoke(server, { paired: false })).status).toBe(401);
    expect((await invoke(server, { id: 'tuya.unknown-device' })).status).toBe(404);
    expect(tuya.authorize).not.toHaveBeenCalled();
  });
  it('reveals a saved key only to the owner, without caching it or exporting it in inventory', async () => {
    const { server, tuya } = bridge();
    await invoke(server);
    const request = { method: 'GET', action: 'local-key' };
    const result = await invoke(server, request);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ localKey: input.localKey });
    expect(result.headers['Cache-Control']).toBe('no-store');
    expect((await invoke(server, { ...request, owner: false })).status).toBe(403);
    expect((await invoke(server, { ...request, paired: false })).status).toBe(401);
    expect((await invoke(server, { ...request, id: 'tuya.unknown-device' })).status).toBe(404);
    expect(JSON.stringify(tuya.list())).not.toContain(input.localKey);
    expect(tuya.authorize).toHaveBeenCalledTimes(1);
  });
});
