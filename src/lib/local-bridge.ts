import type { Adapter, DiscoveryStatus, GoogleStatus, Light, LightChange, PendingDevice, TuyaAuthorizationInput, TuyaQrResult } from './types';
import { isNativeApp } from './platform';
import { getNativeBridgeOrigin, nativeBridgeRequest } from './native-bridge';
export interface LocalStatus { provider: 'wiz-local'; paired: boolean; localMac: boolean; phoneUrls: string[]; lights: number; access?: 'local' | 'lan' | 'tailscale'; authMethod?: 'tailscale-account' | 'local' | 'pairing-code' | 'required'; canAuthorize?: boolean }
export async function localRequest<T>(path: string, method = 'GET', body?: unknown, origin?: string): Promise<T> {
  const timeout = path.includes('/qr') ? 55000 : path.startsWith('google/') ? 45000 : path === 'discover' || path.endsWith('/authorize') ? 20000 : 12000;
  if (isNativeApp()) return nativeBridgeRequest<T>(path, method, body, timeout, origin);
  const response = await fetch(`/api/local/${path}`, { method, credentials: 'same-origin', cache: 'no-store', headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('The local bridge is not running. Open the local Luma panel on your home server.');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The local bridge could not complete this request.');
  return data as T;
}
export function expectsLocalBridge(hostname = globalThis.location?.hostname || '') {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.ts.net') || /^192\.168\./.test(hostname) || /^10\./.test(hostname) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(hostname);
}
export async function detectLocalBridge(origin = getNativeBridgeOrigin()): Promise<LocalStatus | null> {
  if (isNativeApp()) {
    if (!origin) return null;
    const data = await nativeBridgeRequest<LocalStatus>('status', 'GET', undefined, 8000, origin);
    if (data.provider !== 'wiz-local') throw new Error('This address is not a Luma home bridge. Check the address in Connections.');
    return data;
  }
  const expected = expectsLocalBridge();
  try {
    const response = await fetch('/api/local/status', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const data = await response.json();
      if (data.provider === 'wiz-local') return data as LocalStatus;
    }
    if (expected) throw new Error('The home bridge is not responding correctly. Check that Luma is running on your home server, then reconnect.');
    return null;
  } catch (error) {
    if (!expected) return null;
    throw new Error(error instanceof Error && error.message.startsWith('The home bridge') ? error.message : 'Could not reach your home bridge. Check Tailscale and keep the home server awake, then reconnect.');
  }
}
export class LocalBridgeAdapter implements Adapter {
  private lights: Light[] = [];
  private pendingDevices: PendingDevice[] = [];
  private discovery?: DiscoveryStatus;
  private google?: GoogleStatus;
  getPendingDevices() { return this.pendingDevices; }
  getDiscovery() { return this.discovery; }
  getGoogle() { return this.google; }
  private listeners = new Set<(lights: Light[]) => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private disconnected = false;
  private revision = 0;
  constructor(private onDisconnect: () => void, private onReconnect: () => void = () => {}, private origin = getNativeBridgeOrigin()) {}
  private request<T>(path: string, method?: string, body?: unknown) { return localRequest<T>(path, method, body, this.origin); }
  private emit() { this.listeners.forEach(listener => listener(this.lights)); }
  async connect() {
    const result = await this.request<{ lights: Light[]; pendingDevices?: PendingDevice[]; discovery?: DiscoveryStatus; google?: GoogleStatus }>('lights');
    if (!Array.isArray(result.lights)) throw new Error('The home server did not return its lights.');
    this.lights = result.lights; this.pendingDevices = result.pendingDevices || []; this.discovery = result.discovery; this.google = result.google;
    if (!this.stopped) this.schedule();
    return this.lights;
  }
  private schedule() {
    this.timer = setTimeout(async () => {
      if (this.stopped) return;
      const revision = this.revision;
      try {
        const data = await this.request<{ lights: Light[]; pendingDevices?: PendingDevice[]; discovery?: DiscoveryStatus; google?: GoogleStatus }>('lights');
        if (!this.stopped && revision === this.revision) {
          this.lights = data.lights; this.pendingDevices = data.pendingDevices || []; this.discovery = data.discovery; this.google = data.google; this.emit();
          if (this.disconnected) { this.disconnected = false; this.onReconnect(); }
        }
      } catch {
        if (!this.stopped && !this.disconnected && revision === this.revision) { this.disconnected = true; this.onDisconnect(); }
      } finally {
        // Only an explicit disconnect stops polling; temporary outages must recover.
        if (!this.stopped) this.schedule();
      }
    }, 4000);
  }
  async scan() {
    const revision = ++this.revision;
    const result = await this.request<{ lights: Light[]; pendingDevices?: PendingDevice[]; discovery?: DiscoveryStatus; google?: GoogleStatus }>('discover', 'POST', {});
    if (!this.stopped && revision === this.revision) {
      this.revision++;
      this.lights = result.lights; this.pendingDevices = result.pendingDevices || []; this.discovery = result.discovery; this.google = result.google; this.emit();
    }
    return result.discovery;
  }
  async reload() {
    const revision = ++this.revision;
    const result = await this.request<{ lights: Light[]; pendingDevices?: PendingDevice[]; discovery?: DiscoveryStatus; google?: GoogleStatus }>('lights');
    if (this.stopped || revision !== this.revision) return;
    this.revision++;
    this.lights = result.lights; this.pendingDevices = result.pendingDevices || []; this.discovery = result.discovery; this.google = result.google; this.emit();
  }
  async authorize(id: string, input: TuyaAuthorizationInput) {
    const revision = ++this.revision;
    const result = await this.request<{ lights: Light[]; pendingDevices: PendingDevice[] }>(`devices/${encodeURIComponent(id)}/authorize`, 'POST', input);
    if (this.stopped || revision !== this.revision) return;
    this.revision++;
    this.lights = result.lights; this.pendingDevices = result.pendingDevices; this.emit();
  }
  async checkQr(id: string, sessionId: string): Promise<TuyaQrResult> {
    const revision = this.revision;
    const result = await this.request<TuyaQrResult & { lights?: Light[]; pendingDevices?: PendingDevice[] }>(`devices/${encodeURIComponent(id)}/qr/${encodeURIComponent(sessionId)}`, 'POST');
    if (result.status === 'connected' && !this.stopped && revision === this.revision && result.lights && result.pendingDevices) {
      this.revision++; this.lights = result.lights; this.pendingDevices = result.pendingDevices; this.emit();
    }
    return { status: result.status };
  }
  async update(id: string, change: LightChange) {
    this.revision++;
    const result = await this.request<{ light: Light }>(`lights/${encodeURIComponent(id)}`, 'PATCH', change);
    if (this.stopped) return;
    // A read started during the write can still contain the pre-command state.
    this.revision++;
    this.lights = this.lights.map(light => light.id === id ? result.light : light); this.emit();
  }
  subscribe(callback: (lights: Light[]) => void) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  disconnect() { this.stopped = true; clearTimeout(this.timer); this.listeners.clear(); }
}
