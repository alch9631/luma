// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { initialLights } from '../src/lib/demo';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let lights = structuredClone(initialLights);
let release: (() => void) | undefined;
let holdCommand = false;
const json = (data: unknown) => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => data });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  lights = structuredClone(initialLights); release = undefined; holdCommand = false;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.stubGlobal('fetch', vi.fn(async (input, options) => {
    const path = String(input);
    if (path.endsWith('/status')) return json({ provider: 'wiz-local', paired: true, localMac: true, phoneUrls: [], lights: lights.length });
    if (path.endsWith('/lights')) return json({ lights });
    if (options?.method === 'PATCH') {
      if (holdCommand) await new Promise<void>(resolve => { release = resolve; });
      const id = decodeURIComponent(path.split('/').pop()!);
      lights = lights.map(light => light.id === id ? { ...light, ...JSON.parse(options.body) } : light);
      return json({ light: lights.find(light => light.id === id) });
    }
    throw new Error(`Unexpected request: ${path}`);
  }));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function render() { await act(async () => { root.render(<App />); await flush(); }); }
async function click(element: Element | null) { await act(async () => { (element as HTMLButtonElement).click(); await flush(); }); }
async function type(input: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
}

describe('minimal panel regressions', () => {
  it('removes favorites and keeps setup out of the everyday light controls', async () => {
    await render();
    for (const selector of ['.mobile-nav', '.desktop-nav']) {
      expect([...container.querySelectorAll(`${selector} button`)].map(button => button.textContent)).toEqual(['Home', 'Rooms', 'Scenes', 'Settings']);
    }
    expect(container.querySelector('.device-setup')).toBeNull();
    await click(container.querySelector('.light-details'));
    expect(container.querySelector('dialog')?.textContent).not.toMatch(/favorite|Device information/i);
    await click(container.querySelector('[aria-label="Close dialog"]'));
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Settings')!);
    expect(container.querySelector('.settings-connection')?.textContent).toContain('8 lights connected');
    expect(container.querySelector('.network-discovery')).not.toBeNull();
    expect(container.textContent).not.toMatch(/Explore the demo|Add to your home screen|Model-specific setup|Preferences/);
    await click(container.querySelector('.settings-connection button'));
    expect(container.querySelector('.other-connections')?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('.demo-option')).toBeNull();
  });
  it('keeps scenes and room filters in their own tabs', async () => {
    await render();
    expect(container.querySelector('.app-shell.home-screen')).not.toBeNull();
    expect(container.querySelector('.scenes-section')).toBeNull();
    expect(container.querySelector('.room-tabs')).toBeNull();
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Scenes')!);
    expect(container.querySelectorAll('.scene-card')).toHaveLength(4);
    expect(container.querySelector('.home-screen')).toBeNull();
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Rooms')!);
    expect(container.querySelector('.room-tabs')).not.toBeNull();
  });
  it('lets the home power action turn all available lamps on when they are off', async () => {
    lights = lights.map(light => ({ ...light, on: false }));
    await render();
    const button = container.querySelector('.home-controls button') as HTMLButtonElement;
    expect(button.textContent).toBe('All on');
    expect(button.disabled).toBe(false);
    await click(button);
    expect(lights.every(light => light.on)).toBe(true);
    expect(button.textContent).toBe('All off');
  });
  it('shows all lights when the selected room is renamed out of existence', async () => {
    lights = [lights[0]];
    await render();
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Rooms')!);
    await click([...container.querySelectorAll('.room-tabs button')].find(button => button.textContent?.startsWith('Living room'))!);
    await click(container.querySelector('.light-details'));
    await click([...container.querySelectorAll('.detail-bottom button')].find(button => button.textContent?.includes('Edit details'))!);
    await type(container.querySelectorAll('.rename-form input')[1] as HTMLInputElement, 'Study');
    await act(async () => container.querySelector('.rename-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await click(container.querySelector('[aria-label="Close dialog"]'));
    expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    expect(container.querySelector('.room-tabs .selected')?.textContent).toBe('All rooms1');
  });
  it('keeps bulk room commands scoped when a room is named All rooms', async () => {
    lights = [{ ...lights[0], room: 'All rooms', on: false }, { ...lights[1], room: 'Bedroom', on: false }];
    await render();
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Rooms')!);
    await click([...container.querySelectorAll('.room-tabs button')].find(button => button.textContent?.startsWith('All rooms (room)'))!);
    expect(container.querySelectorAll('.light-card')).toHaveLength(1);
    await click(container.querySelector('.lights-toolbar > button'));
    expect(lights.map(light => light.on)).toEqual([true, false]);
  });
  it('reports which portion of a saved scene could be applied', async () => {
    lights = lights.slice(0, 2).map(light => ({ ...light, on: true }));
    const scene = { id: 'both-off', name: 'Both lamps off', icon: 'moon', snapshot: lights.map(({ id }) => ({ id, change: { on: false } })) };
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'luma.scenes' ? JSON.stringify([scene]) : null, setItem: vi.fn() });
    lights[1].available = false;
    await render();
    await click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Scenes')!);
    const button = [...container.querySelectorAll('.scene-card')].find(button => button.textContent === scene.name)!;
    await click(button);
    expect(lights.map(light => light.on)).toEqual([false, true]);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[role=alert]')?.textContent).toContain('1 of 2 lights updated. 1 could not be reached.');
  });
  it('keeps the power switch responsive and sends only the latest queued state', async () => {
    await render(); holdCommand = true;
    const toggle = container.querySelector('.light-card [role=switch]') as HTMLButtonElement;
    await click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => { toggle.click(); toggle.click(); toggle.click(); await flush(); });
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
    holdCommand = false;
    await act(async () => { release!(); await flush(); });
    const commands = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH');
    expect(commands.map(([, options]) => JSON.parse(options!.body as string))).toEqual([{ on: false }, { on: true }]);
    expect(lights[0].on).toBe(true);
  });
  it('keeps an explicit demo choice when the initial connection probe finishes later', async () => {
    let finishProbe!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { finishProbe = resolve; }));
    await render();
    await click(container.querySelector('.connection-status'));
    await click(container.querySelector('.demo-option'));
    expect(container.querySelector('.connection-status')?.textContent).toBe('Demo mode');
    await act(async () => {
      finishProbe(json({ provider: 'wiz-local', paired: true, localMac: true, phoneUrls: [], lights: 8 }) as unknown as Response);
      await flush();
    });
    expect(container.querySelector('.connection-status')?.textContent).toBe('Demo mode');
    expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).endsWith('/lights'))).toBe(false);
  });
  it('reports an initial inventory failure instead of leaving the panel connecting', async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, options) => {
      if (String(input).endsWith('/lights')) throw new Error('Inventory is unreachable');
      return original(input, options);
    });
    await render();
    expect(container.querySelector('.connection-status')?.textContent).toBe('Disconnected');
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Inventory is unreachable');
  });

  it('excludes on/off-only bulbs from the brightness average', async () => {
    lights = [{ ...lights[0], brightness: 20 }, { ...lights[1], brightness: 100, supportsBrightness: false }];
    await render();
    expect(container.querySelector('.home-brightness .brightness-value')?.textContent).toBe('20%');
    expect((container.querySelector('#home-brightness') as HTMLInputElement).value).toBe('20');
  });

  it('keeps the latest color or white choice while a lamp is still responding', async () => {
    await render(); holdCommand = true;
    await click(container.querySelector('.light-details'));
    const red = container.querySelector('[aria-label="Set Pendant light color red"]') as HTMLButtonElement;
    const blue = container.querySelector('[aria-label="Set Pendant light color blue"]') as HTMLButtonElement;
    const cool = container.querySelector('.white-presets button:last-child') as HTMLButtonElement;
    await click(red);
    expect(blue.disabled).toBe(false);
    await click(blue);
    await click(cool);
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
    holdCommand = false;
    await act(async () => { release!(); await flush(); await flush(); });
    const commands = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH');
    expect(commands).toHaveLength(2);
    expect(JSON.parse(commands[1][1]!.body as string)).toMatchObject({ mode: 'temperature', temperature: 6500 });
    expect(container.querySelector('.white-presets button[aria-pressed=true]')?.textContent).toContain('Cool');
  });

  it('does not undo a pending brightness change when choosing a color', async () => {
    lights = [{ ...lights[0], brightness: 35, on: true }];
    await render();
    await click(container.querySelector('.light-details'));
    holdCommand = true;
    const brightness = container.querySelector('dialog input[aria-label$="detail brightness"]') as HTMLInputElement;
    await type(brightness, '90');
    await act(async () => brightness.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true })));
    await click(container.querySelector('.color-swatch'));
    holdCommand = false;
    await act(async () => { release!(); await flush(); await flush(); });
    expect(lights[0]).toMatchObject({ mode: 'color', brightness: 90 });
    expect(brightness.value).toBe('90');
  });

  it('discards queued color changes when the panel unmounts', async () => {
    await render(); holdCommand = true;
    await click(container.querySelector('.light-details'));
    await click(container.querySelector('[aria-label="Set Pendant light color red"]'));
    await click(container.querySelector('[aria-label="Set Pendant light color blue"]'));
    await act(async () => root.unmount());
    holdCommand = false;
    await act(async () => { release!(); await flush(); });
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(1);
    root = createRoot(container);
  });

  it('waits for the last color, then restores it from a saved scene after reload', async () => {
    lights = [{ ...lights[0], on: true, brightness: 35 }, { ...lights[1], on: true, supportsBrightness: false, supportsColor: false, supportsTemperature: false }];
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
    await render();
    await click(container.querySelector('.light-details'));
    holdCommand = true;
    await click(container.querySelector('[aria-label="Set Pendant light color red"]'));
    await click(container.querySelector('[aria-label="Set Pendant light color blue"]'));
    expect(container.querySelector('.color-swatch[aria-pressed=true]')?.getAttribute('aria-label')).toContain('blue');
    await click(container.querySelector('[aria-label="Close dialog"]'));
    const openScenes = () => click([...container.querySelectorAll('.desktop-nav button')].find(button => button.textContent === 'Scenes')!);
    await openScenes();
    await click(container.querySelector('.page-heading button'));
    await type(container.querySelector('dialog input')!, 'Blue evening');
    const save = container.querySelector('dialog button[type=submit]') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(stored.has('luma.scenes')).toBe(false);
    holdCommand = false;
    await act(async () => { release!(); await flush(); });
    await click(save);
    const [scene] = JSON.parse(stored.get('luma.scenes')!);
    expect(scene.snapshot).toEqual([
      { id: lights[0].id, change: { on: true, brightness: 35, color: '#0000ff', mode: 'color' } },
      { id: lights[1].id, change: { on: true } },
    ]);
    await act(async () => root.unmount());
    root = createRoot(container);
    lights = lights.map(light => ({ ...light, on: false, brightness: 90, mode: 'temperature' }));
    await render();
    await openScenes();
    await click([...container.querySelectorAll('.scene-card')].find(button => button.textContent === 'Blue evening')!);
    expect(lights[0]).toMatchObject({ on: true, brightness: 35, color: '#0000ff', mode: 'color' });
    expect(lights[1]).toMatchObject({ on: true, brightness: 90, mode: 'temperature' });
  });

});
