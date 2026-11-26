// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';

const existingLight = { id: 'wiz.112233445566', name: 'Existing WiZ lamp', room: 'Home', brand: 'WiZ', on: false, brightness: 35, color: '#ffb96a', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' };
const newLight = { ...existingLight, id: 'wiz.66778899aabb', name: 'Newly discovered lamp' };
const pendingDevice = { id: 'tuya.networkdevice12345', ecosystem: 'Tuya', name: 'Tuya device', ip: '192.168.1.30', mac: '', deviceId: 'networkdevice12345', productId: 'model123', protocol: '3.4', port: 6668, brand: null, model: null, observedAt: '2026-10-30T12:00:00Z', status: 'needs_key', currentState: null, reachable: true, source: 'lan', lastSeen: '2026-10-30T12:00:00Z' };
const discovery = { scanning: false, automatic: true, intervalSeconds: 60, lastScanAt: '2026-10-30T12:00:00Z', found: { wiz: 1, tuya: 1 }, warnings: [] as string[] };
let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
let lights: typeof existingLight[];
let discoveryStatus: typeof discovery;
let holdScan = false;
let releaseScan: (() => void) | undefined;
const json = (data: unknown) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => data });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const inventory = () => ({ lights, pendingDevices: [pendingDevice], discovery: discoveryStatus });
async function render() { await act(async () => { root.render(<StrictMode><App /></StrictMode>); await flush(); }); }

async function navigate(title: string) { await act(async () => { ([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === title) as HTMLButtonElement).click(); await flush(); }); }

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  lights = [structuredClone(existingLight)]; discoveryStatus = structuredClone(discovery); holdScan = false; releaseScan = undefined;
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    const path = String(input);
    if (path.endsWith('/status')) return json({ provider: 'wiz-local', paired: true, localMac: false, access: 'tailscale', authMethod: 'tailscale-account', canAuthorize: true, phoneUrls: [], lights: lights.length });
    if (path.endsWith('/lights') && (!options?.method || options.method === 'GET')) return json(inventory());
    if (path.endsWith('/discover') && options?.method === 'POST') {
      if (holdScan) await new Promise<void>(resolve => { releaseScan = resolve; });
      lights = [structuredClone(existingLight), structuredClone(newLight)];
      discoveryStatus = { ...discoveryStatus, lastScanAt: '2026-10-30T12:01:00Z', found: { wiz: 2, tuya: 1 } };
      return json(inventory());
    }
    throw new Error(`Unexpected discovery request: ${path}`);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('home network discovery in the actual React panel', () => {
  it('adds a newly discovered WiZ light from Settings without reconnecting or requesting authorization', async () => {
    await render();
    expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    await navigate('Settings');
    expect(container.querySelector('.network-discovery')?.getAttribute('aria-label')).toBe('Home network discovery');
    const statusCalls = vi.mocked(fetch).mock.calls.filter(call => String(call[0]).endsWith('/status')).length;
    const scanButton = container.querySelector('.network-discovery button') as HTMLButtonElement;
    expect(scanButton.textContent).toContain('Scan for lights');
    holdScan = true;
    await act(async () => { scanButton.click(); await flush(); });
    expect(scanButton.disabled).toBe(true);
    expect(container.querySelector('.network-discovery')?.textContent).toContain('Scanning your home network');
    expect(container.querySelector('.settings-connection')?.textContent).toContain('1 light connected');
    await act(async () => { releaseScan!(); await flush(); });
    expect(fetch).toHaveBeenCalledWith('/api/local/discover', expect.objectContaining({ method: 'POST', credentials: 'same-origin', body: '{}' }));
    expect(container.querySelector('.discovery-summary')?.textContent).toContain('2 ready to control');
    await navigate('Home');
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(container.querySelectorAll('.light-name')[1]?.textContent).toBe('Newly discovered lamp');
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(call => String(call[0]).endsWith('/status'))).toHaveLength(statusCalls);
    expect(vi.mocked(fetch).mock.calls.some(call => /\/(pair|authorize|qr)(?:\/|$)/.test(String(call[0])))).toBe(false);
  });

  it('shows a detected Tuya device with an unknown MAC as requiring access, without physical light controls', async () => {
    await render(); await navigate('Settings');
    const pending = container.querySelector('.pending-device-card') as HTMLButtonElement;
    expect(pending.textContent).toContain('Found on network');
    expect(pending.textContent).toContain('Device access required');
    expect(container.querySelector('.discovery-summary')?.textContent).toMatch(/1 ready to control.*1 device.*access/);
    await act(async () => { pending.click(); await flush(); });
    const dialog = container.querySelector('dialog[open]');
    const macLabel = [...(dialog?.querySelectorAll('dt') || [])].find(label => label.textContent === 'MAC address');
    expect(macLabel?.nextElementSibling?.textContent).toBe('Unknown');
    expect(dialog?.textContent).toContain('networkdevice12345');
    expect(dialog?.textContent).toContain('Unconfirmed');
    expect(dialog?.querySelector('[role="switch"]')).toBeNull();
    expect(container.querySelector('.settings-connection')?.textContent).toContain('1 light connected');
  });

  it('receives an automatically discovered light through ordinary polling without a manual scan', async () => {
    await render();
    lights = [structuredClone(existingLight), structuredClone(newLight)];
    discoveryStatus = { ...discoveryStatus, found: { wiz: 2, tuya: 1 } };
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4100)); });
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(container.textContent).toContain('Newly discovered lamp');
    expect(vi.mocked(fetch).mock.calls.some(call => String(call[0]).endsWith('/discover'))).toBe(false);
    expect(container.querySelector('dialog[open]')).toBeNull();
  }, 10000);

  it('shows a partial-discovery warning while existing lights remain controllable', async () => {
    discoveryStatus.warnings = ['Tuya discovery could not finish. Existing WiZ lights are still available.'];
    await render();
    expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    expect((container.querySelector('.light-card [role="switch"]') as HTMLButtonElement).disabled).toBe(false);
    await navigate('Settings');
    expect(container.querySelector('.network-discovery [role="alert"]')?.textContent).toContain('Tuya discovery could not finish');
    expect((container.querySelector('.network-discovery button') as HTMLButtonElement).disabled).toBe(false);
  });
});
