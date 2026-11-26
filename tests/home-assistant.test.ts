import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeAssistantAdapter, hexToRgb, lightService, rgbToHex, toLight, websocketUrl } from '../src/lib/home-assistant';
import type { HAState } from '../src/lib/home-assistant';
import { DemoAdapter } from '../src/lib/demo';

const sample: HAState = { entity_id: 'light.floor', state: 'on', attributes: { friendly_name: 'Floor lamp', brightness: 128, supported_color_modes: ['color_temp', 'rgb'], color_mode: 'color_temp', color_temp_kelvin: 2700, min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500 } };
class MockSocket {
  static OPEN = 1;
  static last: MockSocket;
  readyState = 1;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  sent: Record<string, unknown>[] = [];
  constructor(public url: string) { MockSocket.last = this; queueMicrotask(() => this.emit({ type: 'auth_required' })); }
  emit(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  send(raw: string) {
    const message = JSON.parse(raw); this.sent.push(message);
    queueMicrotask(() => {
      if (message.type === 'auth') { this.emit({ type: message.access_token === 'bad' ? 'auth_invalid' : 'auth_ok' }); return; }
      const results: Record<string, unknown> = {
        get_states: [sample],
        'config/entity_registry/list': [{ entity_id: sample.entity_id, device_id: 'device1' }],
        'config/device_registry/list': [{ id: 'device1', manufacturer: 'WiZ', area_id: 'living' }],
        'config/area_registry/list': [{ area_id: 'living', name: 'Living room' }],
      };
      this.emit({ id: message.id, type: 'result', success: true, result: results[message.type] ?? null });
    });
  }
  close() { this.readyState = 3; this.onclose?.(); }
}
beforeEach(() => {
  vi.stubGlobal('location', { protocol: 'http:' });
  vi.stubGlobal('WebSocket', MockSocket);
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('Home Assistant protocol and device capabilities', () => {
  it('normalizes endpoints without sending tokens in URLs', () => {
    expect(websocketUrl('http://homeassistant.local:8123/')).toBe('ws://homeassistant.local:8123/api/websocket');
    expect(websocketUrl('https://home.example/api/websocket')).toBe('wss://home.example/api/websocket');
    expect(() => websocketUrl('https://token@home.example')).toThrow();
    expect(() => websocketUrl('javascript:alert(1)')).toThrow();
    expect(() => websocketUrl('https://home.example/?token=x')).toThrow();
  });
  it('maps capabilities and unavailable state correctly', () => {
    const light = toLight(sample, 'Bedroom', 'WiZ');
    expect(light).toMatchObject({ room: 'Bedroom', brand: 'WiZ', on: true, brightness: 50, supportsBrightness: true, supportsColor: true, supportsTemperature: true });
    const unavailable = toLight({ ...sample, state: 'unavailable', attributes: { supported_color_modes: ['onoff'] } });
    expect(unavailable.available).toBe(false);
    expect(unavailable.supportsBrightness).toBe(false);
    expect(unavailable.supportsColor).toBe(false);
  });
  it('uses light services, clamps temperatures, and respects capabilities', () => {
    const light = toLight(sample);
    expect(lightService({ on: false, brightness: 50 }, light).service).toBe('turn_off');
    expect(lightService({ brightness: 120, temperature: 9000 }, light).service_data).toEqual({ brightness_pct: 100, color_temp_kelvin: 6500 });
    expect(lightService({ mode: 'color', color: '#ff8000' }, light).service_data).toEqual({ rgb_color: [255, 128, 0] });
    expect(lightService({ brightness: 10, temperature: 2500, color: '#ff8000', mode: 'color' }, { ...light, supportsBrightness: false, supportsColor: false, supportsTemperature: false }).service_data).toEqual({});
    expect(hexToRgb('#ae8fdf')).toEqual([174, 143, 223]);
    expect(rgbToHex([174, 143, 223])).toBe('#ae8fdf');
  });
  it('authenticates, loads rooms, subscribes to changes, and sends commands', async () => {
    const disconnected = vi.fn();
    const adapter = new HomeAssistantAdapter('http://home.local:8123', 'valid-token', disconnected);
    const lights = await adapter.connect();
    expect(lights[0]).toMatchObject({ id: 'light.floor', room: 'Living room', brand: 'WiZ' });
    const received = vi.fn(); adapter.subscribe(received);
    MockSocket.last.emit({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: sample.entity_id, new_state: { ...sample, state: 'off' } } } });
    expect(received.mock.calls[0][0][0].on).toBe(false);
    await adapter.update('light.floor', { brightness: 40 });
    expect(MockSocket.last.sent.at(-1)).toMatchObject({ type: 'call_service', domain: 'light', service: 'turn_on', target: { entity_id: 'light.floor' }, service_data: { brightness_pct: 40 } });
    MockSocket.last.emit({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: sample.entity_id, new_state: null } } });
    expect(received.mock.calls.at(-1)?.[0]).toEqual([]);
    adapter.disconnect(); expect(disconnected).not.toHaveBeenCalled();
  });
  it('rejects invalid credentials and mixed-content connections', async () => {
    const adapter = new HomeAssistantAdapter('http://home.local:8123', 'bad', vi.fn());
    await expect(adapter.connect()).rejects.toThrow('rejected');
    vi.stubGlobal('location', { protocol: 'https:' });
    const insecure = new HomeAssistantAdapter('http://home.local:8123', 'token', vi.fn());
    await expect(insecure.connect()).rejects.toThrow('HTTPS');
  });
  it('notifies the UI when a live connection drops', async () => {
    const disconnected = vi.fn();
    const adapter = new HomeAssistantAdapter('http://home.local:8123', 'token', disconnected);
    await adapter.connect(); MockSocket.last.close();
    expect(disconnected).toHaveBeenCalledOnce();
    await expect(adapter.update('light.floor', { on: true })).rejects.toThrow('Connection lost');
    adapter.disconnect();
  });
});

describe('demo isolation and persistence', () => {
  it('persists demo changes without a live connection', async () => {
    const first = new DemoAdapter(); const lights = await first.connect();
    await first.update(lights[0].id, { on: false, brightness: 22 });
    const second = new DemoAdapter();
    expect((await second.connect())[0]).toMatchObject({ on: false, brightness: 22 });
    expect(MockSocket.last?.sent.some(message => message.type === 'call_service') ?? false).toBe(false);
  });
  it('ignores malformed stored data', async () => {
    localStorage.setItem('luma.demo.lights.v1', 'broken');
    expect(await new DemoAdapter().connect()).toHaveLength(8);
  });
});
