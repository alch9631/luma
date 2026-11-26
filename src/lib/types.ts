export type Brand = 'WiZ' | 'Fitop' | 'Tuya' | 'Other';
export type ConnectionStatus = 'demo' | 'connecting' | 'connected' | 'disconnected';
export interface Light {
  id: string;
  name: string;
  room: string;
  brand: Brand;
  on: boolean;
  brightness: number;
  color: string;
  temperature: number;
  available: boolean;
  supportsBrightness: boolean;
  supportsColor: boolean;
  supportsTemperature: boolean;
  minKelvin: number;
  maxKelvin: number;
  mode: 'color' | 'temperature';
  deviceInfo?: { ip: string; mac: string; module: string | null; firmware: string | null; protocol: string; importedAt: string | null; matterObserved: boolean | null };
}
export type LightChange = Partial<Pick<Light, 'on' | 'brightness' | 'color' | 'temperature' | 'mode'>>;
export interface Scene {
  id: string;
  name: string;
  description: string;
  icon: 'sunset' | 'sun' | 'moon' | 'sparkles' | 'coffee';
  tone: string;
  changes?: LightChange;
  snapshot?: { id: string; change: LightChange }[];
}
export interface Adapter {
  connect(): Promise<Light[]>;
  update(id: string, change: LightChange): Promise<void>;
  subscribe(callback: (lights: Light[]) => void): () => void;
  disconnect(): void;
}

export interface PendingDevice {
  id: string;
  ecosystem: 'Tuya';
  name: string;
  ip: string;
  mac: string;
  deviceId: string;
  productId: string | null;
  protocol: string;
  port: number;
  brand: string | null;
  model: string | null;
  observedAt: string | null;
  status: 'needs_key';
  currentState: null;
  source?: 'lan';
  reachable?: boolean;
  lastSeen?: string;
}

export interface DiscoveryStatus {
  networkConnected?: boolean;
  scanning: boolean;
  automatic: boolean;
  intervalSeconds: number;
  lastScanAt: string | null;
  found: { wiz: number; tuya: number };
  warnings: string[];
}

export interface TuyaAuthorizationInput {
  name: string;
  localKey: string;
  ip: string;
  protocol: string;
  minKelvin: number;
  maxKelvin: number;
}

export interface TuyaQrSession {
  status: 'pending';
  sessionId: string;
  image: string;
  expiresAt: number;
}
export interface TuyaQrResult {
  status: 'pending' | 'expired' | 'connected';
}

export interface GoogleTarget { id: string; name: string; displayName: string; language: 'en-US' | 'de-DE' }
export interface GoogleStatus { configured: boolean; authorized: boolean; signInPending: boolean; error: string | null; targets: GoogleTarget[] }
export type GoogleAction = { action: 'on' | 'off' } | { action: 'brightness'; value: number } | { action: 'color'; value: string };
export interface GoogleCommandResult { submitted: boolean; stateKnown: false; message: string; audio: string | null }
