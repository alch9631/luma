import type { Adapter, Light, LightChange, Scene } from './types';
const base = { available: true, supportsBrightness: true, supportsColor: true, supportsTemperature: true, minKelvin: 2200, maxKelvin: 6500, mode: 'temperature' as const, color: '#ffc47c', temperature: 2700 };
export const initialLights: Light[] = [
  { ...base, id: 'demo.living_pendant', name: 'Pendant light', room: 'Living room', brand: 'WiZ', on: true, brightness: 75 },
  { ...base, id: 'demo.living_floor', name: 'Floor lamp', room: 'Living room', brand: 'Fitop', on: true, brightness: 45 },
  { ...base, id: 'demo.living_strip', name: 'Shelf lighting', room: 'Living room', brand: 'WiZ', on: true, brightness: 60, color: '#e9a470', mode: 'color' },
  { ...base, id: 'demo.bedside_left', name: 'Bedside lamp', room: 'Bedroom', brand: 'Fitop', on: true, brightness: 35 },
  { ...base, id: 'demo.bedroom_ceiling', name: 'Ceiling light', room: 'Bedroom', brand: 'WiZ', on: false, brightness: 70 },
  { ...base, id: 'demo.kitchen_pendant', name: 'Kitchen pendant', room: 'Kitchen', brand: 'WiZ', on: true, brightness: 90, temperature: 4000 },
  { ...base, id: 'demo.kitchen_counter', name: 'Counter lighting', room: 'Kitchen', brand: 'Fitop', on: true, brightness: 80, temperature: 3500 },
  { ...base, id: 'demo.hall', name: 'Hallway light', room: 'Hallway', brand: 'Fitop', on: false, brightness: 65 },
];
export const builtInScenes: Scene[] = [
  { id: 'evening', name: 'Cozy evening', description: 'Warm & unwinding', icon: 'sunset', tone: 'peach', changes: { on: true, brightness: 45, temperature: 2700, mode: 'temperature' } },
  { id: 'focus', name: 'Time to focus', description: 'Clear & energizing', icon: 'sun', tone: 'sage', changes: { on: true, brightness: 95, temperature: 5000, mode: 'temperature' } },
  { id: 'movie', name: 'Movie night', description: 'Low & atmospheric', icon: 'sparkles', tone: 'lavender', changes: { on: true, brightness: 15, color: '#ae8fdf', mode: 'color' } },
  { id: 'night', name: 'Good night', description: 'Everything off', icon: 'moon', tone: 'sand', changes: { on: false } },
];
const STORAGE = 'luma.demo.lights.v1';
export class DemoAdapter implements Adapter {
  private lights: Light[];
  private listeners = new Set<(lights: Light[]) => void>();
  constructor() {
    this.lights = structuredClone(initialLights);
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
      if (Array.isArray(saved)) this.lights = this.lights.map(light => {
        const item = saved.find(value => value?.id === light.id);
        if (!item) return light;
        return { ...light, on: typeof item.on === 'boolean' ? item.on : light.on,
          brightness: typeof item.brightness === 'number' && item.brightness >= 1 && item.brightness <= 100 ? item.brightness : light.brightness,
          temperature: typeof item.temperature === 'number' && item.temperature >= 2200 && item.temperature <= 6500 ? item.temperature : light.temperature,
          color: typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : light.color,
          mode: item.mode === 'color' ? 'color' : 'temperature' };
      });
    } catch { /* A damaged browser cache falls back to the demo. */ }
  }
  async connect() { return structuredClone(this.lights); }
  async update(id: string, change: LightChange) {
    this.lights = this.lights.map(light => light.id === id ? { ...light, ...change } : light);
    try { localStorage.setItem(STORAGE, JSON.stringify(this.lights)); } catch { /* Controls still work with storage disabled. */ }
    this.listeners.forEach(listener => listener(structuredClone(this.lights)));
  }
  subscribe(callback: (lights: Light[]) => void) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  disconnect() { this.listeners.clear(); }
}
