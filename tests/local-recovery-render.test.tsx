// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';

const light = { id: 'wiz.112233445566', name: 'Desk lamp', room: 'Home', brand: 'WiZ', on: false, brightness: 35, color: '#ffb96a', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' };
const json = (data: unknown) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => data });
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
let offline: boolean, current: typeof light;
async function advance(milliseconds: number) { await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); }); }
beforeEach(() => {
  vi.useFakeTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true; offline = false; current = { ...light };
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    if (offline) throw new TypeError('Network unavailable');
    const path = String(input);
    if (path.endsWith('/status')) return json({ provider: 'wiz-local', paired: true, localMac: true, phoneUrls: [], lights: 1 });
    if (path.endsWith('/lights')) return json({ lights: [current] });
    if (options?.method === 'PATCH') { current = { ...current, ...JSON.parse(options.body) }; return json({ light: current }); }
    throw new Error(`Unexpected request: ${path}`);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function render() { await act(async () => { root.render(<StrictMode><App /></StrictMode>); }); }
const toggle = () => container.querySelector('.light-card [role="switch"]') as HTMLButtonElement;

describe('automatic reconnection in the actual panel', () => {
  it('recovers automatically when the bridge is unavailable on the first visit', async () => {
    offline = true; await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    await advance(8000);
    offline = false; await advance(4000);
    expect(container.querySelector('.connection-status')?.textContent).toBe('WiZ connected');
    expect(toggle().disabled).toBe(false);
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  });

  it('retries a failed initial inventory read without asking for a manual connection', async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    let inventoryFailed = false;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/lights') && !inventoryFailed) { inventoryFailed = true; throw new TypeError('Bridge starting'); }
      return original(...args);
    });
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    await advance(4000);
    expect(toggle().disabled).toBe(false);
    expect(container.querySelector('.connection-status')?.textContent).toBe('WiZ connected');
  });

  it('restores the connected status and controls after a temporary network outage', async () => {
    await render(); expect(toggle().disabled).toBe(false);
    offline = true; await advance(4000);
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(toggle().disabled).toBe(true);
    await advance(8000);
    offline = false; current = { ...current, on: true }; await advance(4000);
    expect(container.querySelector('.connection-status')?.textContent).toBe('WiZ connected');
    expect(toggle().disabled).toBe(false); expect(toggle().getAttribute('aria-checked')).toBe('true');
    await act(async () => { toggle().click(); });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
    expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).endsWith('/discover'))).toBe(false);
  });

  it('reenables the same bulb when power returns without treating it as a bridge outage', async () => {
    await render();
    current = { ...current, available: false }; await advance(4000);
    expect(toggle().disabled).toBe(true);
    expect(container.querySelector('.connection-status')?.textContent).toBe('WiZ connected');
    current = { ...current, available: true }; await advance(4000);
    expect(toggle().disabled).toBe(false); expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    await act(async () => { toggle().click(); });
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });
});
