// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';

const light = { id: 'wiz.112233445566', name: 'Imported WiZ bulb', room: 'Home', brand: 'WiZ', on: false, brightness: 20, color: '#ff4500', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'color' };
const pending = { id: 'tuya.testdevice12345', ecosystem: 'Tuya', name: 'Tuya device', ip: '192.168.1.30', mac: 'aabbccddeeff', deviceId: 'testdevice12345', productId: 'key123456789abcd', protocol: '3.4', port: 6668, brand: null, model: null, observedAt: null, status: 'needs_key', currentState: null };
let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
let current = structuredClone(light);
let paired = true;
let tuyaAuthorized = false;
let authorizationError: string | null = null;
let tuyaName = 'Tuya bulb';
let qrState: 'pending' | 'expired' | 'connected' = 'pending';
const qrId = 'a'.repeat(48);
const json = (data: unknown, ok = true) => ({ ok, headers: { get: () => 'application/json' }, json: async () => data });
async function flush() { await new Promise(resolve => setTimeout(resolve, 0)); }
async function render() { await act(async () => { root.render(<StrictMode><App /></StrictMode>); await flush(); }); }
async function settings() { await act(async () => { ([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Settings') as HTMLButtonElement).click(); await flush(); }); }
async function openPending() { await settings(); await act(async () => { (container.querySelector('.pending-device-card') as HTMLButtonElement).click(); await flush(); }); }
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: vi.fn((key: string, value: string) => stored.set(key, value)), removeItem: (key: string) => stored.delete(key), clear: () => stored.clear() });
  current = structuredClone(light); paired = true; tuyaAuthorized = false; authorizationError = null; tuyaName = 'Tuya bulb'; qrState = 'pending';
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    const path = String(input);
    if (path.endsWith('/status')) return json({ provider: 'wiz-local', paired, localMac: false, access: 'tailscale', authMethod: paired ? 'tailscale-account' : 'required', phoneUrls: [], lights: paired ? 1 : 0 });
    if (path.endsWith('/lights') && (!options?.method || options.method === 'GET')) return json({ lights: [current, ...(tuyaAuthorized ? [{ ...light, id: pending.id, name: tuyaName, brand: 'Tuya' }] : [])], pendingDevices: tuyaAuthorized ? [] : [pending] });
    if (path.endsWith('/authorize') && options?.method === 'POST') {
      if (authorizationError) return json({ error: authorizationError }, false);
      tuyaName = JSON.parse(options.body).name; tuyaAuthorized = true;
      return json({ lights: [current, { ...light, id: pending.id, name: tuyaName, brand: 'Tuya' }], pendingDevices: [] });
    }
    if (path.endsWith('/qr') && options?.method === 'POST') {
      if (authorizationError) return json({ error: authorizationError }, false);
      tuyaName = JSON.parse(options.body).name;
      return json({ status: 'pending', sessionId: qrId, image: 'data:image/png;base64,cXJpbWFnZQ==', expiresAt: Date.now() + 300000 });
    }
    if (path.endsWith(`/qr/${qrId}`)) {
      if (options?.method === 'DELETE') return json({ cancelled: true });
      if (qrState === 'connected') { tuyaAuthorized = true; return json({ status: 'connected', lights: [current, { ...light, id: pending.id, name: tuyaName, brand: 'Tuya' }], pendingDevices: [] }); }
      return json({ status: qrState });
    }
    if (path.includes('/lights/') && options?.method === 'PATCH') { current = { ...current, ...JSON.parse(options.body) }; return json({ light: current }); }
    throw new Error(`Unexpected request: ${path}`);
  }));
});
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.unstubAllGlobals(); });

describe('the actual panel renders imported devices', () => {
  it('loads a cold Tailscale owner session and shows both inventory entries', async () => {
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toContain('WiZ connected');
    expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    expect(container.querySelector('.light-name')?.textContent).toBe('Imported WiZ bulb');
    expect(container.querySelector('.pending-device-card')).toBeNull();
    await settings();
    expect(container.querySelectorAll('.pending-device-card')).toHaveLength(1);
    expect(container.querySelector('.pending-device-card')?.textContent).toContain('Tuya device');
    expect(container.querySelector('dialog[open]')).toBeNull();
  });
  it('sends a light action and reflects the returned state', async () => {
    await render();
    const toggle = container.querySelector('[role="switch"]') as HTMLButtonElement;
    expect(toggle.disabled).toBe(false); expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => { toggle.click(); await flush(); });
    expect(container.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/lights/wiz.'), expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ on: true }) }));
  });
  it('shows pending Tuya details without exposing physical controls', async () => {
    await render();
    await openPending();
    const dialog = container.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('testdevice12345');
    expect(dialog?.textContent).toContain('Authorize this connection');
    expect(dialog?.querySelector('input[type="password"]')).not.toBeNull();
    expect(dialog?.textContent).toContain('Verify & connect');
    expect(dialog?.textContent).toContain('Connect with QR code');
    expect(dialog?.querySelector('#tuya-user-code')).not.toBeNull();
    expect(dialog?.querySelector('.manual-key-setup')?.hasAttribute('open')).toBe(false);
    expect(dialog?.querySelector('[role="switch"]')).toBeNull();
  });
  it('explains account access when another Tailscale user needs pairing', async () => {
    paired = false; await render();
    const dialog = container.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Your saved lights will appear after sign-in');
    expect(dialog?.textContent).toContain('same account as your home server');
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    expect(container.querySelector('.connection-status')?.textContent).toContain('Disconnected');
  });
  it('does not silently replace real lights with demo bulbs after a network failure', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('network unavailable'));
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toContain('Disconnected');
    expect(container.querySelectorAll('.light-card')).toHaveLength(0);
    expect(container.textContent).toContain('Connect to load your saved lights');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not reach your home bridge');
  });
});

async function startQr() {
  await openPending();
  await act(async () => {
    const input = container.querySelector('#tuya-user-code') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'AbCd1234');
    input.dispatchEvent(new Event('input', { bubbles: true })); await flush();
  });
  await act(async () => { container.querySelector('.qr-start-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
}
async function checkQr() { await act(async () => { (container.querySelector('.qr-actions .button') as HTMLButtonElement).click(); await flush(); }); }
describe('QR account authorization in the actual panel', () => {
  it('creates a scannable code without a local key and waits for approval', async () => {
    await render(); await startQr();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/qr'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ userCode: 'AbCd1234', name: 'Tuya bulb' }) }));
    expect(container.querySelector('.authorization-qr')?.getAttribute('src')).toContain('data:image/png;base64,');
    expect(container.querySelector('.qr-approval-step a[download]')?.getAttribute('download')).toBe('luma-authorization.png');
    expect(container.querySelector('#tuya-user-code')).toBeNull();
    await checkQr();
    expect(container.querySelector('.qr-approval-step [role=status]')?.textContent).toContain('Still waiting');
    expect(container.querySelector('.settings-connection')?.textContent).toContain('1 light connected');
    expect(localStorage.setItem).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('AbCd1234'));
  });
  it('loads normal light controls after approved account access and real verification', async () => {
    await render(); await startQr(); qrState = 'connected'; await checkQr();
    expect(container.querySelectorAll('.pending-device-card')).toHaveLength(0);
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(container.textContent).toContain('Light connected.');
    expect(container.querySelector('dialog[open]')).toBeNull();
  });
  it('offers a fresh code after expiry and cancels when the dialog closes', async () => {
    await render(); await startQr(); qrState = 'expired'; await checkQr();
    expect(container.querySelector('.tuya-qr-authorization [role=alert]')?.textContent).toContain('expired');
    expect(container.querySelector('.qr-start-form')).not.toBeNull();
    await act(async () => { (container.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement).click(); await flush(); });
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/qr/${qrId}`), expect.objectContaining({ method: 'DELETE' }));
  });
  it('explains an unsupported account without pretending the bulb connected', async () => {
    authorizationError = 'This account may not support the Tuya sharing integration.';
    await render(); await startQr();
    expect(container.querySelector('.tuya-qr-authorization [role=alert]')?.textContent).toContain('may not support');
    expect(container.querySelector('.authorization-qr')).toBeNull();
    expect(container.querySelectorAll('.pending-device-card')).toHaveLength(1);
  });
});

async function enterKey(value: string) {
  await act(async () => {
    const input = container.querySelector('#tuya-local-key') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true })); await flush();
  });
}
async function submitAuthorization() {
  await act(async () => { container.querySelector('.tuya-authorization form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); });
}
describe('authorization is actionable from the actual panel', () => {
  it('verifies a supplied device key and moves the device into normal controls', async () => {
    await render();
    await openPending();
    await enterKey('demo$Key12345678');
    expect((container.querySelector('.tuya-authorization button[type=submit]') as HTMLButtonElement).disabled).toBe(false);
    await submitAuthorization();
    expect(container.querySelectorAll('.pending-device-card')).toHaveLength(0);
    expect(container.querySelectorAll('.light-card')).toHaveLength(2);
    expect(container.textContent).toContain('Light connected.');
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect(localStorage.setItem).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('demo$Key12345678'));
  });
  it('keeps setup open with an actionable error after failed verification', async () => {
    authorizationError = 'The device rejected the key or protocol version.';
    await render();
    await openPending();
    await enterKey('demo$Key12345678'); await submitAuthorization();
    expect(container.querySelector('dialog[open] [role=alert]')?.textContent).toContain('rejected the key');
    expect(container.querySelectorAll('.pending-device-card')).toHaveLength(1);
    expect(container.querySelector('.settings-connection')?.textContent).toContain('1 light connected');
  });
});
