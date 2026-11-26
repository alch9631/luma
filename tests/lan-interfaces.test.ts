import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  networkInterfaces: () => Object.fromEntries([
    ['wlan0', '192.168.178.44'], ['wlan1', '10.204.0.1'],
    ['tailscale0', '100.64.0.10'], ['docker0', '172.17.0.1'],
  ].map(([name, address]) => [name, [{ family: 'IPv4', address, netmask: '255.255.255.0', internal: false }]])),
}));
import { lanInterfaces, lanListenAddress, onLanSubnet } from '../server/wiz.mjs';

afterEach(() => vi.unstubAllEnvs());
describe('home-network interface selection', () => {
  it('restricts discovery to the selected home LAN and excludes the bulb recovery hotspot', () => {
    vi.stubEnv('LUMA_LAN_INTERFACES', 'wlan0');
    expect(lanInterfaces()).toEqual([{ name: 'wlan0', address: '192.168.178.44', netmask: '255.255.255.0', broadcast: '192.168.178.255' }]);
    expect(onLanSubnet('192.168.178.54')).toBe(true);
    expect(onLanSubnet('10.204.0.134')).toBe(false);
  });
  it('does not fall back to another network if the configured interface is absent', () => {
    vi.stubEnv('LUMA_LAN_INTERFACES', 'eth0');
    expect(lanInterfaces()).toEqual([]);
  });
  it('retains automatic private-LAN selection when no interface restriction is configured', () => {
    vi.stubEnv('LUMA_LAN_INTERFACES', '');
    expect(lanInterfaces().map(row => row.name)).toEqual(['wlan0', 'wlan1']);
  });
  it('binds the additional listener only to the selected home interface', () => {
    vi.stubEnv('LUMA_LAN_INTERFACES', 'wlan0');
    expect(lanListenAddress('wlan0')).toBe('192.168.178.44');
    for (const name of ['wlan1', 'tailscale0', 'docker0', 'eth0', '0.0.0.0']) expect(() => lanListenAddress(name)).toThrow();
    expect(lanListenAddress(undefined)).toBeUndefined();
  });
  it('refuses an ambiguous interface instead of widening the listener', () => {
    expect(() => lanListenAddress('wlan0', [{ name: 'wlan0', address: '192.168.178.44' }, { name: 'wlan0', address: '10.204.0.1' }])).toThrow();
  });
});
