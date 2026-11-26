import type { Adapter, Brand, Light, LightChange } from './types';
export interface HAState { entity_id: string; state: string; attributes: Record<string, unknown> }
interface EntityEntry { entity_id: string; area_id?: string | null; device_id?: string | null }
interface DeviceEntry { id: string; area_id?: string | null; manufacturer?: string; name?: string }
interface AreaEntry { area_id: string; name: string }
export function websocketUrl(input: string) {
  const url = new URL(input);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Enter a Home Assistant HTTP or HTTPS address without credentials or query parameters.');
  url.protocol = ['https:', 'wss:'].includes(url.protocol) ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/api\/websocket\/?$/, '').replace(/\/$/, '')}/api/websocket`;
  return url.toString();
}
export function rgbToHex(rgb: number[]) { return `#${rgb.map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`; }
export function hexToRgb(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('Choose a valid color.');
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
}
export function toLight(state: HAState, room = 'Home', manufacturer = ''): Light {
  const a = state.attributes;
  const modes = Array.isArray(a.supported_color_modes) ? a.supported_color_modes as string[] : [];
  const manufacturerHint = `${manufacturer} ${String(a.friendly_name || '')}`;
  const brand: Brand = /wiz/i.test(manufacturerHint) ? 'WiZ' : /fitop/i.test(manufacturerHint) ? 'Fitop' : 'Other';
  return {
    id: state.entity_id, name: String(a.friendly_name || state.entity_id.replace(/^light\./, '').replaceAll('_', ' ')), room, brand,
    on: state.state === 'on', available: !['unavailable', 'unknown'].includes(state.state),
    brightness: typeof a.brightness === 'number' ? Math.max(1, Math.round(a.brightness / 255 * 100)) : 100,
    color: Array.isArray(a.rgb_color) && a.rgb_color.length === 3 ? rgbToHex(a.rgb_color as number[]) : '#ffc47c',
    temperature: typeof a.color_temp_kelvin === 'number' ? a.color_temp_kelvin : typeof a.color_temp === 'number' && a.color_temp > 0 ? Math.round(1_000_000 / a.color_temp) : 2700,
    minKelvin: Number(a.min_color_temp_kelvin) || 2200, maxKelvin: Number(a.max_color_temp_kelvin) || 6500,
    supportsBrightness: modes.some(mode => !['onoff', 'unknown'].includes(mode)),
    supportsColor: modes.some(mode => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(mode)),
    supportsTemperature: modes.includes('color_temp'),
    mode: ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(String(a.color_mode)) ? 'color' : 'temperature',
  };
}
export function lightService(change: LightChange, light: Light) {
  if (change.on === false) return { domain: 'light', service: 'turn_off', service_data: {}, target: { entity_id: light.id } };
  const data: Record<string, unknown> = {};
  if (change.brightness !== undefined && light.supportsBrightness) data.brightness_pct = Math.max(1, Math.min(100, Math.round(change.brightness)));
  if (change.mode === 'color' && change.color && light.supportsColor) data.rgb_color = hexToRgb(change.color);
  else if (change.temperature !== undefined && light.supportsTemperature) data.color_temp_kelvin = Math.round(Math.max(light.minKelvin, Math.min(light.maxKelvin, change.temperature)));
  return { domain: 'light', service: 'turn_on', service_data: data, target: { entity_id: light.id } };
}
export class HomeAssistantAdapter implements Adapter {
  private socket?: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private states: HAState[] = [];
  private entities: EntityEntry[] = [];
  private devices: DeviceEntry[] = [];
  private areas: AreaEntry[] = [];
  private listeners = new Set<(lights: Light[]) => void>();
  private closedIntentionally = false;
  constructor(private address: string, private token: string, private onDisconnect: () => void) {}
  private lights() {
    return this.states.filter(state => state.entity_id.startsWith('light.')).map(state => {
      const entity = this.entities.find(item => item.entity_id === state.entity_id);
      const device = this.devices.find(item => item.id === entity?.device_id);
      const area = this.areas.find(item => item.area_id === (entity?.area_id || device?.area_id));
      return toLight(state, area?.name || 'Home', device?.manufacturer);
    });
  }
  private request(type: string, extra: Record<string, unknown> = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.socket?.readyState !== WebSocket.OPEN) { reject(new Error('Connection lost. Reconnect to control your lights.')); return; }
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Home Assistant took too long to respond.')); }, 12000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, type, ...extra }));
    });
  }
  async connect(): Promise<Light[]> {
    const address = websocketUrl(this.address);
    if (location.protocol === 'https:' && address.startsWith('ws:')) throw new Error('This page uses HTTPS. Use an HTTPS Home Assistant address, or run the panel locally on HTTP for a local connection.');
    await new Promise<void>((resolve, reject) => {
      let authenticated = false;
      const timeout = setTimeout(() => { reject(new Error('Could not reach Home Assistant. Check the address and network.')); this.disconnect(); }, 12000);
      this.socket = new WebSocket(address);
      this.socket.onmessage = event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === 'auth_required') this.socket?.send(JSON.stringify({ type: 'auth', access_token: this.token }));
        if (message.type === 'auth_ok') { authenticated = true; clearTimeout(timeout); this.token = ''; resolve(); }
        if (message.type === 'auth_invalid') { clearTimeout(timeout); reject(new Error('The access token was rejected. Create a new token in your Home Assistant profile.')); this.disconnect(); }
        if (message.type === 'result') {
          const pending = this.pending.get(message.id);
          if (pending) { clearTimeout(pending.timer); this.pending.delete(message.id); if (message.success) pending.resolve(message.result); else pending.reject(new Error(message.error?.message || 'Home Assistant could not complete this action.')); }
        }
        if (message.type === 'event' && message.event?.event_type === 'state_changed') {
          const state = message.event.data?.new_state as HAState | null;
          const id = message.event.data?.entity_id as string | undefined;
          if (id?.startsWith('light.')) {
            this.states = this.states.filter(item => item.entity_id !== id);
            if (state) this.states.push(state);
            this.listeners.forEach(listener => listener(this.lights()));
          }
        }
      };
      this.socket.onerror = () => { if (!authenticated) { clearTimeout(timeout); reject(new Error('Could not connect. Check the address, certificate, and network.')); } };
      this.socket.onclose = () => {
        clearTimeout(timeout);
        if (!authenticated) reject(new Error('Home Assistant closed the connection. Check your address and token.'));
        this.pending.forEach(item => { clearTimeout(item.timer); item.reject(new Error('Connection lost. Reconnect to control your lights.')); });
        this.pending.clear();
        if (!this.closedIntentionally && authenticated) this.onDisconnect();
      };
    });
    // Subscribe before fetching the initial state so changes during setup are observed.
    await this.request('subscribe_events', { event_type: 'state_changed' });
    const [states, entities, devices, areas] = await Promise.all([
      this.request('get_states'),
      this.request('config/entity_registry/list').catch(() => []),
      this.request('config/device_registry/list').catch(() => []),
      this.request('config/area_registry/list').catch(() => []),
    ]);
    this.states = states as HAState[]; this.entities = entities as EntityEntry[]; this.devices = devices as DeviceEntry[]; this.areas = areas as AreaEntry[];
    return this.lights();
  }
  async update(id: string, change: LightChange) {
    const light = this.lights().find(item => item.id === id);
    if (!light?.available) throw new Error('This light is unavailable. Check its power and network.');
    await this.request('call_service', lightService(change, light));
  }
  subscribe(callback: (lights: Light[]) => void) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  disconnect() { this.closedIntentionally = true; this.token = ''; this.socket?.close(); this.listeners.clear(); }
}
