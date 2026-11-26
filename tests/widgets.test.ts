import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleStatus, Light } from '../src/lib/types';

const { native, plugin } = vi.hoisted(() => ({
  native: { enabled: true },
  plugin: { configure: vi.fn(), synchronize: vi.fn(), clear: vi.fn() },
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.enabled, isPluginAvailable: () => native.enabled },
  registerPlugin: () => plugin,
}));
const lamp = { id: 'wiz.desk', name: 'Desk', room: 'Office', on: false, available: true } as Light;
const google = { authorized: true, targets: [{ id: 'tuya.fitop', name: 'A60', displayName: 'My Fitop', language: 'en-US' }] } as GoogleStatus;
const origin = 'http://192.168.1.20:5174';
beforeEach(() => {
  vi.resetModules(); native.enabled = true;
  plugin.configure.mockReset().mockResolvedValue(undefined);
  plugin.synchronize.mockReset().mockResolvedValue({ lightCount: 1 });
  plugin.clear.mockReset().mockResolvedValue(undefined);
});
describe('native widget synchronization', () => {
  it('syncs only display data and includes Google lights with unknown power state', async () => {
    const widgets = await import('../src/lib/widgets');
    await widgets.configureHomeWidgets(origin);
    await widgets.synchronizeHomeWidgets(origin, [lamp], google);
    expect(plugin.synchronize).toHaveBeenCalledWith({ origin, lights: [
      { id: lamp.id, source: 'local', name: 'Desk', room: 'Office', on: false, available: true },
      { id: 'tuya.fitop', source: 'google', name: 'My Fitop', room: 'Google Home', on: null, available: true },
    ] });
    expect(JSON.stringify(plugin.synchronize.mock.calls)).not.toMatch(/cookie|token|password|session/i);
  });
  it('disables Google controls when account authorization is missing', async () => {
    const { widgetLights } = await import('../src/lib/widgets');
    expect(widgetLights([], { ...google, authorized: false })[0]).toMatchObject({ on: null, available: false });
  });
  it('drops a queued update when the user chooses demo or clears the connection', async () => {
    let finish!: () => void;
    plugin.configure.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const widgets = await import('../src/lib/widgets');
    const configure = widgets.configureHomeWidgets(origin);
    await Promise.resolve(); await Promise.resolve();
    const sync = widgets.synchronizeHomeWidgets(origin, [lamp]);
    const clear = widgets.clearHomeWidgets();
    finish(); await Promise.all([configure, sync, clear]);
    expect(plugin.synchronize).not.toHaveBeenCalled();
    expect(plugin.clear).toHaveBeenCalledTimes(1);
  });
  it('does not let the previous home synchronize into a newly selected connection', async () => {
    const widgets = await import('../src/lib/widgets');
    await widgets.configureHomeWidgets(origin);
    await widgets.configureHomeWidgets('https://new.example.ts.net');
    await widgets.synchronizeHomeWidgets(origin, [lamp]);
    expect(plugin.synchronize).not.toHaveBeenCalled();
  });
  it('does not invoke native features on the browser panel', async () => {
    native.enabled = false;
    const widgets = await import('../src/lib/widgets');
    await widgets.configureHomeWidgets(origin); await widgets.synchronizeHomeWidgets(origin, [lamp]); await widgets.clearHomeWidgets();
    expect(plugin.configure).not.toHaveBeenCalled(); expect(plugin.synchronize).not.toHaveBeenCalled(); expect(plugin.clear).not.toHaveBeenCalled();
  });
});
