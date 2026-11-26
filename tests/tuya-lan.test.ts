import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeTuyaAnnouncement, discoverTuyaLan, tuyaDiscoveryRequest } from '../server/tuya-lan.mjs';
import { discoverTuya } from '../server/tuya-discovery.mjs';

// Independently encoded with TinyTuya 1.20.0 pack_message; no real device secrets.
const plain = Buffer.from('000055aa000000010000001300000064000000007b2267774964223a22746573746465766963653132333435222c226970223a223139322e3136382e312e3330222c2276657273696f6e223a22332e34222c2270726f647563744b6579223a2270726f64756374313233227dfd979aed0000aa55', 'hex');
const ecb = Buffer.from('000055aa00000001000000130000006c000000005b16587967840ffb9c74c099d4e4314d834939f483bbd045858bd2efe86fafffda872028ff2bc74ac1edc21b3daa27963e436080e74cc3873a6627b489fc11cbb37ec1778192939b51169519bbe0aeb5777eb2623b858feb49188c99562c0c736b29f2970000aa55', 'hex');
const gcm = Buffer.from('000066990000000000010000002500000078303132333435363738396162042ce52c1986e7acd8e0c84872dfbc716b639162ebebd8183640b5a576e80f864918d8b52f6c2d2e16803b131780f0b6fa8815fa964c78a1c774a1ef63295ac17745d771f02049a294d91016ce8c2cfbb16ac9c1786dd74a73993c05c73f6ddddb82b36a42c522061af3341600009966', 'hex');
const row = { gwId: 'testdevice12345', ip: '192.168.1.30', version: '3.4', productKey: 'product123' };
const interfaces = [{ address: '192.168.1.10', netmask: '255.255.255.0', broadcast: '192.168.1.255' }];
const source = { address: row.ip, port: 6667 };

describe('native Tuya announcement compatibility', () => {
  it.each([['plaintext 55AA', plain], ['AES-ECB 55AA', ecb], ['AES-GCM 6699', gcm], ['unframed AES-ECB', ecb.subarray(20, -8)]])('reads independently encoded %s discovery', (_label, packet) => {
    expect(decodeTuyaAnnouncement(packet)).toEqual(row);
  });
  it('rejects broken checksums, tags, lengths, suffixes, and non-discovery commands', () => {
    for (const original of [plain, ecb, gcm]) {
      for (const offset of [8, 14, 35, original.length - 6, original.length - 1]) {
        const changed = Buffer.from(original); changed[offset] ^= 0x10;
        expect(decodeTuyaAnnouncement(changed)).toBeNull();
      }
      expect(decodeTuyaAnnouncement(original.subarray(0, -1))).toBeNull();
    }
    expect(decodeTuyaAnnouncement(Buffer.alloc(9000))).toBeNull();
    expect(decodeTuyaAnnouncement(Buffer.from('invalid data'))).toBeNull();
    expect(decodeTuyaAnnouncement(Buffer.from(JSON.stringify(['not a device', row])))).toBeNull();
  });
  it('announces the app without requesting device control or changing Wi-Fi', () => {
    const request = tuyaDiscoveryRequest(interfaces[0].address);
    expect(request.readUInt32BE(10)).toBe(0x25);
    expect(decodeTuyaAnnouncement(request)).toEqual({ from: 'app', ip: interfaces[0].address });
    expect(tuyaDiscoveryRequest(interfaces[0].address)).not.toEqual(request);
    expect(() => tuyaDiscoveryRequest('8.8.8.8')).toThrow('home-network');
  });
});

class Socket extends EventEmitter {
  bind = vi.fn((_port, _address, callback?) => { callback?.(); });
  setBroadcast = vi.fn();
  send = vi.fn((_packet, _port, _address, callback) => callback?.());
  close = vi.fn();
}
let sockets: Socket[];
const createSocket = () => { const socket = new Socket(); sockets.push(socket); return socket; };
beforeEach(() => { vi.useFakeTimers(); sockets = []; });
afterEach(() => { vi.useRealTimers(); });

describe('native home-network discovery without a Python runtime', () => {
  it('listens on standard ports, solicits only selected subnets, and deduplicates replies', async () => {
    const pending = discoverTuya({ interfaces, worker: input => discoverTuyaLan({ ...input, createSocket }) });
    expect(sockets.slice(0, 3).map(socket => socket.bind.mock.calls[0])).toEqual([[6666, '0.0.0.0'], [6667, '0.0.0.0'], [7000, '0.0.0.0']]);
    expect(sockets[3].bind).toHaveBeenCalledWith(0, interfaces[0].address, expect.any(Function));
    expect(sockets[3].send).toHaveBeenCalledWith(expect.any(Buffer), 7000, interfaces[0].broadcast, expect.any(Function));
    sockets[0].emit('message', plain, source); sockets[1].emit('message', ecb, source); sockets[2].emit('message', gcm, { ...source, port: 7000 });
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toMatchObject([{ deviceId: row.gwId, ip: row.ip, protocol: '3.4', status: 'needs_key', currentState: null }]);
    expect(sockets.every(socket => socket.close.mock.calls.length === 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([0, 1, 2])('accepts Fitop announcements from an ephemeral source port on listener %s', async index => {
    const pending = discoverTuya({ interfaces, worker: input => discoverTuyaLan({ ...input, createSocket }) });
    sockets[index].emit('message', ecb, { ...source, port: 59727 });
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toMatchObject([{ deviceId: row.gwId, ip: row.ip, protocol: '3.4', status: 'needs_key' }]);
  });
  it('ignores other networks, spoofed advertised addresses, and malformed datagrams', async () => {
    const pending = discoverTuyaLan({ interfaces, createSocket });
    sockets[0].emit('message', gcm, { ...source, address: '192.168.2.30' });
    sockets[0].emit('message', gcm, { ...source, address: '8.8.8.8' });
    sockets[0].emit('message', gcm, { ...source, address: '192.168.1.31' });
    sockets[0].emit('message', Buffer.from('invalid datagram'), { ...source, port: 59727 });
    await vi.advanceTimersByTimeAsync(4000); expect(await pending).toEqual([]);
  });
  it('strips state, credentials, and unknown metadata from announcements', async () => {
    const pending = discoverTuya({ interfaces, worker: input => discoverTuyaLan({ ...input, createSocket }) });
    sockets[0].emit('message', Buffer.from(JSON.stringify({ ...row, key: 'never-return-this', dps: { '20': true }, name: 'untrusted name', brand: 'untrusted brand' })), source);
    await vi.advanceTimersByTimeAsync(4000);
    const devices = await pending;
    expect(devices[0]).toMatchObject({ name: 'Tuya device', brand: null, currentState: null });
    expect(JSON.stringify(devices)).not.toContain('never-return-this');
    expect(devices[0]).not.toHaveProperty('dps');
  });
  it('reports port and permission failures and closes every socket without leaking timers', async () => {
    const pending = discoverTuyaLan({ interfaces, createSocket });
    const failed = expect(pending).rejects.toThrow('local-network permission');
    sockets[0].emit('error', new Error('EACCES'));
    await failed;
    expect(sockets.every(socket => socket.close.mock.calls.length === 1)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    sockets[1].emit('error', new Error('late error'));
  });
});
