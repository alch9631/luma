import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPrivateIp, toLight, toPilot } from '../server/wiz.mjs';
import { Pairing, allowedRequest } from '../server/security.mjs';
import { DeviceStore } from '../server/device-store.mjs';

const fixture = { id: 'wiz.112233445566', ip: '192.168.1.20', mac: '112233445566', system: { moduleName: 'ESP24_SHRGBC_01' }, model: { pwmRange: [1, 100], cctRange: [2200, 2700, 6500, 6500] }, pilot: { mac: '112233445566', state: false, dimming: 20, r: 255, g: 69, b: 0 }, available: true };
const dirs: string[] = [];
async function directory() { const path = await mkdtemp(join(tmpdir(), 'luma-test-')); dirs.push(path); return path; }
afterEach(async () => { await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
function request({ remote = '192.168.1.2', host = '192.168.1.10:5174', origin, cookie, site }: { remote?: string; host?: string; origin?: string; cookie?: string; site?: string } = {}) { return { socket: { remoteAddress: remote }, headers: { host, origin, cookie, 'sec-fetch-site': site } }; }

describe('WiZ local protocol', () => {
  it('uses only private IPv4 device addresses', () => {
    expect(isPrivateIp('192.168.178.54')).toBe(true); expect(isPrivateIp('10.0.0.1')).toBe(true); expect(isPrivateIp('172.16.0.1')).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.1.2', '127.0.0.1', 'example.com', '192.168.1.999']) expect(isPrivateIp(ip)).toBe(false);
  });
  it('maps the actual RGB+CCT device capabilities without changing its power', () => {
    const light = toLight(fixture);
    expect(light).toMatchObject({ on: false, brightness: 20, color: '#ff4500', mode: 'color', supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500 });
    expect(toPilot({ brightness: 35 }, light)).toEqual({ state: false, dimming: 35 });
    expect(toPilot({ on: true, mode: 'color', color: '#ff4500' }, light)).toEqual({ state: true, r: 255, g: 69, b: 0 });
    expect(toPilot({ on: true, temperature: 10000 }, light)).toEqual({ state: true, temp: 6500 });
    expect(toPilot({ on: false, brightness: 80 }, light)).toEqual({ state: false });
  });
  it('rejects arbitrary commands and malformed settings', () => {
    const light = toLight(fixture);
    for (const invalid of [{ reset: true }, { brightness: 0 }, { on: 'true' }, { mode: 'rainbow' }, { mode: 'color', color: 'bad' }, {}]) expect(() => toPilot(invalid, light)).toThrow();
  });
  it('discovers with read-only queries and persists device identity', async () => {
    const path = join(await directory(), 'devices.json');
    const query = vi.fn(async (_ip, method) => method === 'getModelConfig' ? fixture.model : fixture.pilot);
    const store = new DeviceStore(path, { query, discover: async () => [fixture] });
    const lights = await store.scan(); expect(lights).toHaveLength(1);
    expect(query.mock.calls.every(call => call[1] !== 'setPilot')).toBe(true);
    expect(JSON.parse(await readFile(path, 'utf8'))[0].id).toBe(fixture.id);
    const loaded = new DeviceStore(path, { query }); await loaded.load(); expect(loaded.list()[0].available).toBe(false);
    await loaded.refresh(); expect(loaded.list()[0].available).toBe(true);
  });
  it('targets only known bulbs and returns the device-reported state after a change', async () => {
    let pilot = fixture.pilot;
    const query = vi.fn(async (_ip, method, params) => {
      if (method === 'setPilot') { pilot = { ...pilot, ...params }; return { success: true }; }
      return pilot;
    });
    const store = new DeviceStore(join(await directory(), 'devices.json'), { query }); store.devices.set(fixture.id, structuredClone(fixture));
    await expect(store.update('wiz.unknown', { on: true })).rejects.toThrow('Unknown light');
    expect(query).not.toHaveBeenCalled();
    const changed = await store.update(fixture.id, { on: true, brightness: 45 });
    expect(changed.on).toBe(true); expect(changed.brightness).toBe(45);
    expect(query.mock.calls.map(call => call[1])).toEqual(['getPilot', 'setPilot', 'getPilot']);
    query.mockRejectedValueOnce(new Error('timeout')); await store.refresh(); expect(store.list()[0].available).toBe(false);
  });
  it('requires the WiZ readback to match the command even when the bulb acknowledged it', async () => {
    const query = vi.fn(async (_ip, method) => method === 'setPilot' ? { success: true } : fixture.pilot);
    const store = new DeviceStore(join(await directory(), 'devices.json'), { query });
    store.devices.set(fixture.id, structuredClone(fixture));
    await expect(store.update(fixture.id, { on: true, brightness: 45 })).rejects.toThrow('did not confirm');
    expect(store.list()[0]).toMatchObject({ on: false, brightness: 20, available: true });
    expect(query.mock.calls.map(call => call[1])).toEqual(['getPilot', 'setPilot', 'getPilot']);
  });
});

describe('local panel access and phone pairing', () => {
  const hosts = new Set(['localhost', '192.168.1.10']);
  it('blocks cross-origin requests, public clients, and DNS rebinding', () => {
    expect(allowedRequest(request(), hosts)).toBe(true);
    expect(allowedRequest(request({ remote: '::ffff:127.0.0.1', host: 'localhost:5174', origin: 'http://localhost:5174' }), hosts)).toBe(true);
    expect(allowedRequest(request({ origin: 'https://attacker.example' }), hosts)).toBe(false);
    expect(allowedRequest(request({ host: 'attacker.example:5174' }), hosts)).toBe(false);
    expect(allowedRequest(request({ remote: '8.8.8.8' }), hosts)).toBe(false);
    expect(allowedRequest(request({ site: 'cross-site' }), hosts)).toBe(false);
  });
  it('requires pairing on LAN clients and stores only hashed session tokens', async () => {
    const file = join(await directory(), 'sessions.json'); const pairing = new Pairing(file);
    expect(pairing.paired(request({ remote: '127.0.0.1' }))).toBe(true);
    expect(pairing.paired(request())).toBe(false);
    const { code } = pairing.createCode(); const cookie = await pairing.pair(code, '192.168.1.2');
    expect(cookie).toContain('HttpOnly; SameSite=Strict');
    expect(pairing.paired(request({ cookie: cookie.split(';')[0] }))).toBe(true);
    expect(await readFile(file, 'utf8')).not.toContain(cookie.split('=')[1].split(';')[0]);
    await expect(pairing.pair(code, '192.168.1.2')).rejects.toThrow('incorrect or expired');
    const restored = new Pairing(file); await restored.load(); expect(restored.paired(request({ cookie: cookie.split(';')[0] }))).toBe(true);
  });
  it('expires codes and throttles incorrect attempts', async () => {
    let now = Date.now(); const pairing = new Pairing(join(await directory(), 'sessions.json'), () => now);
    const { code } = pairing.createCode(); now += 300001;
    await expect(pairing.pair(code, '192.168.1.2')).rejects.toThrow('expired');
    pairing.createCode();
    for (let i = 0; i < 5; i++) await expect(pairing.pair('wrong', '192.168.1.2')).rejects.toThrow('incorrect');
    await expect(pairing.pair('wrong', '192.168.1.2')).rejects.toThrow('Too many');
  });
});

describe('Tailscale Serve boundary', () => {
  const hosts = new Set(['localhost', '127.0.0.1', '192.168.1.10']);
  const origin = 'https://test.tail-example.ts.net:8443';
  function proxyRequest({ remote = '127.0.0.1', host = 'test.tail-example.ts.net:8443', browserOrigin = origin, extra = {} } = {}) {
    return { socket: { remoteAddress: remote }, headers: { host, origin: browserOrigin, 'x-forwarded-host': 'test.tail-example.ts.net:8443', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.1.20', ...extra } };
  }
  it('accepts only the configured HTTPS proxy over loopback', () => {
    expect(allowedRequest(proxyRequest(), hosts, origin)).toBe(true);
    expect(allowedRequest(proxyRequest({ host: '127.0.0.1:5174' }), hosts, origin)).toBe(true);
    expect(allowedRequest(proxyRequest({ remote: '192.168.1.2' }), hosts, origin)).toBe(false);
    expect(allowedRequest(proxyRequest({ browserOrigin: 'https://test.tail-example.ts.net' }), hosts, origin)).toBe(false);
    expect(allowedRequest(proxyRequest({ extra: { 'x-forwarded-host': 'attacker.example' } }), hosts, origin)).toBe(false);
    expect(allowedRequest(proxyRequest({ extra: { 'x-forwarded-proto': 'http' } }), hosts, origin)).toBe(false);
    expect(allowedRequest(proxyRequest({ extra: { 'tailscale-funnel-request': '?1' } }), hosts, origin)).toBe(false);
    expect(allowedRequest(proxyRequest(), hosts)).toBe(false);
  });
  it('does not mistake forwarded browsers for the local Mac', async () => {
    const { requestContext } = await import('../server/security.mjs');
    const context = requestContext(proxyRequest(), hosts, origin);
    expect(context).toMatchObject({ localMac: false, proxied: true, secure: true, clientAddress: '100.64.1.20' });
    const pairing = new Pairing(join(await directory(), 'sessions.json'));
    expect(pairing.paired(proxyRequest(), context)).toBe(false);
    expect(allowedRequest(request({ remote: '127.0.0.1', host: 'localhost:5174', origin: 'http://localhost:5174' }), hosts, origin)).toBe(true);
  });
  it('sets Secure on Tailscale pairing cookies and checks subsequent sessions', async () => {
    const pairing = new Pairing(join(await directory(), 'sessions.json'));
    const { code } = pairing.createCode(); const cookie = await pairing.pair(code, '100.64.1.20', { secure: true });
    expect(cookie).toContain('; Secure');
    const req = proxyRequest({ extra: { cookie: cookie.split(';')[0] } });
    expect(pairing.paired(req, { localMac: false })).toBe(true);
  });
  it('validates configured Tailscale origins', async () => {
    const { validateTailscaleOrigin } = await import('../server/security.mjs');
    expect(validateTailscaleOrigin(origin)).toBe(origin);
    expect(validateTailscaleOrigin(undefined)).toBe(null);
    for (const value of ['http://test.tail-example.ts.net', 'https://attacker.example', `${origin}/path`, `${origin}/?x=1`, 'https://token@test.tail-example.ts.net']) expect(() => validateTailscaleOrigin(value)).toThrow();
  });
});

describe('approved Tailscale account sign-in', () => {
  const hosts = new Set(['localhost', '127.0.0.1']);
  const origin = 'https://test.tail-example.ts.net:8443';
  function served(login = 'owner@example.test', remote = '127.0.0.1', extra = {}) {
    return { socket: { remoteAddress: remote }, headers: { host: 'test.tail-example.ts.net:8443', origin, 'x-forwarded-host': 'test.tail-example.ts.net:8443', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.1.20', 'tailscale-user-login': login, ...extra } };
  }
  it('recognizes only the explicitly configured account behind trusted Serve', async () => {
    const { requestContext } = await import('../server/security.mjs');
    const context = requestContext(served(), hosts, origin, 'owner@example.test');
    expect(context).toMatchObject({ localMac: false, ownerAuthenticated: true });
    const pairing = new Pairing(join(await directory(), 'sessions.json'));
    expect(pairing.paired(served(), context)).toBe(true);
    expect(requestContext(served('other@example.test'), hosts, origin, 'owner@example.test').ownerAuthenticated).toBe(false);
    expect(requestContext(served(), hosts, origin).ownerAuthenticated).toBe(false);
    expect(requestContext(served(''), hosts, origin, 'owner@example.test').ownerAuthenticated).toBe(false);
  });
  it('rejects spoofed identity headers from LAN clients and public Funnel traffic', async () => {
    const { requestContext } = await import('../server/security.mjs');
    expect(requestContext(served('owner@example.test', '192.168.1.2'), hosts, origin, 'owner@example.test')).toBeNull();
    expect(requestContext(served('owner@example.test', '127.0.0.1', { 'tailscale-funnel-request': '?1' }), hosts, origin, 'owner@example.test')).toBeNull();
  });
});
