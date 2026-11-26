import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Adapter, DiscoveryStatus, Light, LightChange, PendingDevice, TuyaAuthorizationInput } from './types';
import { getNativeBridgeOrigin, nativeBridgeRequest } from './native-bridge';

export const DIRECT_WIFI_ORIGIN = 'luma-local://wifi';
export interface DirectInventory { lights: Light[]; pendingDevices: PendingDevice[]; discovery: DiscoveryStatus }
interface DirectLightsPlugin {
  inventory(input: { discover: boolean; savedOnly?: boolean; allowDiscovery?: boolean }): Promise<DirectInventory>;
  update(input: { id: string; change: LightChange }): Promise<{ light: Light }>;
  authorize(input: { id: string; input: TuyaAuthorizationInput }): Promise<DirectInventory>;
  deviceKey(input: { id: string }): Promise<{ localKey: string | null }>;
  copyKey(input: { localKey: string }): Promise<void>;
  setSessionActive?(input: { active: boolean }): Promise<void>;
}
let plugin: DirectLightsPlugin | undefined;
export function supportsDirectLights() {
  return Capacitor.isNativePlatform() && Boolean(Capacitor.isPluginAvailable?.('LumaLAN'));
}
function nativeLights() {
  if (!supportsDirectLights()) throw new Error('Install the latest Luma iPhone build to control lights directly over Wi-Fi.');
  return plugin ??= registerPlugin<DirectLightsPlugin>('LumaLAN');
}
export async function getDirectDeviceKey(id: string) {
  const { localKey } = await nativeLights().deviceKey({ id });
  if (localKey || !getNativeBridgeOrigin()) return localKey;
  // The saved home-server address is retained when choosing direct Wi-Fi.
  // Export requires the same owner identity as device authorization.
  return (await nativeBridgeRequest<{ localKey: string }>(`devices/${encodeURIComponent(id)}/local-key`, 'GET', undefined, 8000)).localKey;
}
export async function copyDeviceKey(localKey: string) {
  if (supportsDirectLights()) await nativeLights().copyKey({ localKey });
  else await navigator.clipboard.writeText(localKey);
}

export class DirectLightsAdapter implements Adapter {
  private lights: Light[] = [];
  private pendingDevices: PendingDevice[] = [];
  private discovery?: DiscoveryStatus;
  private listeners = new Set<(lights: Light[]) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private offline = false;
  private revision = 0;
  private refreshing = false;
  constructor(private onDisconnect: () => void, private onReconnect: () => void = () => {}) {}
  getPendingDevices() { return this.pendingDevices; }
  getDiscovery() { return this.discovery; }
  private emit() { this.listeners.forEach(listener => listener(this.lights)); }
  private accept(value: DirectInventory) {
    this.lights = value.lights; this.pendingDevices = value.pendingDevices; this.discovery = value.discovery;
    this.emit();
  }
  private setOffline(offline: boolean) {
    if (this.offline === offline) return;
    this.offline = offline;
    if (offline) this.onDisconnect(); else this.onReconnect();
  }
  private resumed = () => {
    clearTimeout(this.timer);
    if (document.visibilityState !== 'hidden' && !this.stopped) void this.refresh(false);
  };
  async connect() {
    const lights = nativeLights();
    const activating = lights.setSessionActive?.({ active: true });
    if (activating) await activating.catch(() => undefined);
    if (this.stopped) return [];
    const saved = await lights.inventory({ discover: false, savedOnly: true });
    if (this.stopped) return [];
    this.accept(saved);
    const value = await nativeLights().inventory(saved.lights.length ? { discover: false, allowDiscovery: false } : { discover: true });
    if (this.stopped) return [];
    this.accept(value);
    this.setOffline(!value.discovery.networkConnected);
    document.addEventListener('visibilitychange', this.resumed);
    this.schedule();
    return this.lights;
  }
  private schedule() {
    clearTimeout(this.timer);
    if (!this.stopped && document.visibilityState !== 'hidden') this.timer = setTimeout(() => void this.refresh(), 4000);
  }
  private async refresh(allowDiscovery = true) {
    if (this.refreshing || this.stopped) return;
    this.refreshing = true;
    const revision = this.revision;
    try {
      const value = await nativeLights().inventory(allowDiscovery ? { discover: false } : { discover: false, allowDiscovery: false });
      if (this.stopped || revision !== this.revision) return;
      this.accept(value);
      this.setOffline(!value.discovery.networkConnected);
    } catch {
      if (!this.stopped && revision === this.revision) {
        this.lights = this.lights.map(light => ({ ...light, available: false })); this.emit();
        this.setOffline(true);
      }
    } finally { this.refreshing = false; this.schedule(); }
  }
  async scan() {
    const revision = ++this.revision;
    const value = await nativeLights().inventory({ discover: true });
    if (!this.stopped && revision === this.revision) {
      this.revision++;
      this.accept(value);
      this.setOffline(!value.discovery.networkConnected);
    }
    return value.discovery;
  }
  async authorize(id: string, input: TuyaAuthorizationInput) {
    const revision = ++this.revision;
    const value = await nativeLights().authorize({ id, input });
    if (!this.stopped && revision === this.revision) {
      this.revision++;
      this.accept(value);
    }
  }
  async update(id: string, change: LightChange) {
    this.revision++;
    try {
      const { light } = await nativeLights().update({ id, change });
      if (this.stopped) return;
      this.revision++;
      this.lights = this.lights.map(value => value.id === id ? light : value); this.emit();
    } catch (error) {
      if (this.stopped) throw error;
      this.revision++;
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'unconfirmed') throw error;
      this.lights = this.lights.map(value => value.id === id ? { ...value, available: false } : value);
      this.emit();
      throw error;
    }
  }
  subscribe(listener: (lights: Light[]) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  disconnect() {
    if (this.stopped) return;
    this.stopped = true; this.revision++; clearTimeout(this.timer);
    void plugin?.setSessionActive?.({ active: false }).catch(() => undefined);
    document.removeEventListener('visibilitychange', this.resumed); this.listeners.clear();
  }
}
