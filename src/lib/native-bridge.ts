import { registerPlugin } from '@capacitor/core';
import { readStored, writeStored } from './storage';

interface NativeBridgePlugin {
  request(input: { origin: string; path: string; method: string; data?: unknown; timeout: number }): Promise<{
    status: number; contentType: string; data: Record<string, unknown> | null;
  }>;
}
let plugin: NativeBridgePlugin | undefined;
const addressKey = 'luma.native-bridge-origin';
const modeKey = 'luma.native-connection-mode';

export function getNativeConnectionMode(): 'wifi' | 'bridge' {
  const saved = readStored<unknown>(modeKey, null);
  if (saved === 'wifi' || saved === 'bridge') return saved;
  // Upgrades retain the inventory and authorization of their existing bridge.
  return getNativeBridgeOrigin() ? 'bridge' : 'wifi';
}

export function setNativeConnectionMode(mode: 'wifi' | 'bridge') {
  writeStored(modeKey, mode);
}

/** Match the bridge's supported LAN/Tailscale boundary, without embedding a personal server. */
export function validateBridgeOrigin(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Enter the full home server address, including http:// or https://.'); }
  const octets = url.hostname.split('.').map(Number);
  const privateIp = octets.length === 4 && octets.every(part => Number.isInteger(part) && part >= 0 && part <= 255)
    && (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168));
  const tailscale = url.protocol === 'https:' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/.test(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || (!tailscale && !(privateIp && ['http:', 'https:'].includes(url.protocol)))) {
    throw new Error('Use your home server’s private Wi-Fi address or HTTPS Tailscale address, without a path, password, or query.');
  }
  return url.origin;
}

export function getNativeBridgeOrigin(): string {
  const saved = readStored<unknown>(addressKey, '');
  if (typeof saved !== 'string' || !saved) return '';
  try { return validateBridgeOrigin(saved); } catch { return ''; }
}

export function setNativeBridgeOrigin(value: string) {
  const origin = validateBridgeOrigin(value);
  // The native bridge stores the HttpOnly pairing session in Keychain.
  writeStored(addressKey, origin);
  setNativeConnectionMode('bridge');
  return origin;
}

export async function nativeBridgeRequest<T>(path: string, method: string, body: unknown, timeout: number, origin = getNativeBridgeOrigin()): Promise<T> {
  if (!origin) throw new Error('Add your home server address in Connections first.');
  if (!/^[a-z0-9][a-z0-9/%_.-]*$/i.test(path) || path.split('/').some(part => {
    try { const decoded = decodeURIComponent(part); return decoded === '.' || decoded === '..' || /[/\\?#]/.test(decoded); } catch { return true; }
  })) throw new Error('Invalid bridge request.');
  let response;
  try {
    plugin ??= registerPlugin<NativeBridgePlugin>('LumaBridge');
    response = await plugin.request({ origin, path, method, timeout, ...(body !== undefined ? { data: body } : {}) });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'SESSION_STORAGE') throw error;
    throw new Error('Could not reach your home server. Check its address, Wi-Fi or Tailscale, and allow Luma in iOS Settings → Privacy & Security → Local Network.');
  }
  if (!response.contentType.toLowerCase().includes('application/json') || !response.data || typeof response.data !== 'object' || Array.isArray(response.data)) {
    throw new Error('This address is not responding as a Luma home bridge. Check the server address and port.');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(typeof response.data.error === 'string' ? response.data.error : 'The home server could not complete this request.');
  }
  return response.data as T;
}
