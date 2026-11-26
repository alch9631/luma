// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectLocalBridge, localRequest } from '../src/lib/local-bridge';
import { getNativeBridgeOrigin, setNativeBridgeOrigin, validateBridgeOrigin } from '../src/lib/native-bridge';

const bridgeRequest = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => ({ request: bridgeRequest }) }));
const origin = 'http://192.168.1.20:5174';
const response = (data: unknown, status = 200) => ({ data, status, contentType: 'application/json' });
let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  bridgeRequest.mockReset(); vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('native bridge address boundary', () => {
  it.each(['http://192.168.1.20:5174', 'http://10.0.0.20:5174', 'https://172.16.0.5:5174', 'http://172.31.255.254:5174', 'https://home.tail123.ts.net:8452'])('accepts a supported home address: %s', address => {
    expect(validateBridgeOrigin(` ${address}/ `)).toBe(address);
  });
  it.each(['http://localhost:5174', 'http://127.0.0.1:5174', 'http://8.8.8.8:5174', 'https://example.com', 'http://home.tail123.ts.net', 'https://home.ts.net.evil.com', 'http://172.32.0.2', 'http://192.169.1.2', 'ftp://192.168.1.20', 'http://user:pass@192.168.1.20', `${origin}/api`, `${origin}/?token=secret`, `${origin}/#secret`, '192.168.1.20:5174'])('rejects unsupported addresses or embedded credentials: %s', address => {
    expect(() => validateBridgeOrigin(address)).toThrow();
  });
  it('ignores corrupt or unsupported saved settings', () => {
    localStorage.setItem('luma.native-bridge-origin', JSON.stringify({ origin })); expect(getNativeBridgeOrigin()).toBe('');
    localStorage.setItem('luma.native-bridge-origin', JSON.stringify('https://example.com')); expect(getNativeBridgeOrigin()).toBe('');
  });
});

describe('native bridge transport', () => {
  it('opens setup before any address is saved, without querying capacitor://localhost', async () => {
    expect(await detectLocalBridge()).toBeNull();
    expect(bridgeRequest).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('uses native JSON requests and leaves authentication cookies to the OS', async () => {
    setNativeBridgeOrigin(origin);
    bridgeRequest.mockResolvedValue(response({ paired: true }));
    await localRequest('pair', 'POST', { code: '12345678' });
    expect(bridgeRequest).toHaveBeenCalledWith({ origin, path: 'pair', method: 'POST', data: { code: '12345678' }, timeout: 12000 });
    expect([...stored.keys()]).toEqual(['luma.native-bridge-origin', 'luma.native-connection-mode']);
    expect(stored.get('luma.native-connection-mode')).toBe(JSON.stringify('bridge'));
    expect(localStorage.getItem('luma.native-bridge-origin')).toBe(JSON.stringify(origin));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('preserves method, command payload, and longer discovery timeouts', async () => {
    setNativeBridgeOrigin(origin); bridgeRequest.mockResolvedValue(response({ light: {} }));
    await localRequest('lights/wiz.aabbccddeeff', 'PATCH', { on: true });
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'PATCH', data: { on: true } }));
    await localRequest('discover', 'POST', {});
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ timeout: 20000 }));
  });
  it('checks bridge identity and never falls back to demo when a saved server is offline', async () => {
    setNativeBridgeOrigin(origin); bridgeRequest.mockResolvedValueOnce(response({ provider: 'other' }));
    await expect(detectLocalBridge()).rejects.toThrow('not a Luma home bridge');
    bridgeRequest.mockRejectedValueOnce(new Error('raw network internals'));
    await expect(detectLocalBridge()).rejects.toThrow('Could not reach your home server');
  });
  it('reports pairing failures and rejects HTML, redirects, and malformed responses', async () => {
    setNativeBridgeOrigin(origin);
    bridgeRequest.mockResolvedValueOnce(response({ error: 'Code is incorrect or expired.' }, 401));
    await expect(localRequest('pair', 'POST', { code: '12345678' })).rejects.toThrow('Code is incorrect or expired.');
    bridgeRequest.mockResolvedValueOnce({ ...response('<html>Sign in</html>'), contentType: 'text/html' });
    await expect(localRequest('status')).rejects.toThrow('not responding as a Luma');
    bridgeRequest.mockResolvedValueOnce(response({}, 302));
    await expect(localRequest('status')).rejects.toThrow('could not complete');
    bridgeRequest.mockResolvedValueOnce(response(null));
    await expect(localRequest('status')).rejects.toThrow('not responding as a Luma');
  });
  it.each(['../status', 'devices/%2e%2e/status', 'devices/%2f..%2fstatus', 'devices/%ZZ/status', 'status?token=secret', 'https://example.com'])('rejects API path escape attempts: %s', async path => {
    setNativeBridgeOrigin(origin);
    await expect(localRequest(path)).rejects.toThrow('Invalid bridge request');
    expect(bridgeRequest).not.toHaveBeenCalled();
  });
});
