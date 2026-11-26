import { describe, expect, it, vi } from 'vitest';
import { TuyaQr } from '../server/tuya-qr.mjs';
import { createBridge } from '../server/bridge.mjs';
import { Readable } from 'node:stream';

const candidate = { id: 'tuya.testdevice12345', deviceId: 'testdevice12345', ip: '192.168.1.30', mac: 'aabbccddeeff', productId: 'product123456789', protocol: '3.4' };
const input = { userCode: 'AbCd1234', name: 'My Fitop bulb' };
const auth = { endpoint: 'https://apigw.iotbing.com', tokenInfo: { access_token: 'private-access', refresh_token: 'private-refresh' } };
const key = 'demo$Key12345678';
const light = { id: candidate.id, name: input.name, available: true };
function flow() {
  let now = 100000;
  const tuya = { authorize: vi.fn(async () => light) };
  const query = vi.fn(async request => {
    if (request.action === 'start') return { ok: true, token: 'private-qr-token', image: 'data:image/png;base64,cXJpbWFnZQ==' };
    if (request.action === 'poll') return { ok: true, status: 'approved', auth };
    if (request.action === 'device') return { ok: true, localKey: key, name: 'From cloud' };
    throw new Error('Unexpected action');
  });
  const qr = new TuyaQr(tuya, { query, now: () => now });
  return { qr, tuya, query, advance: (ms = 2500) => { now += ms; } };
}
describe('QR authorization uses approval to obtain a local connection', () => {
  it('returns a QR image, then privately retrieves and verifies only the candidate key', async () => {
    const { qr, query, tuya } = flow();
    const session = await qr.start(candidate, input, 'owner');
    expect(session).toMatchObject({ status: 'pending', image: expect.stringContaining('data:image/png') });
    expect(JSON.stringify(session)).not.toContain(input.userCode); expect(JSON.stringify(session)).not.toContain('private-qr-token');
    const result = await qr.check(session.sessionId, candidate, 'owner');
    expect(result).toEqual({ status: 'connected', light });
    expect(query.mock.calls.map(call => call[0].action)).toEqual(['start', 'poll', 'device']);
    expect(query.mock.calls[2][0].deviceId).toBe(candidate.deviceId);
    expect(tuya.authorize).toHaveBeenCalledWith(candidate, expect.objectContaining({ localKey: key, name: input.name }));
    for (const secret of [key, input.userCode, 'private-access', 'private-refresh', 'private-qr-token']) {
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(qr.sessions.get(session.sessionId))).not.toContain(secret);
    }
  });
  it('waits without saving a key until the user approves', async () => {
    const { qr, query, tuya } = flow(); const session = await qr.start(candidate, input, 'owner');
    query.mockResolvedValueOnce({ ok: true, status: 'pending' });
    expect(await qr.check(session.sessionId, candidate, 'owner')).toEqual({ status: 'pending' });
    expect(tuya.authorize).not.toHaveBeenCalled(); expect(query).toHaveBeenCalledTimes(2);
  });
  it('binds sessions to the owner and bulb, supports cancellation, and expires codes', async () => {
    const { qr, advance } = flow(); const session = await qr.start(candidate, input, 'owner');
    await expect(qr.check(session.sessionId, candidate, 'guest')).rejects.toThrow('expired or was cancelled');
    await expect(qr.check(session.sessionId, { ...candidate, id: 'tuya.other' }, 'owner')).rejects.toThrow();
    qr.cancel(session.sessionId, candidate, 'owner');
    await expect(qr.check(session.sessionId, candidate, 'owner')).rejects.toThrow();
    const second = await qr.start(candidate, input, 'owner'); advance(300001);
    await expect(qr.check(second.sessionId, candidate, 'owner')).rejects.toThrow('expired');
  });
  it('discards a server-expired code and never attempts local authorization', async () => {
    const { qr, query, tuya } = flow(); const session = await qr.start(candidate, input, 'owner');
    query.mockResolvedValueOnce({ ok: true, status: 'expired' });
    expect(await qr.check(session.sessionId, candidate, 'owner')).toEqual({ status: 'expired' });
    expect(qr.sessions.size).toBe(0); expect(tuya.authorize).not.toHaveBeenCalled();
  });
  it('can retry a read-only local verification without making the user scan again', async () => {
    const { qr, query, tuya, advance } = flow(); const session = await qr.start(candidate, input, 'owner');
    tuya.authorize.mockRejectedValueOnce(new Error('Close Fitop and retry'));
    await expect(qr.check(session.sessionId, candidate, 'owner')).rejects.toThrow('Close Fitop');
    advance(); expect((await qr.check(session.sessionId, candidate, 'owner')).status).toBe('connected');
    expect(query).toHaveBeenCalledTimes(3); expect(tuya.authorize).toHaveBeenCalledTimes(2);
  });
  it('coalesces checks and validates user codes before making a request', async () => {
    const { qr, query, tuya } = flow();
    await expect(qr.start(candidate, { userCode: 'bad&code' }, 'owner')).rejects.toThrow('User Code');
    expect(query).not.toHaveBeenCalled();
    const session = await qr.start(candidate, input, 'owner');
    await Promise.all([qr.check(session.sessionId, candidate, 'owner'), qr.check(session.sessionId, candidate, 'owner')]);
    expect(tuya.authorize).toHaveBeenCalledTimes(1);
  });
});

function invoke(server, suffix = '', { owner = true, paired = true, method = 'POST' } = {}) {
  return new Promise<{ status: number; body: any }>(resolve => {
    const origin = 'https://test.tail-example.ts.net:8443';
    const request = Readable.from([Buffer.from(JSON.stringify(input))]);
    Object.assign(request, { method, url: `/api/local/devices/${candidate.id}/qr${suffix}`, socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'test.tail-example.ts.net:8443', origin, 'content-type': 'application/json', 'x-forwarded-host': 'test.tail-example.ts.net:8443', 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.1.20', 'tailscale-user-login': owner ? 'owner@example.test' : 'guest@example.test', paired } });
    let status = 200;
    server.emit('request', request, { setHeader() {}, writeHead(code) { status = code; }, end(value) { resolve({ status, body: JSON.parse(value) }); } });
  });
}
describe('QR endpoints enforce owner access and return updated inventory', () => {
  it('does not expose codes or keys and blocks guests at every QR endpoint', async () => {
    const { qr } = flow(); let connected = false;
    const tuya = { has: () => connected, list: () => connected ? [light] : [] };
    qr.tuya = { authorize: async () => { connected = true; return light; } };
    const server = createBridge({ store: { list: () => [], listPending: () => [candidate] }, tuya, qr, pairing: { paired: request => request.headers.paired }, interfaces: [], tailscaleOrigin: 'https://test.tail-example.ts.net:8443', tailscaleOwnerLogin: 'owner@example.test' });
    expect((await invoke(server, '', { owner: false })).status).toBe(403);
    expect((await invoke(server, '', { paired: false })).status).toBe(401);
    const start = await invoke(server); expect(start.status).toBe(200);
    const suffix = `/${start.body.sessionId}`;
    expect((await invoke(server, suffix, { owner: false })).status).toBe(403);
    expect((await invoke(server, suffix, { owner: false, method: 'DELETE' })).status).toBe(403);
    const result = await invoke(server, suffix);
    expect(result.body).toMatchObject({ status: 'connected', lights: [light], pendingDevices: [] });
    expect(JSON.stringify(result.body)).not.toContain(key); expect(JSON.stringify(result.body)).not.toContain('private-access');
  });
});
