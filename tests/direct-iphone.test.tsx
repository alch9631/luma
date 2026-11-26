// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { DirectLightsAdapter } from '../src/lib/direct-lights';
import type { IOSDashboardAction } from '../src/lib/ios-navigation';

const native = vi.hoisted(() => ({ inventory: vi.fn(), update: vi.fn(), authorize: vi.fn(), deviceKey: vi.fn(), copyKey: vi.fn() }));
const bridgeRequest = vi.hoisted(() => vi.fn());
const widgets = vi.hoisted(() => ({ configure: vi.fn(), synchronize: vi.fn() }));
const widgetSupport = vi.hoisted(() => vi.fn(() => false));
const navigation = vi.hoisted(() => ({
  enabled: vi.fn(() => false), update: vi.fn(), updateDashboard: vi.fn(), addListener: vi.fn(), completeDashboardRequest: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'LumaLAN' || (name === 'LumaWidgets' && widgetSupport()) || (name === 'LumaNavigation' && navigation.enabled()) },
  registerPlugin: (name: string) => name === 'LumaLAN' ? native : name === 'LumaWidgets' ? widgets : name === 'LumaNavigation' ? navigation : { request: bridgeRequest },
}));
const light = { id: 'wiz.aabbccddeeff', name: 'WiZ light', room: 'Home', brand: 'WiZ', on: false, brightness: 35, color: '#ffb96a', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' };
const device = { id: 'tuya.testdevice12345', deviceId: 'testdevice12345', name: 'Tuya device', ecosystem: 'Tuya', ip: '192.168.1.30', mac: '', protocol: '3.4', port: 6668, productId: 'product123', status: 'needs_key', reachable: true };
const discovery = { networkConnected: true, scanning: false, automatic: true, intervalSeconds: 60, lastScanAt: null, found: { wiz: 1, tuya: 0 }, warnings: [] };
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
let stored: Map<string, string>;
const inventory = (lights = [light], pendingDevices: unknown[] = []) => ({ lights, pendingDevices, discovery });
beforeEach(() => {
  vi.useFakeTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  stored = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.stubGlobal('fetch', vi.fn());
  navigation.enabled.mockReset().mockReturnValue(false);
  navigation.addListener.mockReset().mockResolvedValue({ remove: async () => undefined });
  navigation.update.mockReset().mockResolvedValue(undefined);
  navigation.updateDashboard.mockReset().mockResolvedValue(undefined);
  navigation.completeDashboardRequest.mockReset().mockResolvedValue(undefined);
  native.inventory.mockReset().mockImplementation(async ({ savedOnly }) => savedOnly ? inventory([]) : inventory());
  native.update.mockReset().mockImplementation(async ({ change }) => ({ light: { ...light, ...change } }));
  native.authorize.mockReset().mockResolvedValue(inventory());
  native.deviceKey.mockReset().mockResolvedValue({ localKey: null });
  native.copyKey.mockReset().mockResolvedValue(undefined);
  bridgeRequest.mockReset();
  widgetSupport.mockReset().mockReturnValue(false);
  widgets.configure.mockReset().mockResolvedValue(undefined);
  widgets.synchronize.mockReset().mockResolvedValue(undefined);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function render() { await act(async () => root.render(<StrictMode><App /></StrictMode>)); }
async function click(selector: string) { await act(async () => (container.querySelector(selector) as HTMLElement).click()); }
async function type(selector: string, value: string) {
  const input = container.querySelector(selector) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(selector: string) {
  await act(async () => container.querySelector(selector)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
}

describe('standalone iPhone lamp control', () => {
  it('automatically discovers real lights on a new installation without HTTP', async () => {
    await render();
    expect(native.inventory).toHaveBeenCalledWith({ discover: true });
    expect(container.querySelector('.light-name')?.textContent).toBe('WiZ light');
    expect(container.querySelector('.connection-status')?.textContent).toBe('Home Wi-Fi');
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(native.update).not.toHaveBeenCalled();
    expect(bridgeRequest).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('preserves both authorized bridge lights when upgrading to a multicast-capable build', async () => {
    const origin = 'http://192.168.1.20:5174';
    const fitop = { ...light, id: 'tuya.testdevice12345', name: 'Fitop lamp', brand: 'Tuya' };
    stored.set('luma.native-bridge-origin', JSON.stringify(origin));
    bridgeRequest.mockImplementation(async options => ({
      status: 200, contentType: 'application/json',
      data: options.path === 'status' ? { provider: 'wiz-local', paired: true, localMac: false }
        : options.method === 'PATCH' ? { light: { ...fitop, ...options.data } }
          : { lights: [light, fitop], pendingDevices: [] },
    }));
    await render();
    expect(Array.from(container.querySelectorAll('.light-name'), node => node.textContent)).toEqual(['WiZ light', 'Fitop lamp']);
    expect(native.inventory).not.toHaveBeenCalled();
    expect(bridgeRequest.mock.calls.every(([options]) => options.method === 'GET')).toBe(true);
    await act(async () => { (container.querySelectorAll('.light-card .light-details')[1] as HTMLButtonElement).click(); });
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ origin, path: `lights/${fitop.id}`, method: 'PATCH', data: { on: true } }));
    expect(native.update).not.toHaveBeenCalled();
  });
  it('keeps a saved bridge selected during a temporary outage and reconnects both lights', async () => {
    stored.set('luma.native-bridge-origin', JSON.stringify('http://192.168.1.20:5174'));
    bridgeRequest.mockRejectedValue(new Error('Bridge offline'));
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(native.inventory).not.toHaveBeenCalled();
    bridgeRequest.mockImplementation(async options => ({
      status: 200, contentType: 'application/json',
      data: options.path === 'status' ? { provider: 'wiz-local', paired: true, localMac: false }
        : { lights: [light, { ...light, id: 'tuya.testdevice12345', name: 'Fitop lamp', brand: 'Tuya' }] },
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(native.inventory).not.toHaveBeenCalled();
  });
  it('separates tap, drag and hold on a lamp tile and applies colors immediately', async () => {
    await render();
    const tile = container.querySelector('.light-card .light-details') as HTMLButtonElement;
    const pointer = (type: string, x: number, y: number) => tile.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX: x, clientY: y }));
    await click('.light-card .light-details');
    expect(native.update).toHaveBeenCalledWith({ id: light.id, change: { on: true } });
    expect(tile.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.light-card [role="switch"]')).toBeNull();
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(tile).toBe(container.querySelector('.light-tile-track'));
    vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 44));
    await act(async () => { pointer('pointerdown', 20, 22); pointer('pointermove', 60, 22); });
    expect(tile.style.getPropertyValue('--level')).toBe('60%');
    expect(container.querySelector('.light-meta')?.textContent).toContain('60%');
    expect(native.update).toHaveBeenCalledTimes(1);
    await act(async () => {
      pointer('pointerup', 60, 22);
      tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(native.update).toHaveBeenLastCalledWith({ id: light.id, change: { on: true, brightness: 60 } });
    await act(async () => {
      pointer('pointerdown', 35, 75); pointer('pointermove', 36, 104);
      await vi.advanceTimersByTimeAsync(550);
      pointer('pointercancel', 36, 104);
    });
    expect(container.querySelector('dialog[open]')).toBeNull();
    await act(async () => {
      pointer('pointerdown', 50, 75);
      await vi.advanceTimersByTimeAsync(550);
      pointer('pointerup', 50, 75);
      tile.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(native.update).toHaveBeenCalledTimes(2);
    expect(container.querySelector('dialog[open] .rgb-controls')).not.toBeNull();
    await click('dialog [aria-label$="color blue"]');
    expect(native.update).toHaveBeenLastCalledWith({ id: light.id, change: { on: true, mode: 'color', color: '#0000ff' } });
    await type('dialog input[type=color]', '#ff0080');
    expect(native.update).toHaveBeenLastCalledWith({ id: light.id, change: { on: true, mode: 'color', color: '#ff0080' } });
    expect(container.querySelector('dialog .save-color')).toBeNull();
    expect(bridgeRequest).not.toHaveBeenCalled();
  });
  it('routes native scanning and device key requests without including keys in dashboard updates', async () => {
    const fitop = { ...light, id: device.id, brand: 'Tuya', deviceInfo: { ip: device.ip, protocol: 'Tuya 3.4 TCP' } };
    const localKey = '0123456789abcdef';
    const warning = 'Allow Local Network in iPhone Settings.';
    native.inventory.mockResolvedValue(inventory([fitop]));
    native.deviceKey.mockResolvedValue({ localKey });
    navigation.enabled.mockReturnValue(true);
    let send!: (event: IOSDashboardAction) => void;
    navigation.addListener.mockImplementation(async (event, listener) => {
      if (event === 'dashboardAction') send = listener;
      return { remove: async () => undefined };
    });
    await render();
    expect(native.deviceKey).not.toHaveBeenCalled();
    native.inventory.mockResolvedValue({ ...inventory([fitop], [device]), discovery: { ...discovery, warnings: [warning] } });
    await act(async () => send({ action: 'scan-direct', requestId: 'scan' }));
    expect(navigation.completeDashboardRequest).toHaveBeenLastCalledWith({ id: 'scan', response: JSON.stringify({ warnings: [warning] }) });
    const latestDashboard = () => navigation.updateDashboard.mock.lastCall![0].content;
    expect(JSON.parse(latestDashboard()).pending).toBe(1);

    await act(async () => send({ action: 'device-details', id: fitop.id, requestId: 'details' }));
    expect(JSON.parse(navigation.completeDashboardRequest.mock.lastCall![0].response)).toMatchObject({ address: device.ip, hasLocalKey: true, canReplaceKey: true });
    await act(async () => send({ action: 'read-device-key', id: fitop.id, requestId: 'key' }));
    expect(navigation.completeDashboardRequest).toHaveBeenLastCalledWith({ id: 'key', response: JSON.stringify({ key: localKey }) });
    expect(latestDashboard()).not.toContain(localKey);
    expect(container.querySelector('dialog[open]')).toBeNull();
  });
  it('offers a Wi-Fi scan without server addresses or pairing codes', async () => {
    await render();
    await act(async () => { (container.querySelector('.connection-status') as HTMLButtonElement).click(); });
    const dialog = container.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain('Home Wi-Fi');
    expect(dialog.querySelector('.local-connection')?.querySelector('input')).toBeNull();
    native.inventory.mockResolvedValue(inventory([light], [device]));
    await act(async () => { (dialog.querySelector('.local-connection button') as HTMLButtonElement).click(); });
    expect(native.inventory).toHaveBeenLastCalledWith({ discover: true });
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('1 light connected');
    await click('dialog .local-connection .text-button');
    expect(container.querySelector('dialog[open] h2')?.textContent).toBe('Lights to connect');
  });
  it('shows a permission failure inside the Wi-Fi scan dialog', async () => {
    await render();
    const warning = 'Allow Luma in Settings → Privacy & Security → Local Network, then scan again.';
    native.inventory.mockResolvedValue({ ...inventory([]), discovery: { ...discovery, warnings: [warning] } });
    await click('.connection-status');
    await click('dialog .local-connection button');
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toBe(warning);
    expect(container.querySelector('.toast')).toBeNull();
  });
  it('remembers an explicit direct Wi-Fi choice while retaining the saved bridge address', async () => {
    const origin = 'http://192.168.1.20:5174';
    stored.set('luma.native-bridge-origin', JSON.stringify(origin));
    stored.set('luma.native-connection-mode', JSON.stringify('wifi'));
    await render();
    expect(native.inventory).toHaveBeenCalled();
    expect(bridgeRequest).not.toHaveBeenCalled();
    expect(stored.get('luma.native-bridge-origin')).toBe(JSON.stringify(origin));
    await act(async () => { (container.querySelector('.connection-status') as HTMLButtonElement).click(); });
    const alternate = container.querySelector('dialog .other-connections')!;
    expect(alternate.querySelector('summary')?.textContent).toContain('Home server');
    expect((alternate.querySelector('input[type="url"]') as HTMLInputElement).value).toBe(origin);
  });
  it('allows reconnecting the home server from direct Wi-Fi mode', async () => {
    await render();
    await act(async () => { (container.querySelector('.connection-status') as HTMLButtonElement).click(); });
    const alternate = container.querySelector('dialog .other-connections')!;
    const address = alternate.querySelector('input[type="url"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(address, 'http://192.168.1.20:5174');
      address.dispatchEvent(new Event('input', { bubbles: true }));
    });
    bridgeRequest.mockImplementation(async options => ({
      status: 200, contentType: 'application/json',
      data: options.path === 'status' ? { provider: 'wiz-local', paired: true, localMac: false }
        : { lights: [light, { ...light, id: 'tuya.testdevice12345', name: 'Fitop lamp', brand: 'Tuya' }] },
    }));
    await act(async () => { alternate.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(stored.get('luma.native-connection-mode')).toBe(JSON.stringify('bridge'));
    const scans = native.inventory.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
    expect(native.inventory).toHaveBeenCalledTimes(scans);
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ origin: 'http://192.168.1.20:5174', path: 'lights', method: 'GET' }));
  });
  it('keeps direct lights and widgets active through a failed server switch and relaunch', async () => {
    const savedOrigin = 'http://192.168.1.20:5174';
    const candidateOrigin = 'http://192.168.1.22:5174';
    stored.set('luma.native-bridge-origin', JSON.stringify(savedOrigin));
    stored.set('luma.native-connection-mode', JSON.stringify('wifi'));
    widgetSupport.mockReturnValue(true);
    await render();
    await click('.connection-status');
    await type('dialog input[type="url"]', candidateOrigin);
    bridgeRequest.mockImplementation(async ({ path }) => {
      if (path !== 'status') throw new Error('Fixture inventory offline');
      return { status: 200, contentType: 'application/json', data: { provider: 'wiz-local', paired: true } };
    });
    await submit('dialog form');
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ origin: candidateOrigin, path: 'lights' }));
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toContain('Could not reach');
    expect(container.querySelector('.light-name')?.textContent).toBe(light.name);
    expect(stored.get('luma.native-bridge-origin')).toBe(JSON.stringify(savedOrigin));
    expect(stored.get('luma.native-connection-mode')).toBe('"wifi"');
    expect(widgets.configure).toHaveBeenLastCalledWith({ origin: 'luma-local://wifi' });
    expect(widgets.configure.mock.calls.every(([home]) => home.origin === 'luma-local://wifi')).toBe(true);
    await act(async () => root.unmount());
    root = createRoot(container);
    bridgeRequest.mockClear();
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Home Wi-Fi');
    expect(container.querySelector('.light-name')?.textContent).toBe(light.name);
    expect(bridgeRequest).not.toHaveBeenCalled();
  });

  it('can verify and replace the key of an unavailable saved Tuya bulb', async () => {
    const fitop = { ...light, id: device.id, name: 'Fitop lamp', brand: 'Tuya', available: false,
      minKelvin: 2700, maxKelvin: 5500, deviceInfo: { ip: device.ip, protocol: 'Tuya 3.4 TCP' } };
    native.inventory.mockResolvedValue(inventory([fitop]));
    native.authorize.mockResolvedValue(inventory([{ ...fitop, available: true }]));
    await render();
    await click('.light-tile-options');
    await click('dialog .setting-row');
    await click('dialog .manual-key-setup summary');
    await type('#tuya-local-key', '1234567890abcdef');
    await submit('dialog .manual-key-setup form');
    expect(native.authorize).toHaveBeenCalledWith({ id: fitop.id, input: { name: fitop.name, localKey: '1234567890abcdef',
      ip: device.ip, protocol: device.protocol, minKelvin: 2700, maxKelvin: 5500 } });
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('false');
  });
  it('recovers from missing Wi-Fi on startup without using demo data', async () => {
    native.inventory.mockRejectedValue(new Error('Connect your iPhone to the same home Wi-Fi as your lights.'));
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    native.inventory.mockResolvedValue(inventory());
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelector('.light-name')?.textContent).toBe('WiZ light');
  });
  it('disables stale controls after Wi-Fi loss, then restores confirmed states', async () => {
    await render(); native.inventory.mockRejectedValue(new Error('Wi-Fi disconnected'));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    native.inventory.mockResolvedValue(inventory([{ ...light, on: true }]));
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelector('.connection-status')?.textContent).toBe('Home Wi-Fi');
    expect(container.querySelector('.light-card .light-details')?.getAttribute('aria-pressed')).toBe('true');
    expect(native.update).not.toHaveBeenCalled();
  });
  it('pauses background polling and checks saved lights immediately when the app returns', async () => {
    await render();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    const calls = native.inventory.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(native.inventory).toHaveBeenCalledTimes(calls);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(native.inventory).toHaveBeenLastCalledWith({ discover: false, allowDiscovery: false });
  });
  it('shows an authorized Fitop after relaunch with Wi-Fi down and restores control without setup', async () => {
    const fitop = { ...light, id: device.id, name: 'Fitop lamp', brand: 'Tuya' };
    let online = true;
    native.inventory.mockImplementation(async ({ savedOnly }) => {
      if (savedOnly || !online) return { ...inventory([{ ...fitop, available: false }]), discovery: { ...discovery, networkConnected: false } };
      return inventory([fitop]);
    });
    await render();
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('false');

    await act(async () => root.unmount());
    root = createRoot(container);
    online = false;
    native.inventory.mockClear();
    await render();
    expect(container.querySelector('.light-name')?.textContent).toBe('Fitop lamp');
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    expect(native.inventory).toHaveBeenLastCalledWith({ discover: false, allowDiscovery: false });

    online = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelector('.connection-status')?.textContent).toBe('Home Wi-Fi');
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('false');
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(native.authorize).not.toHaveBeenCalled();
  });
  it('shows Tuya access setup on the phone without invoking bridge QR endpoints', async () => {
    native.inventory.mockResolvedValue(inventory([], [device])); await render();
    expect(container.querySelector('.device-setup')).toBeNull();
    expect(container.querySelector('.network-discovery')).toBeNull();
    await act(async () => { (container.querySelector('.found-lights-link') as HTMLButtonElement).click(); });
    expect(container.querySelector('.pending-device-card')).not.toBeNull();
    await act(async () => { (container.querySelector('.pending-device-card') as HTMLButtonElement).click(); });
    expect(container.querySelector('dialog[open]')?.textContent).toContain('iPhone’s Keychain');
    expect(container.querySelector('.tuya-qr-authorization')).toBeNull();
    expect(container.querySelector('.google-choice')).toBeNull();
    const key = container.querySelector('#tuya-local-key') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(key, '0123456789abcdef');
      key.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { container.querySelector('form.connection-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(native.authorize).toHaveBeenCalledWith({ id: device.id, input: expect.objectContaining({ localKey: '0123456789abcdef', ip: device.ip, protocol: '3.4' }) });
    expect(JSON.stringify([...stored])).not.toContain('0123456789abcdef');
    expect(bridgeRequest).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps connected lights on the main page while other bulbs await authorization', async () => {
    native.inventory.mockResolvedValue(inventory([light], [device])); await render();
    expect(container.querySelector('.light-name')?.textContent).toBe('WiZ light');
    expect(container.querySelector('.device-setup')).toBeNull();
    expect(container.querySelector('.found-lights-link')?.textContent).toBe('1 light ready to connect');
    await act(async () => { (container.querySelector('.found-lights-link') as HTMLButtonElement).click(); });
    expect(container.querySelector('.home-screen')).toBeNull();
    expect(container.querySelector('.network-discovery')).not.toBeNull();
    await act(async () => { (container.querySelector('.mobile-nav button') as HTMLButtonElement).click(); });
    expect(container.querySelector('.light-name')?.textContent).toBe('WiZ light');
    expect(container.querySelector('.device-setup')).toBeNull();
  });
  it('reveals and copies a saved Tuya key only in device information', async () => {
    const savedKey = '0123456789abcdef';
    native.inventory.mockResolvedValue(inventory([{ ...light, id: device.id, brand: 'Tuya' }], []));
    native.deviceKey.mockResolvedValue({ localKey: savedKey });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await render();
    expect(native.deviceKey).not.toHaveBeenCalled();
    await click('.light-tile-options');
    expect(native.deviceKey).not.toHaveBeenCalled();
    await click('dialog .setting-row');
    expect(container.querySelector('dialog[open] h2')?.textContent).toBe('Device details');
    const field = container.querySelector('[aria-label="Saved local device key"]') as HTMLInputElement;
    expect(field.value).toBe(savedKey);
    expect(field.type).toBe('text');
    await act(async () => { (container.querySelector('.saved-device-key button') as HTMLButtonElement).click(); });
    expect(native.copyKey).toHaveBeenCalledWith({ localKey: savedKey });
    expect(writeText).not.toHaveBeenCalled();
    expect(container.querySelector('.saved-device-key button')?.textContent).toBe('Copied');
    await act(async () => { (container.querySelector('[aria-label="Close dialog"]') as HTMLButtonElement).click(); });
    expect(container.querySelector('[aria-label="Saved local device key"]')).toBeNull();
    expect(JSON.stringify([...stored])).not.toContain(savedKey);
  });
  it('reuses the existing owner-authorized home-server key for direct iPhone setup', async () => {
    const origin = 'https://home.tail-example.ts.net:8452';
    stored.set('luma.native-bridge-origin', JSON.stringify(origin));
    stored.set('luma.native-connection-mode', JSON.stringify('wifi'));
    native.inventory.mockResolvedValue(inventory([], [device]));
    bridgeRequest.mockResolvedValue({ status: 200, contentType: 'application/json', data: { localKey: '0123456789abcdef' } });
    await render();
    await act(async () => { (container.querySelector('.found-lights-link') as HTMLButtonElement).click(); });
    await act(async () => { (container.querySelector('.pending-device-card') as HTMLButtonElement).click(); });
    await act(async () => { (container.querySelector('.saved-key-import') as HTMLButtonElement).click(); });
    expect((container.querySelector('#tuya-local-key') as HTMLInputElement).value).toBe('0123456789abcdef');
    expect(bridgeRequest).toHaveBeenCalledWith(expect.objectContaining({ origin, path: `devices/${device.id}/local-key`, method: 'GET' }));
    expect(native.authorize).not.toHaveBeenCalled();
    await act(async () => { container.querySelector('form.connection-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(native.authorize).toHaveBeenCalledWith({ id: device.id, input: expect.objectContaining({ localKey: '0123456789abcdef' }) });
    expect(JSON.stringify([...stored])).not.toContain('0123456789abcdef');
  });
  it('never replays a failed command and recovers through a read', async () => {
    await render(); native.update.mockRejectedValue(new Error('The light did not confirm the requested setting.'));
    await act(async () => { (container.querySelector('.light-card .light-details') as HTMLButtonElement).click(); });
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(native.update).toHaveBeenCalledTimes(1);
    expect((container.querySelector('.light-card .light-details') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('false');
  });
  it('keeps a responding lamp controllable when a write is unconfirmed', async () => {
    await render();
    native.update.mockRejectedValueOnce(Object.assign(new Error('The light did not confirm the requested setting.'), { code: 'unconfirmed' }));
    const toggle = container.querySelector('.light-card .light-details') as HTMLButtonElement;
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-disabled')).toBe('false');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.connection-status')?.textContent).toBe('Home Wi-Fi');
    await act(async () => { toggle.click(); });
    expect(native.update).toHaveBeenCalledTimes(2);
  });
  it('discards a late inventory after disconnecting the native adapter', async () => {
    const adapter = new DirectLightsAdapter(vi.fn()); const listener = vi.fn(); adapter.subscribe(listener);
    let finish!: (value: unknown) => void;
    native.inventory.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const connecting = adapter.connect(); adapter.disconnect(); finish(inventory()); await connecting;
    expect(listener).not.toHaveBeenCalled();
  });
  it('releases persistent TCP sessions when leaving direct Wi-Fi', async () => {
    const setSessionActive = vi.fn().mockResolvedValue(undefined);
    Object.assign(native, { setSessionActive });
    const adapter = new DirectLightsAdapter(vi.fn());
    try {
      await adapter.connect();
      expect(setSessionActive).toHaveBeenNthCalledWith(1, { active: true });
      adapter.disconnect();
      expect(setSessionActive).toHaveBeenNthCalledWith(2, { active: false });
    } finally {
      adapter.disconnect();
      Reflect.deleteProperty(native, 'setSessionActive');
    }
  });
});
