import { Capacitor, registerPlugin } from '@capacitor/core';
import type { GoogleStatus, Light } from './types';

interface WidgetsPlugin {
  configure(input: { origin: string }): Promise<void>;
  synchronize(input: { origin: string; lights: WidgetLight[] }): Promise<{ lightCount: number }>;
  clear(): Promise<void>;
}
export interface WidgetLight {
  id: string; source: 'local' | 'google'; name: string; room: string; on: boolean | null; available: boolean;
}

let plugin: WidgetsPlugin | undefined;
let generation = 0;
let activeOrigin = '';
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = pending.catch(() => undefined).then(operation);
  pending = next.catch(() => undefined);
  return next;
}
export function supportsHomeWidgets() {
  return Capacitor.isNativePlatform() && Boolean(Capacitor.isPluginAvailable?.('LumaWidgets'));
}
function nativeWidgets() {
  if (!supportsHomeWidgets()) return null;
  return plugin ??= registerPlugin<WidgetsPlugin>('LumaWidgets');
}
export function widgetLights(lights: Light[], google?: GoogleStatus): WidgetLight[] {
  return [
    ...lights.map(({ id, name, room, on, available }) => ({ id, source: 'local' as const, name, room, on, available })),
    ...(google?.targets || []).map(target => ({
      id: target.id, source: 'google' as const, name: target.displayName || target.name,
      room: 'Google Home', on: null, available: Boolean(google?.authorized),
    })),
  ];
}
// These calls carry only server preferences and display metadata. The widget
// reads the app's pairing session through the native shared Keychain store.
export async function configureHomeWidgets(origin: string) {
  activeOrigin = origin; generation++;
  const native = nativeWidgets();
  if (native) await enqueue(() => native.configure({ origin }));
}
export async function synchronizeHomeWidgets(origin: string, lights: Light[], google?: GoogleStatus) {
  const native = nativeWidgets(), expected = generation;
  if (!native || origin !== activeOrigin) return;
  const values = widgetLights(lights, google);
  await enqueue(async () => {
    if (generation === expected && activeOrigin === origin) await native.synchronize({ origin, lights: values });
  });
}
export async function clearHomeWidgets() {
  activeOrigin = ''; generation++;
  const native = nativeWidgets();
  if (native) await enqueue(() => native.clear());
}
