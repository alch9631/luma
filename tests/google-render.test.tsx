// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { GoogleConnection } from '../src/components/GoogleConnection';

const id = 'tuya.testdevice12345', name = 'A60 Smart Bulb RGBCW WiFi';
const target = { id, name, displayName: name, language: 'en-US' as const };
const localLight = { id: 'wiz.112233445566', name: 'WiZ lamp', room: 'Home', brand: 'WiZ', on: false, brightness: 20, color: '#ff4500', temperature: 2700, available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'color' };
const pending = { id, name: 'Tuya device', ecosystem: 'Tuya', ip: '192.168.1.30', mac: '', deviceId: 'testdevice12345', productId: 'product123456789', protocol: '3.4', port: 6668, status: 'needs_key', currentState: null, reachable: true };
let google = { configured: false, authorized: false, signInPending: false, error: null, targets: [target] };
let localMac = true, commandError = '';
let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
const json = (body: unknown, ok = true) => ({ ok, headers: { get: () => 'application/json' }, json: async () => body });
async function flush() { await new Promise(resolve => setTimeout(resolve, 0)); }
async function renderApp() { await act(async () => { root.render(<StrictMode><App /></StrictMode>); await flush(); }); }
async function click(button: Element | null) { await act(async () => { (button as HTMLButtonElement).click(); await flush(); }); }
async function openSetup() { await click(container.querySelector('.google-command-card .button')); }
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  google = { configured: false, authorized: false, signInPending: false, error: null, targets: [target] }; localMac = true; commandError = '';
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    const path = String(input);
    if (path === '/api/local/status') return json({ provider: 'wiz-local', paired: true, localMac, canAuthorize: true, authMethod: localMac ? 'local' : 'tailscale-account', access: localMac ? 'local' : 'tailscale', phoneUrls: [], lights: 1 });
    if (path === '/api/local/lights') return json({ lights: [localLight], pendingDevices: google.targets.length ? [] : [pending], google });
    if (path === '/api/local/google/client') { google = { ...google, configured: true }; return json(google); }
    if (path === '/api/local/google/authorize') { google.signInPending = true; return json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=123-test', expiresAt: Date.now() + 600000 }); }
    if (path.endsWith('/command')) return commandError ? json({ error: commandError }, false) : json({ submitted: true, stateKnown: false, message: '', audio: 'bXAz' });
    if (path === `/api/local/devices/${id}/google`) {
      if (options?.method === 'DELETE') google.targets = [];
      else { const data = JSON.parse(options.body); google.targets = [{ ...target, name: data.name, displayName: data.name, language: data.language }]; }
      return json({ google, pendingDevices: google.targets.length ? [] : [pending] });
    }
    throw new Error(`Unexpected request: ${path}`);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); window.history.replaceState({}, '', '/'); vi.unstubAllGlobals(); });

describe('Google commands in the actual Luma panel', () => {
  it('opens the Google setup directly from its panel link', async () => {
    window.history.replaceState({}, '', '/?setup=google'); await renderApp();
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Connect Google Home commands');
    expect((container.querySelector('#google-light-name') as HTMLInputElement).value).toBe(name);
  });
  it('shows the known bulb name and disables command buttons until account authorization', async () => {
    await renderApp(); const card = container.querySelector('.google-command-card');
    expect(card?.textContent).toContain(name); expect(card?.textContent).toContain('Google sign-in required');
    expect(card?.querySelector('[role=switch]')).toBeNull();
    expect((card?.querySelector('.google-power-actions button') as HTMLButtonElement).disabled).toBe(true);
    await openSetup(); expect(container.querySelector('dialog[open]')?.textContent).toContain('Desktop app');
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Google Assistant API');
  });
  it('uploads client configuration without browser storage and offers real Google sign-in', async () => {
    await renderApp(); await openSetup();
    const document = { installed: { client_id: '123-client.apps.googleusercontent.com', client_secret: 'private-test-secret' } };
    await act(async () => {
      const input = container.querySelector('input[type=file]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { configurable: true, value: [{ size: 250, text: async () => JSON.stringify(document) }] });
      input.dispatchEvent(new Event('change', { bubbles: true })); await flush();
    });
    expect(fetch).toHaveBeenCalledWith('/api/local/google/client', expect.objectContaining({ method: 'POST', body: JSON.stringify(document) }));
    const button = [...container.querySelectorAll('button')].find(button => button.textContent?.includes('Start Google sign-in'));
    await click(button!);
    expect(container.querySelector('a[href^="https://accounts.google.com/"]')?.textContent).toContain('Continue to Google');
    expect(container.textContent).not.toContain('private-test-secret');
    expect(localStorage.setItem).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('private-test-secret'));
  });
  it('directs iPhone/Tailscale setup to the Mac instead of starting a broken loopback redirect', async () => {
    google.configured = true; localMac = false; await renderApp(); await openSetup();
    expect(container.querySelector('dialog[open] a[href="http://localhost:5174/"]')).not.toBeNull();
    expect([...container.querySelectorAll('button')].some(button => button.textContent?.includes('Start Google sign-in'))).toBe(false);
  });
  it('sends the chosen action without fabricating current power or brightness', async () => {
    google.configured = true; google.authorized = true; await renderApp();
    await click(container.querySelector('.google-power-actions button'));
    expect(fetch).toHaveBeenCalledWith(`/api/local/google/lights/${id}/command`, expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'on' }) }));
    expect(container.querySelector('.google-command-result')?.textContent).toContain('Command submitted to Google');
    expect(container.querySelector('.google-command-card audio')?.getAttribute('src')).toBe('data:audio/mpeg;base64,bXAz');
    expect(container.querySelector('.google-command-card')?.textContent).toContain('Live state unavailable');
    expect(container.querySelector('.google-command-card [role=switch]')).toBeNull();
    expect(container.querySelector('.page-subtitle')?.textContent).toContain('0 on · 1 light · 1 through Google');
  });
  it('keeps Google errors visible without changing the local bulb’s state', async () => {
    google.configured = true; google.authorized = true; commandError = 'Google did not complete this request.';
    await renderApp(); await click(container.querySelector('.google-power-actions button'));
    expect(container.querySelector('.google-command-card [role=alert]')?.textContent).toContain('did not complete');
    expect(container.querySelector('.light-card [role=switch]')?.getAttribute('aria-checked')).toBe('false');
  });
  it('opens Google setup directly from a detected pending device', async () => {
    google.targets = []; await renderApp(); await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Settings')!); await click(container.querySelector('.pending-device-card'));
    const button = [...container.querySelectorAll('button')].find(button => button.textContent === 'Connect through Google');
    await click(button!);
    expect(container.querySelector('dialog[open]')?.textContent).toContain('Connect Google Home commands');
    expect(container.querySelector('#google-light-name')).not.toBeNull();
  });
  it('preserves a name being edited when regular polling supplies an equivalent target list', async () => {
    const onChanged = async () => {};
    const view = value => <GoogleConnection google={value} localMac canConfigure deviceId={id} onChanged={onChanged} />;
    await act(async () => root.render(view(google)));
    await act(async () => {
      const input = container.querySelector('#google-light-name') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Edited bulb name');
      input.dispatchEvent(new Event('input', { bubbles: true })); await flush();
    });
    await act(async () => root.render(view({ ...google, targets: [{ ...target }] })));
    expect((container.querySelector('#google-light-name') as HTMLInputElement).value).toBe('Edited bulb name');
  });
});
