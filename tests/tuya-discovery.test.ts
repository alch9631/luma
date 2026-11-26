import { describe, expect, it, vi } from 'vitest';
import { discoverTuya, discoveryInterfaces, sanitizeTuyaDiscovery } from '../server/tuya-discovery.mjs';

const interfaces = [{ name: 'en0', address: '192.168.1.10', netmask: '255.255.255.0', broadcast: '192.168.1.255' }];
const row = { gwId: 'testdevice12345', ip: '192.168.1.30', version: '3.4', productKey: 'product123', key: 'private-local-key', dps: { '20': true } };
const now = () => Date.parse('2026-10-30T12:00:00.000Z');
describe('read-only Tuya LAN discovery', () => {
  it('returns only sanitized LAN announcements, with no state or device key', () => {
    const devices = sanitizeTuyaDiscovery({ [row.gwId]: row }, { interfaces, now });
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: `tuya.${row.gwId}`, deviceId: row.gwId, ip: row.ip, mac: '', productId: 'product123', protocol: '3.4', currentState: null, reachable: true, lastSeen: '2026-10-30T12:00:00.000Z' });
    expect(JSON.stringify(devices)).not.toContain('private-local-key'); expect(JSON.stringify(devices)).not.toContain('dps');
  });
  it('ignores public and off-subnet addresses, network/broadcast addresses, malformed IDs, and unsupported protocols', () => {
    const invalid = [{ ...row, ip: '8.8.8.8' }, { ...row, ip: '192.168.2.30' }, { ...row, ip: '192.168.1.255' }, { ...row, ip: '192.168.1.0' }, { ...row, gwId: 'bad.id' }, { ...row, id: 'different12345' }, { ...row, version: '9.9' }];
    expect(sanitizeTuyaDiscovery(invalid, { interfaces, now })).toEqual([]);
  });
  it('deduplicates stable device IDs and accepts normalized worker output', () => {
    const devices = sanitizeTuyaDiscovery([row, { ...row, ip: '192.168.1.31', mac: 'AA:BB:CC:DD:EE:FF' }], { interfaces, now });
    expect(devices).toHaveLength(1); expect(devices[0].ip).toBe('192.168.1.31'); expect(devices[0].mac).toBe('aabbccddeeff');
    expect(sanitizeTuyaDiscovery(devices, { interfaces, now })).toEqual(devices);
  });
  it('scopes the worker to active private interfaces and skips discovery without one', async () => {
    const worker = vi.fn(async () => [row]);
    expect(await discoverTuya({ interfaces, worker, now })).toHaveLength(1);
    expect(worker).toHaveBeenCalledWith({ interfaces: [{ address: '192.168.1.10', netmask: '255.255.255.0', broadcast: '192.168.1.255' }], duration: 4000 });
    worker.mockClear(); expect(await discoverTuya({ interfaces: [], worker })).toEqual([]); expect(worker).not.toHaveBeenCalled();
  });
  it('rejects malformed subnet masks and unsafe interfaces', () => {
    expect(discoveryInterfaces([{ address: '192.168.1.10', netmask: '255.0.255.0' }, { address: '100.64.1.2', netmask: '255.255.255.0' }, { address: '10.0.0.1', netmask: '0.0.0.0' }])).toEqual([]);
  });
});
