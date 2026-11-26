// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { setNativeBridgeOrigin } from '../src/lib/native-bridge';

const { widgetPlugin } = vi.hoisted(() => ({
  widgetPlugin: { configure: vi.fn(), synchronize: vi.fn(), clear: vi.fn() },
}));
const bridgeRequest = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'LumaWidgets' },
  registerPlugin: (name: string) => name === 'LumaWidgets' ? widgetPlugin : { request: bridgeRequest },
}));
const origin = 'http://192.168.1.20:5174';
const light = { id: 'wiz.desk', name: 'Office lamp', room: 'Office', brand: 'WiZ', on: false, brightness: 50, color: '#ffffff', temperature: 3000, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' };
const google = { configured: true, authorized: true, targets: [{ id: 'tuya.fitop', name: 'A60', displayName: 'Living room Fitop', language: 'en-US' }], error: null, signInPending: false };
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  widgetPlugin.configure.mockReset().mockResolvedValue(undefined);
  widgetPlugin.synchronize.mockReset().mockResolvedValue({ lightCount: 2 });
  widgetPlugin.clear.mockReset().mockResolvedValue(undefined);
  bridgeRequest.mockReset().mockImplementation(async options => ({
    data: options.path === 'status'
      ? { provider: 'wiz-local', paired: true, localMac: false, lights: 1 }
      : { lights: [light], google },
    status: 200, contentType: 'application/json',
  }));
  setNativeBridgeOrigin(origin);
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); vi.unstubAllGlobals();
});
async function render() { await act(async () => root.render(<App />)); }
async function dismissTutorial() {
  const button = Array.from(container.querySelectorAll('dialog button')).find(button => button.textContent?.includes('Got it')) as HTMLButtonElement;
  await act(async () => button.click());
}

describe('widget discovery and native home synchronization', () => {
  it('introduces widgets after connecting and synchronizes both local and Google command lights', async () => {
    await render();
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Home Screen widgets');
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Edit Widget');
    expect(widgetPlugin.configure).toHaveBeenCalledWith({ origin });
    expect(widgetPlugin.synchronize).toHaveBeenCalledWith({ origin, lights: [
      { id: light.id, source: 'local', name: light.name, room: light.room, on: false, available: true },
      { id: 'tuya.fitop', source: 'google', name: 'Living room Fitop', room: 'Google Home', on: null, available: true },
    ] });
    expect(bridgeRequest.mock.calls.every(([request]) => request.method === 'GET')).toBe(true);
  });
  it('keeps setup instructions accessible from Settings after the introduction is dismissed', async () => {
    await render(); await dismissTutorial();
    expect(container.querySelector('dialog[open]')).toBeNull();
    const settings = Array.from(container.querySelectorAll('.mobile-nav button')).find(button => button.textContent === 'Settings') as HTMLButtonElement;
    await act(async () => settings.click());
    const card = container.querySelector('section[aria-label="Home Screen widgets"]');
    expect(card?.textContent).toContain('Home Screen widgets');
    await act(async () => (card!.querySelector('button') as HTMLButtonElement).click());
    expect(container.querySelector('dialog[open]')?.textContent).toContain('search for Luma');
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Control lights without opening the app.');
  });
  it('clears any previous shared connection when demo is explicitly chosen during setup', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
    await render();
    await act(async () => (container.querySelector('.demo-option') as HTMLButtonElement).click());
    expect(widgetPlugin.clear).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.connection-status')?.textContent).toBe('Demo mode');
  });
});
