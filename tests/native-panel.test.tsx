// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import type { IOSDashboardAction, Page } from '../src/lib/ios-navigation';
import { setNativeBridgeOrigin } from '../src/lib/native-bridge';

const { bridgeRequest, pluginAvailable, navigationUpdate, navigationListen, dashboardUpdate, dashboardResponse, chooseAppearance } = vi.hoisted(() => ({
  bridgeRequest: vi.fn(), pluginAvailable: vi.fn(() => false), navigationUpdate: vi.fn(), navigationListen: vi.fn(), dashboardUpdate: vi.fn(), dashboardResponse: vi.fn(), chooseAppearance: vi.fn()
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: pluginAvailable },
  registerPlugin: (name: string) => name === 'LumaNavigation'
    ? { update: navigationUpdate, updateDashboard: dashboardUpdate, addListener: navigationListen, completeDashboardRequest: dashboardResponse, chooseAppearance }
    : { request: bridgeRequest }
}));
const origin = 'http://192.168.1.20:5174';
const light = { id: 'wiz.aabbccddeeff', name: 'Home desk lamp', room: 'Home', brand: 'WiZ', on: false, brightness: 35, color: '#ffb96a', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' };
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
let paired: boolean;
let stored: Map<string, string>;
const response = (data: unknown, status = 200) => ({ data, status, contentType: 'application/json' });
beforeEach(() => {
  vi.useFakeTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true; paired = false; stored = new Map();
  pluginAvailable.mockReset();
  navigationUpdate.mockReset().mockResolvedValue(undefined);
  dashboardUpdate.mockReset().mockResolvedValue(undefined);
  dashboardResponse.mockReset().mockResolvedValue(undefined);
  navigationListen.mockReset();
  chooseAppearance.mockReset();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.stubGlobal('fetch', vi.fn());
  bridgeRequest.mockReset().mockImplementation(async options => {
    if (options.path === 'status') return response({ provider: 'wiz-local', paired, localMac: false, canAuthorize: false, phoneUrls: [], lights: paired ? 1 : 0 });
    if (options.path === 'pair') { paired = true; return response({ paired }); }
    if (options.path === 'lights') return response({ lights: [light] });
    if (options.method === 'PATCH') return response({ light: { ...light, ...(options.data as object) } });
    throw new Error('Unexpected native API request');
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); delete document.documentElement.dataset.theme; vi.useRealTimers(); vi.unstubAllGlobals(); });
async function render() { await act(async () => root.render(<StrictMode><App /></StrictMode>)); }
async function input(selector: string, value: string) {
  const element = container.querySelector(selector) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit() { await act(async () => { container.querySelector('form.connection-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); }

describe('iPhone setup in the actual panel', () => {
  it('keeps native tab selection and visibility in sync with web sheets', async () => {
    pluginAvailable.mockImplementation((name?: string) => name === 'LumaNavigation');
    let selectTab!: (event: { page: Page }) => void;
    let send!: (event: IOSDashboardAction) => void;
    navigationListen.mockImplementation(async (event: string, listener) => {
      if (event === 'tabSelected') selectTab = listener;
      if (event === 'dashboardAction') send = listener;
      return { remove: async () => undefined };
    });
    await render();
    expect(container.querySelector('.mobile-nav')).toBeNull();
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(JSON.parse(dashboardUpdate.mock.lastCall![0].content).connectionOptions.showOnLaunch).toBe(true);
    await act(async () => send({ action: 'connection-opened' }));
    expect(JSON.parse(dashboardUpdate.mock.lastCall![0].content).connectionOptions.showOnLaunch).toBe(false);
    await act(async () => send({ action: 'connection-closed' }));
    expect(navigationUpdate).toHaveBeenLastCalledWith({ page: 'home', visible: true, appearance: 'system' });

    await act(async () => send({ action: 'widgets' }));
    expect(container.querySelector('dialog[open] h2')?.textContent).toBe('Home Screen widgets');
    expect(navigationUpdate).toHaveBeenLastCalledWith({ page: 'home', visible: false, appearance: 'system' });
    await act(async () => selectTab({ page: 'settings' }));
    expect(container.querySelector('h1')?.textContent).toBe('Lights');
    await act(async () => (container.querySelector('.modal-heading button') as HTMLButtonElement).click());
    await act(async () => selectTab({ page: 'settings' }));
    expect(navigationUpdate).toHaveBeenLastCalledWith({ page: 'settings', visible: true, appearance: 'system' });

    chooseAppearance.mockResolvedValueOnce({ appearance: 'dark' });
    await act(async () => (container.querySelector('.appearance-action') as HTMLButtonElement).click());
    expect(chooseAppearance).toHaveBeenCalledWith({ appearance: 'system' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(stored.get('luma.appearance')).toBe('"dark"');
    expect(navigationUpdate).toHaveBeenLastCalledWith({ page: 'settings', visible: true, appearance: 'dark' });

    chooseAppearance.mockResolvedValueOnce({});
    await act(async () => (container.querySelector('.appearance-action') as HTMLButtonElement).click());
    expect(stored.get('luma.appearance')).toBe('"dark"');
  });

  it('sends light state to the SwiftUI dashboard and handles its controls', async () => {
    paired = true;
    setNativeBridgeOrigin(origin);
    pluginAvailable.mockImplementation((name?: string) => name === 'LumaNavigation');
    let send!: (action: IOSDashboardAction) => void;
    navigationListen.mockImplementation(async (event: string, listener: typeof send) => {
      if (event === 'dashboardAction') send = listener;
      return { remove: async () => undefined };
    });
    await render();
    const dashboard = () => JSON.parse(dashboardUpdate.mock.lastCall![0].content);
    expect(dashboard().lights).toEqual([expect.objectContaining({ id: light.id, on: false, symbol: 'lamp.desk' })]);
    expect(dashboard().lights[0]).not.toHaveProperty('deviceInfo');
    expect(dashboard().colors).toContainEqual({ name: 'Blue', color: '#0000ff' });

    await act(async () => send({ action: 'toggle', id: light.id }));
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ path: `lights/${light.id}`, data: { on: true } }));
    expect(dashboard().lights[0].on).toBe(true);
    await act(async () => send({ action: 'brightness', id: light.id, value: 65 }));
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ data: { on: true, brightness: 65 } }));
    await act(async () => send({ action: 'color', id: light.id, value: '#0080ff' }));
    expect(dashboard().lights[0]).toMatchObject({ mode: 'color', tint: '#0080ff' });

    expect(dashboard()).not.toHaveProperty('canDim');
    await act(async () => send({ action: 'device-details', id: light.id, requestId: 'device-lookup' }));
    expect(dashboardResponse).toHaveBeenLastCalledWith({
      id: 'device-lookup', response: JSON.stringify({ connection: 'WiZ Wi-Fi', address: 'Unknown', hasLocalKey: false, canReplaceKey: false }),
    });
    await act(async () => send({ action: 'rename-device', id: light.id, requestId: 'rename', fields: { name: ' Desk ', room: ' Study ' } }));
    expect(dashboard().lights[0]).toMatchObject({ name: 'Desk', room: 'Study' });
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(navigationUpdate).toHaveBeenLastCalledWith({ page: 'home', visible: true, appearance: 'system' });
    await act(async () => send({ action: 'server-settings', requestId: 'server' }));
    expect(dashboardResponse).toHaveBeenLastCalledWith({ id: 'server', response: JSON.stringify({ address: origin }) });

    await act(async () => send({ action: 'appearance', value: 'light' }));
    expect(dashboard().appearance).toBe('light');
    expect(stored.get('luma.appearance')).toBe('"light"');
  });

  it('follows system changes until an explicit appearance is chosen and restored at launch', async () => {
    const system = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => system);
    await render();
    expect(document.documentElement.dataset.theme).toBe('light');
    system.matches = true;
    system.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.theme).toBe('dark');

    await act(async () => {
      (container.querySelector('.modal-heading button') as HTMLButtonElement).click();
      (container.querySelector('.mobile-nav button:last-child') as HTMLButtonElement).click();
    });
    await act(async () => (container.querySelector('input[value=light]') as HTMLInputElement).click());
    expect(document.documentElement.dataset.theme).toBe('light');
    system.dispatchEvent(new Event('change'));
    expect(document.documentElement.dataset.theme).toBe('light');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(stored.get('luma.appearance')).toBe('"light"');
  });

  it('starts with home-server setup and waits for an explicit demo choice', async () => {
    await render();
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Your home server');
    expect(container.querySelector('input[type="url"]')).not.toBeNull();
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    expect(bridgeRequest).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('pairs once and uses the saved session to control lights after relaunch', async () => {
    await render(); await input('input[type="url"]', origin); await input('input[inputmode="numeric"]', '12345678'); await submit();
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(container.querySelector('.light-name')?.textContent).toBe('Home desk lamp');
    expect(bridgeRequest).toHaveBeenCalledWith(expect.objectContaining({ origin, path: 'pair', data: { code: '12345678' } }));
    expect(JSON.stringify([...stored.entries()])).not.toContain('12345678');
    await act(async () => root.unmount());
    root = createRoot(container);
    bridgeRequest.mockClear();
    await render();
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(container.querySelector('.light-name')?.textContent).toBe('Home desk lamp');
    expect(bridgeRequest.mock.calls.every(([request]) => request.method === 'GET')).toBe(true);
    await act(async () => { (container.querySelector('.light-card .light-details') as HTMLButtonElement).click(); });
    expect(bridgeRequest).toHaveBeenLastCalledWith(expect.objectContaining({ origin, path: `lights/${light.id}`, method: 'PATCH', data: { on: true } }));
    expect(container.querySelector('.light-card .light-details')?.getAttribute('aria-pressed')).toBe('true');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('loads a saved, authorized server using only read requests', async () => {
    paired = true; setNativeBridgeOrigin(origin); await render();
    expect(container.querySelector('.light-name')?.textContent).toBe('Home desk lamp');
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(bridgeRequest.mock.calls.every(([options]) => options.method === 'GET')).toBe(true);
  });
  it('requires pairing before requesting private device inventory', async () => {
    await render(); await input('input[type="url"]', origin); await submit();
    expect(container.querySelector('.form-error')?.textContent).toContain('Enter a pairing code');
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    expect(bridgeRequest.mock.calls.every(([options]) => options.path === 'status')).toBe(true);
  });
  it('recovers from an offline saved bridge without showing sample lights', async () => {
    paired = true; setNativeBridgeOrigin(origin);
    bridgeRequest.mockRejectedValueOnce(new Error('Offline')).mockRejectedValueOnce(new Error('Offline'));
    await render(); expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(container.querySelector('.connection-alert')?.textContent).toContain('Retrying automatically');
    expect(container.querySelector('dialog[open]')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(container.querySelector('.light-name')?.textContent).toBe('Home desk lamp');
  });
  it('ignores a pending native connection after the user chooses demo', async () => {
    await render(); await input('input[type="url"]', origin);
    let finish!: (value: ReturnType<typeof response>) => void;
    bridgeRequest.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await submit();
    await act(async () => { (container.querySelector('.demo-option') as HTMLButtonElement).click(); });
    await act(async () => { finish(response({ provider: 'wiz-local', paired: true })); });
    expect(container.querySelector('.connection-status')?.textContent).toBe('Demo mode');
    expect(container.querySelector('.light-name')?.textContent).not.toBe('Home desk lamp');
    expect(bridgeRequest).toHaveBeenCalledTimes(1);
  });
});
