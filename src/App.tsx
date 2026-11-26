import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Coffee, House, LampCeiling, LampDesk, LampFloor, LayoutGrid, Lightbulb, Link2, LoaderCircle, Moon, Plus, Power, Settings2, SlidersHorizontal, Sparkles, Sun, SunMoon, Sunset, Unplug, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DemoAdapter, builtInScenes } from './lib/demo';
import { HomeAssistantAdapter } from './lib/home-assistant';
import { LocalBridgeAdapter, detectLocalBridge, localRequest } from './lib/local-bridge';
import type { LocalStatus } from './lib/local-bridge';
import { LocalConnection, PairPhoneDialog } from './components/LocalConnection';
import { NativeBridgeConnection } from './components/NativeBridgeConnection';
import { DirectWiFiConnection } from './components/DirectWiFiConnection';
import { DIRECT_WIFI_ORIGIN, DirectLightsAdapter, getDirectDeviceKey, supportsDirectLights } from './lib/direct-lights';
import { isNativeApp } from './lib/platform';
import { getNativeBridgeOrigin, getNativeConnectionMode, setNativeBridgeOrigin, setNativeConnectionMode, validateBridgeOrigin } from './lib/native-bridge';
import { clearHomeWidgets, configureHomeWidgets, supportsHomeWidgets, synchronizeHomeWidgets } from './lib/widgets';
import { InventoryDevices } from './components/InventoryDevices';
import { NetworkDiscovery } from './components/NetworkDiscovery';
import { GoogleConnection } from './components/GoogleConnection';
import { GoogleCommandLights } from './components/GoogleCommandLights';
import { readStored, writeStored } from './lib/storage';
import type { Adapter, ConnectionStatus, DiscoveryStatus, GoogleStatus, Light, LightChange, Scene, PendingDevice, TuyaAuthorizationInput } from './lib/types';
import { Modal, Slider, Toggle } from './components/Controls';
import { IOSLightTile } from './components/IOSLightTile';
import { LightColorControls } from './components/LightColorControls';
import { DeviceLocalKey } from './components/DeviceLocalKey';
import { TuyaAuthorization } from './components/TuyaAuthorization';
import { colorPresets, colorTone, kelvinToHex } from './lib/light-color';
import { useHomeLights } from './lib/use-home-lights';
import { applyIOSAppearance, appearanceNames, appearances, appearanceStorageKey, isIOSAppearance, readIOSAppearance } from './lib/ios-appearance';
import type { IOSAppearance } from './lib/ios-appearance';
import { chooseNativeAppearance, completeIOSDashboardRequest, useIOSDashboard, useIOSNavigation } from './lib/ios-navigation';
import type { IOSDashboardAction, IOSDashboardResponse, Page } from './lib/ios-navigation';

type Dialog = { type: 'connection' } | { type: 'light' | 'device'; id: string } | { type: 'home-controls' } | { type: 'pending-lights' } | { type: 'google-lights' } | { type: 'scene' } | { type: 'pair-phone' } | { type: 'google'; id?: string } | { type: 'widgets' } | null;
type PendingUpdate = { requested: LightChange; queued?: LightChange };
const sceneIcons: Record<Scene['icon'], LucideIcon> = { sunset: Sunset, sun: Sun, moon: Moon, sparkles: Sparkles, coffee: Coffee };
const navItems: { id: Page; title: string; icon: LucideIcon }[] = [{ id: 'home', title: 'Overview', icon: House }, { id: 'rooms', title: 'Rooms', icon: LayoutGrid }, { id: 'scenes', title: 'Scenes', icon: Sparkles }];
function lampIcon(light: Light): LucideIcon { return /floor/i.test(light.name) ? LampFloor : /bedside|desk/i.test(light.name) ? LampDesk : /strip|shelf|counter/i.test(light.name) ? SlidersHorizontal : LampCeiling; }
function kelvinLabel(kelvin: number) { return kelvin < 3000 ? 'Warm white' : kelvin <= 4200 ? 'Soft white' : 'Cool white'; }

function mergeLightChanges(previous: LightChange | undefined, change: LightChange): LightChange {
  const merged = { ...previous, ...change };
  if (change.mode === 'color') delete merged.temperature;
  if (change.mode === 'temperature') delete merged.color;
  return merged;
}

function sceneChange(light: Light, change: LightChange): LightChange {
  const settings: LightChange = {};
  if (change.on !== undefined) settings.on = change.on;
  if (change.on === false) return settings;
  if (light.supportsBrightness && change.brightness !== undefined) settings.brightness = change.brightness;
  const colorMode = change.mode === 'color' || (change.mode === undefined && change.temperature === undefined);
  if (colorMode && light.supportsColor && change.color !== undefined) {
    settings.color = change.color;
    settings.mode = 'color';
  } else if (light.supportsTemperature && change.temperature !== undefined) {
    settings.temperature = change.temperature;
    settings.mode = 'temperature';
  }
  return settings;
}

export default function App() {
  const native = isNativeApp();
  const [appearance, setAppearance] = useState(readIOSAppearance);
  const [page, setPage] = useState<Page>('home');
  const [lights, setLights] = useState<Light[]>([]);
  const [pendingDevices, setPendingDevices] = useState<PendingDevice[]>([]);
  const [discovery, setDiscovery] = useState<DiscoveryStatus | undefined>();
  const [google, setGoogle] = useState<GoogleStatus | undefined>();
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null);
  const [room, setRoom] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [nativeConnection, setNativeConnection] = useState<'idle' | 'requested' | 'presented'>('idle');
  const [activeScene, setActiveScene] = useState('');
  const [customScenes, setCustomScenes] = useState<Scene[]>(() => { const saved = readStored<unknown>('luma.scenes', []); return Array.isArray(saved) ? saved.filter((item): item is Scene => !!item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.snapshot)) : []; });
  const [metadata, setMetadata] = useState<Record<string, { name: string; room: string }>>(() => {
    const saved = readStored<unknown>('luma.metadata', {});
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, value]) => value && typeof value.name === 'string' && typeof value.room === 'string'));
  });
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [widgetsSeen, setWidgetsSeen] = useState(() => readStored<boolean>('luma.widgets-intro-seen', false));
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(new Map<string, LightChange>());
  const pendingUpdates = useRef(new Map<string, PendingUpdate>());
  const adapter = useRef<Adapter | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const connectGeneration = useRef(0);
  const bridgeAttempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeMode = useRef<'demo' | 'live' | 'wiz' | 'wifi'>('demo');
  const openGoogleSetup = useRef(new URLSearchParams(globalThis.location?.search || '').get('setup') === 'google');
  const allScenes = [...builtInScenes, ...customScenes];
  const namedLights = lights.map(light => ({ ...light, ...metadata[light.id] }));
  const displayLights = namedLights.map(light => ({ ...light, ...updating.get(light.id) }));
  const filteredRoom = displayLights.some(light => light.room === room) ? room : null;
  const visibleLights = displayLights.filter(light => filteredRoom === null || light.room === filteredRoom);
  const paginateHome = page === 'home' && !native;
  const homeLights = useHomeLights(visibleLights, paginateHome);
  const onLights = displayLights.filter(light => light.on && light.available);
  const dimmableLights = onLights.filter(light => light.supportsBrightness);
  const averageBrightness = dimmableLights.length ? Math.round(dimmableLights.reduce((sum, light) => sum + light.brightness, 0) / dimmableLights.length) : 0;
  const canControl = status === 'demo' || status === 'connected';
  const selectedLight = dialog?.type === 'light' || dialog?.type === 'device' ? displayLights.find(light => light.id === dialog.id) : undefined;
  useEffect(() => {
    if ((dialog?.type === 'light' || dialog?.type === 'device') && !selectedLight) setDialog(null);
  }, [dialog, selectedLight]);
  const waitingForSavedHome = (activeMode.current === 'wifi' && lights.length > 0)
    || (activeMode.current === 'wiz' && (lights.length > 0 || (isNativeApp() && !localStatus && Boolean(getNativeBridgeOrigin()))));
  const connectionMessage = status === 'connecting'
    ? lights.length ? 'Reconnecting to your saved lights…' : 'Connecting to your home…'
    : waitingForSavedHome ? 'Waiting for your home connection. Retrying automatically…' : 'Connect to see and control your lights.';

  function notify(text: string, error = false) { setNotice({ text, error }); clearTimeout(timer.current); timer.current = setTimeout(() => setNotice(null), error ? 7000 : 3500); }
  function changeAppearance(next: IOSAppearance) {
    setAppearance(next);
    if (!writeStored(appearanceStorageKey, next)) notify('Appearance could not be saved on this device.', true);
  }
  useLayoutEffect(() => {
    if (!native) return;
    const system = window.matchMedia?.('(prefers-color-scheme: dark)');
    const refresh = () => applyIOSAppearance(appearance, system);
    refresh();
    if (appearance !== 'system') return;
    system?.addEventListener('change', refresh);
    return () => system?.removeEventListener('change', refresh);
  }, [appearance, native]);
  function clearPendingUpdates() { pendingUpdates.current.clear(); setUpdating(new Map()); }
  async function useDemo() {
    const generation = ++connectGeneration.current;
    void clearHomeWidgets().catch(() => setWidgetError('Open Luma and reconnect before using widgets.'));
    clearPendingUpdates(); setBusy(false);
    unsubscribe.current?.(); adapter.current?.disconnect();
    const demo = new DemoAdapter(); adapter.current = demo; activeMode.current = 'demo'; setPendingDevices([]); setGoogle(undefined); setDiscovery(undefined);
    const discovered = await demo.connect();
    if (generation !== connectGeneration.current) { demo.disconnect(); return; }
    setLights(discovered); unsubscribe.current = demo.subscribe(setLights);
    setStatus('demo'); setRoom(null); setActiveScene('');
  }
  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failed = false;
    async function loadHome() {
      let generation = connectGeneration.current;
      try {
        if (supportsDirectLights() && getNativeConnectionMode() === 'wifi') {
          const connection = connectDirect();
          generation = connectGeneration.current;
          await connection;
          return;
        }
        const local = await detectLocalBridge();
        if (cancelled || generation !== connectGeneration.current) return;
        setLocalStatus(local);
        if (local) {
          activeMode.current = 'wiz';
          if (local.paired) {
            const connection = connectLocal(local);
            generation = connectGeneration.current;
            await connection;
            if (!cancelled && failed && generation === connectGeneration.current) notify('Your home connection is restored.');
          }
          else { setStatus('disconnected'); setDialog({ type: 'connection' }); }
        } else if (isNativeApp()) { activeMode.current = 'wiz'; setStatus('disconnected'); setDialog({ type: 'connection' }); }
        else await useDemo();
      } catch (error) {
        if (cancelled || generation !== connectGeneration.current) return;
        activeMode.current = supportsDirectLights() && getNativeConnectionMode() === 'wifi' ? 'wifi' : 'wiz'; setStatus('disconnected');
        if (!failed) notify(error instanceof Error ? error.message : 'Could not load your home lights.', true);
        failed = true;
        const retryGeneration = connectGeneration.current;
        retry = setTimeout(() => { if (!cancelled && retryGeneration === connectGeneration.current) void loadHome(); }, 4000);
      }
    }
    void loadHome();
    return () => { cancelled = true; clearTimeout(retry); connectGeneration.current++; pendingUpdates.current.clear(); unsubscribe.current?.(); adapter.current?.disconnect(); clearTimeout(timer.current); };
  }, []);
  useEffect(() => { writeStored('luma.metadata', metadata); }, [metadata]);
  useEffect(() => {
    if (status !== 'connected' || !['wiz', 'wifi'].includes(activeMode.current) || !isNativeApp()) return;
    const origin = activeMode.current === 'wifi' ? DIRECT_WIFI_ORIGIN : getNativeBridgeOrigin();
    if (origin) void synchronizeHomeWidgets(origin, namedLights, google)
      .then(() => setWidgetError(null), () => setWidgetError('Open Luma on your home Wi-Fi to update your widgets.'));
  }, [lights, metadata, google, status]);
  useEffect(() => {
    if (status === 'connected' && activeMode.current === 'wiz' && lights.length > 0 && !dialog && nativeConnection === 'idle' && !widgetsSeen && supportsHomeWidgets()) {
      setDialog({ type: 'widgets' });
    }
  }, [status, dialog, nativeConnection, widgetsSeen, lights.length]);
  function closeWidgets() {
    setWidgetsSeen(true); writeStored('luma.widgets-intro-seen', true); setDialog(null);
  }

  async function connectDirect() {
    const generation = ++connectGeneration.current;
    setNativeConnectionMode('wifi');
    clearPendingUpdates(); setBusy(false);
    unsubscribe.current?.(); adapter.current?.disconnect();
    if (activeMode.current !== 'wifi') { setLights([]); setPendingDevices([]); setDiscovery(undefined); }
    activeMode.current = 'wifi'; setStatus('connecting'); setGoogle(undefined); setLocalStatus(null); setActiveScene('');
    const next = new DirectLightsAdapter(
      () => { if (generation === connectGeneration.current) { clearPendingUpdates(); setStatus('disconnected'); notify('Connect to your home Wi-Fi to reach your lights. Luma is retrying automatically.', true); } },
      () => { if (generation === connectGeneration.current) { setStatus('connected'); notify('Your lights are connected over Wi-Fi.'); } },
    );
    adapter.current = next;
    unsubscribe.current = next.subscribe(updated => { setLights(updated); setPendingDevices(next.getPendingDevices()); setDiscovery(next.getDiscovery()); });
    try {
      void configureHomeWidgets(DIRECT_WIFI_ORIGIN).catch(() => undefined);
      await next.connect();
      if (generation !== connectGeneration.current) { next.disconnect(); return; }
      const result = next.getDiscovery();
      if (result?.networkConnected) { setStatus('connected'); setRoom(null); }
      return result?.networkConnected === false
        ? ['Connect to your home Wi-Fi before scanning for lights.'] : result?.warnings;
    } catch (error) { next.disconnect(); if (generation === connectGeneration.current) { setStatus('disconnected'); throw error; } }
  }

  async function connectNative(address: string, code: string) {
    const origin = validateBridgeOrigin(address);
    const generation = connectGeneration.current;
    const attempt = ++bridgeAttempt.current;
    const current = () => generation === connectGeneration.current && attempt === bridgeAttempt.current;
    let local = await detectLocalBridge(origin);
    if (!current()) return;
    if (!local?.paired) {
      if (!code) throw new Error('Enter a pairing code from the home server panel to approve this iPhone.');
      await localRequest('pair', 'POST', { code }, origin);
      if (!current()) return;
      local = await detectLocalBridge(origin);
    }
    if (current()) await connectLocal(local ?? undefined, { origin, attempt });
  }

  async function connectLocal(knownStatus?: LocalStatus, candidate?: { origin: string; attempt: number }) {
    let generation = connectGeneration.current;
    const current = () => generation === connectGeneration.current && (!candidate || candidate.attempt === bridgeAttempt.current);
    function activate() {
      generation = ++connectGeneration.current;
      clearPendingUpdates(); setBusy(false);
      unsubscribe.current?.(); adapter.current?.disconnect();
      activeMode.current = 'wiz'; setStatus('connecting'); setLights([]); setPendingDevices([]); setActiveScene('');
      adapter.current = next;
    }
    const next = new LocalBridgeAdapter(
      () => { if (generation !== connectGeneration.current) return; clearPendingUpdates(); setStatus('disconnected'); notify('The home server bridge stopped responding. Luma is retrying automatically.', true); },
      () => { if (generation !== connectGeneration.current) return; setStatus('connected'); notify('Your home connection is restored.'); },
      candidate?.origin,
    );
    if (!candidate) activate();
    try {
      const local = knownStatus || await detectLocalBridge(candidate?.origin);
      if (!current()) { next.disconnect(); return; }
      if (!local?.paired) throw new Error('Pair this device with the Luma panel on your home server first.');
      const discovered = await next.connect();
      if (!current()) { next.disconnect(); return; }
      // Keep the current home and widget state until the candidate serves real inventory.
      if (candidate) { setNativeBridgeOrigin(candidate.origin); activate(); }
      setLocalStatus(local);
      if (isNativeApp()) {
        await configureHomeWidgets(getNativeBridgeOrigin()).catch(() => undefined);
        if (generation !== connectGeneration.current) { next.disconnect(); return; }
      }
      unsubscribe.current = next.subscribe(updated => { setLights(updated); setPendingDevices(next.getPendingDevices()); setDiscovery(next.getDiscovery()); setGoogle(next.getGoogle()); }); setLights(discovered); setPendingDevices(next.getPendingDevices()); setDiscovery(next.getDiscovery()); setGoogle(next.getGoogle()); setStatus('connected'); setRoom(null); setDialog(null);
      if (openGoogleSetup.current) { openGoogleSetup.current = false; setDialog({ type: 'google', id: next.getGoogle()?.targets[0]?.id }); }
    } catch (error) {
      next.disconnect();
      if (!current()) return;
      if (adapter.current === next) setStatus('disconnected');
      throw error;
    }
  }
  async function connect(address: string, token: string) {
    const generation = ++connectGeneration.current;
    void clearHomeWidgets().catch(() => setWidgetError('Reconnect your home server before using widgets.'));
    clearPendingUpdates(); setBusy(false);
    unsubscribe.current?.(); adapter.current?.disconnect();
    activeMode.current = 'live'; setStatus('connecting'); setLights([]); setPendingDevices([]); setGoogle(undefined); setDiscovery(undefined); setActiveScene('');
    const next = new HomeAssistantAdapter(address, token, () => { if (generation !== connectGeneration.current) return; clearPendingUpdates(); setStatus('disconnected'); notify('Connection lost. Reconnect in Connections to control your lights.', true); });
    adapter.current = next;
    try {
      const discovered = await next.connect();
      if (generation !== connectGeneration.current) { next.disconnect(); return; }
      unsubscribe.current = next.subscribe(setLights); setLights(discovered); setStatus('connected'); setRoom(null);
      writeStored('luma.last-address', address); setDialog(null);
      notify(discovered.length ? `Connected. Found ${discovered.length} lights.` : 'Connected. Add your lights to Home Assistant to see them here.');
    } catch (error) {
      next.disconnect();
      if (generation !== connectGeneration.current) return;
      setStatus('disconnected'); throw error;
    }
  }
  async function authorizeTuya(id: string, input: TuyaAuthorizationInput) {
    const current = adapter.current;
    if (!(current instanceof LocalBridgeAdapter || current instanceof DirectLightsAdapter) || status !== 'connected') throw new Error('Connect to your home Wi-Fi before authorizing a bulb.');
    await current.authorize(id, input);
    if (adapter.current !== current) return;
    setActiveScene(''); setPage('home');
    setDialog(dialog => (dialog?.type === 'light' || dialog?.type === 'device') && dialog.id === id ? null : dialog);
    notify('Light connected.');
  }
  async function checkTuyaQr(id: string, sessionId: string) {
    const current = adapter.current;
    if (!(current instanceof LocalBridgeAdapter) || status !== 'connected') throw new Error('Reconnect to your home panel before authorizing a bulb.');
    const result = await current.checkQr(id, sessionId);
    if (result.status === 'connected') { setActiveScene(''); setPage('home'); notify('Light connected.'); }
    return result;
  }
  async function scanNetwork(inDialog = false) {
    const current = adapter.current;
    if (!(current instanceof LocalBridgeAdapter || current instanceof DirectLightsAdapter) || status !== 'connected' || scanning) return;
    setScanning(true);
    try {
      const result = await current.scan();
      if (current !== adapter.current) return;
      if (result?.networkConnected === false) throw new Error(result.warnings[0] || 'Connect to your home Wi-Fi before scanning for lights.');
      if (!inDialog && !result?.warnings.length) notify('Home-network scan finished.');
      return result?.warnings;
    } catch (error) {
      if (inDialog) throw error;
      if (current === adapter.current) notify(error instanceof Error ? error.message : 'Could not scan the home network.', true);
    }
    finally { setScanning(false); }
  }
  async function refreshGoogle() {
    const current = adapter.current;
    if (!(current instanceof LocalBridgeAdapter) || status !== 'connected') throw new Error('Reconnect to your home bridge before changing Google settings.');
    await current.reload();
  }
  async function updateLight(id: string, change: LightChange) {
    const current = adapter.current;
    if (!canControl || busy || !current) return;
    const pending = pendingUpdates.current.get(id);
    const requested = mergeLightChanges(pending?.requested, change);
    setUpdating(values => new Map(values).set(id, requested));
    if (pending) {
      pending.requested = requested;
      pending.queued = mergeLightChanges(pending.queued, change);
      return;
    }
    const operation: PendingUpdate = { requested };
    pendingUpdates.current.set(id, operation);
    const isCurrent = () => pendingUpdates.current.get(id) === operation;
    setActiveScene('');
    try {
      let next: LightChange | undefined = change;
      while (next && isCurrent()) {
        await current.update(id, next);
        const queued = operation.queued;
        if (queued && queued.on === next.on && Object.keys(queued).length === 1) break;
        next = queued;
        operation.queued = undefined;
      }
    } catch (error) { if (isCurrent()) notify(error instanceof Error ? error.message : 'Could not update this light.', true); }
    finally {
      if (isCurrent()) {
        pendingUpdates.current.delete(id);
        setUpdating(values => {
          const next = new Map(values);
          next.delete(id);
          return next;
        });
      }
    }
  }
  function changeLight(id: string, change: LightChange) { void updateLight(id, change); }
  function toggleLight(light: Light) {
    changeLight(light.id, { on: !(pendingUpdates.current.get(light.id)?.requested.on ?? light.on) });
  }
  async function batch(updates: { id: string; change: LightChange }[], message: string, sceneId = '', skipped = 0) {
    if (!canControl || busy || pendingUpdates.current.size || !adapter.current || !updates.length) return;
    setBusy(true);
    const current = adapter.current;
    const results = await Promise.allSettled(updates.map(item => current.update(item.id, item.change)));
    if (current !== adapter.current) return;
    setBusy(false);
    const failures = results.filter(result => result.status === 'rejected').length;
    if (failures || skipped) {
      setActiveScene('');
      notify(`${updates.length - failures} of ${updates.length + skipped} lights updated. ${failures + skipped} could not be reached.`, true);
    }
    else { setActiveScene(sceneId); notify(message); }
  }
  function applyScene(scene: Scene) {
    const targets = scene.snapshot ?? displayLights.map(light => ({ id: light.id, change: scene.changes || {} }));
    const available = new Map(displayLights.filter(light => light.available).map(light => [light.id, light]));
    const updates = targets.flatMap(({ id, change }) => {
      const light = available.get(id);
      return light ? [{ id, change: sceneChange(light, change) }] : [];
    });
    if (!updates.length) { setActiveScene(''); notify('No matching lights are available for this scene.', true); return; }
    void batch(updates, `${scene.name} is set.`, scene.id, targets.length - updates.length);
  }
  function navigate(next: Page) { setPage(next); setRoom(null); }
  const nativeBar = useIOSNavigation(page, appearance, navigate);
  function storeScenes(scenes: Scene[]) {
    if (!writeStored('luma.scenes', scenes)) {
      notify('Luma could not save your scenes on this device.', true);
      return false;
    }
    setCustomScenes(scenes);
    return true;
  }
  function saveScene(name: string) {
    if (!canControl || busy || pendingUpdates.current.size) return;
    const snapshot = lights.filter(light => light.available).map(light => ({ id: light.id, change: sceneChange(light, light) }));
    if (!snapshot.length) return;
    const scene: Scene = { id: `custom-${typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')}`, name, description: 'Your personal setting', icon: 'coffee', tone: 'sage', snapshot };
    if (storeScenes([...customScenes, scene])) { setDialog(null); notify(`“${name}” saved from your current lights.`); }
  }
  const pageTitle = page === 'home' ? 'Lights' : page === 'rooms' ? 'Rooms' : page === 'scenes' ? 'Scenes' : 'Settings';
  const controlsBusy = busy || updating.size > 0;
  const nav = [...navItems, { id: 'settings' as Page, title: 'Settings', icon: Settings2 }];
  const availableLights = displayLights.filter(light => light.available);
  const availableInRoom = visibleLights.filter(light => light.available);
  const rooms = [...new Set(displayLights.map(light => light.room))];
  const allInRoomOn = availableInRoom.length > 0 && availableInRoom.every(light => light.on);
  const dimHome = (brightness: number) => { void batch(dimmableLights.map(light => ({ id: light.id, change: { brightness } })), `Home brightness set to ${brightness}%.`); };
  const powerLights = (targets: Light[], on: boolean, roomName: string | null = null) => {
    void batch(targets.map(light => ({ id: light.id, change: { on } })), roomName ? `${roomName} ${on ? 'on' : 'off'}.` : on ? 'All lights are on.' : 'All lights are off.');
  };
  const removeScene = (id: string) => {
    if (!customScenes.some(scene => scene.id === id) || !storeScenes(customScenes.filter(scene => scene.id !== id))) return;
    if (activeScene === id) setActiveScene('');
    notify('Scene removed.');
  };
  const renderLight = (light: Light) => <LightCard key={light.id} native={native} light={light}
    disabled={!canControl || busy} onToggle={() => toggleLight(light)} onDetails={() => setDialog({ type: 'light', id: light.id })}
    onBrightness={brightness => changeLight(light.id, { on: true, brightness })} />;
  const homeControlPanel = <HomeControls
    brightness={averageBrightness}
    local={Boolean(google?.targets.length)}
    anyOn={onLights.length > 0}
    dimDisabled={!canControl || controlsBusy || !dimmableLights.length}
    powerDisabled={!canControl || controlsBusy || !availableLights.length}
    onBrightness={dimHome}
    onPower={() => powerLights(availableLights, !onLights.length)}
  />;
  const pendingLightsLink = page === 'home' && activeMode.current === 'wifi' && pendingDevices.length > 0 && <button className="found-lights-link text-button" onClick={() => navigate('settings')}>
    {pendingDevices.length === 1 ? '1 light ready to connect' : `${pendingDevices.length} lights ready to connect`}<ChevronRight size={15} />
  </button>;
  const googleLights = <GoogleCommandLights google={google} canConfigure={Boolean(localStatus?.canAuthorize)} onManage={id => setDialog({ type: 'google', id })} />;
  const settings = <SettingsPage status={status} source={activeMode.current} lights={displayLights} widgetError={widgetError} onWidgets={() => setDialog({ type: 'widgets' })} onConnect={() => setDialog({ type: 'connection' })} />;
  const connectionLabel = status === 'demo' ? 'Demo mode' : status === 'connecting' ? 'Connecting…' : status === 'connected' ? activeMode.current === 'wifi' ? 'Home Wi-Fi' : activeMode.current === 'wiz' ? displayLights.some(light => light.brand === 'Tuya') ? 'Lights connected' : 'WiZ connected' : 'Home connected' : 'Disconnected';
  const directActive = activeMode.current === 'wifi';
  const directAvailable = supportsDirectLights();
  const bridgeSelected = !directAvailable || getNativeConnectionMode() === 'bridge';
  const connectionTitle = bridgeSelected ? 'Connections' : 'Home Wi-Fi';
  const connectionButton = <button className={`connection-status ${status}`} onClick={() => setDialog({ type: 'connection' })}><span className="status-dot" aria-hidden="true" />{connectionLabel}</button>;
  const canScan = status === 'connected' && ['wifi', 'wiz'].includes(activeMode.current);
  const scanDirect = () => status === 'connected' && directActive ? scanNetwork(true) : connectDirect();

  function renameLight(id: string, name: string, room: string) {
    setMetadata(values => ({ ...values, [id]: { name, room } }));
  }

  async function handleNativeSheetRequest({ action, id, fields }: IOSDashboardAction): Promise<IOSDashboardResponse> {
    switch (action) {
      case 'scan-direct':
        if (!directAvailable) throw new Error('Direct Wi-Fi is unavailable on this device.');
        return { warnings: await scanDirect() ?? [] };
      case 'server-settings':
        return { address: getNativeBridgeOrigin() ?? '' };
      case 'connect-server': {
        const { address, code } = fields ?? {};
        if (!address?.trim() || typeof code !== 'string' || (code && !/^\d{8}$/.test(code))) throw new Error('Enter the server address and, if required, an 8-digit pairing code.');
        await connectNative(address, code);
        return {};
      }
    }

    const light = displayLights.find(item => item.id === id);
    if (!light) throw new Error('This light is no longer available.');
    const protocol = light.deviceInfo?.protocol.match(/^Tuya (3\.[1-5]) TCP$/)?.[1];
    const canReplaceKey = directActive && canControl && light.brand === 'Tuya' && Boolean(light.deviceInfo?.ip && protocol);
    switch (action) {
      case 'device-details':
        return {
          connection: light.deviceInfo?.protocol || (light.brand === 'Other' ? 'Unknown' : `${light.brand} Wi-Fi`),
          address: light.deviceInfo?.ip || 'Unknown', protocolVersion: protocol, hasLocalKey: light.brand === 'Tuya', canReplaceKey,
        };
      case 'rename-device': {
        const name = fields?.name?.trim(), room = fields?.room?.trim();
        if (!name || !room || name.length > 45 || room.length > 30) throw new Error('Enter a light name and room within the character limits.');
        renameLight(light.id, name, room);
        return {};
      }
      case 'read-device-key': {
        if (light.brand !== 'Tuya') throw new Error('This light does not use a Tuya device key.');
        const key = directActive ? await getDirectDeviceKey(light.id) : (await localRequest<{ localKey: string }>(`devices/${encodeURIComponent(light.id)}/local-key`)).localKey;
        return { key: key ?? undefined };
      }
      case 'replace-device-key': {
        const { key, name, ip, protocol: requestedProtocol } = fields ?? {};
        const minKelvin = Number(fields?.minKelvin), maxKelvin = Number(fields?.maxKelvin);
        if (!canReplaceKey || !key || !/^[\x20-\x7e]{16}$/.test(key)) throw new Error('Enter a valid 16-character Tuya key while connected to Home Wi-Fi.');
        if (!name?.trim() || name.trim().length > 45 || !ip?.trim() || !requestedProtocol || !/^3\.[1-5]$/.test(requestedProtocol)
          || !Number.isInteger(minKelvin) || !Number.isInteger(maxKelvin) || minKelvin < 1000 || maxKelvin > 10000 || minKelvin >= maxKelvin) {
          throw new Error('Check the device name, address, protocol, and white temperature range.');
        }
        await authorizeTuya(light.id, { name: name.trim(), ip: ip.trim(), protocol: requestedProtocol, localKey: key, minKelvin, maxKelvin });
        return {};
      }
      default:
        throw new Error('This native action is unavailable.');
    }
  }
  const dashboard = useIOSDashboard(nativeBar, {
    lights: nativeBar ? displayLights.map(({ deviceInfo, ...light }) => ({
      ...light, color: colorTone(light.color), tint: light.mode === 'color' ? colorTone(light.color) : kelvinToHex(light.temperature),
      symbol: lampIcon(light) === LampFloor ? 'lamp.floor' : lampIcon(light) === LampDesk ? 'lamp.desk' : 'lightbulb',
    })) : [],
    scenes: allScenes.map(({ id, name, icon, snapshot }) => ({ id, name, icon: icon || 'sparkles', active: id === activeScene, custom: Boolean(snapshot) })),
    colors: colorPresets, status, connection: connectionLabel, connectionTitle, connectionMessage,
    connectionOptions: {
      directAvailable, directSelected: !bridgeSelected,
      connectedLights: directActive && status === 'connected' ? availableLights.length : undefined,
      serverConnected: status === 'connected' && activeMode.current === 'wiz',
      showOnLaunch: nativeConnection === 'requested',
    },
    canControl, busy: controlsBusy, batchBusy: busy, appearance, widgets: nativeBar && supportsHomeWidgets(), widgetError: widgetError ?? undefined,
    pending: pendingDevices.length, canScan, scanning: Boolean(scanning || discovery?.scanning), warnings: discovery?.warnings ?? [],
    google: Boolean(google?.targets.length || google?.configured), notice: notice ?? undefined,
  }, event => {
    const { action, id, value, requestId } = event;
    if (requestId) {
      void handleNativeSheetRequest(event).then(
        response => completeIOSDashboardRequest(requestId, response),
        error => completeIOSDashboardRequest(requestId, error instanceof Error ? error : new Error('The operation could not finish.')),
      ).catch(() => undefined);
      return;
    }
    if (action === 'connection-opened') { setNativeConnection('presented'); return; }
    if (action === 'connection-closed') { setNativeConnection('idle'); return; }
    if (dialog) return;
    const light = displayLights.find(item => item.id === id);
    const scene = allScenes.find(item => item.id === id);
    switch (action) {
      case 'appearance': if (isIOSAppearance(value)) changeAppearance(value); break;
      case 'widgets': setDialog({ type: 'widgets' }); break;
      case 'pending': setDialog({ type: 'pending-lights' }); break;
      case 'google': setDialog({ type: 'google-lights' }); break;
      case 'scan': if (canScan) void scanNetwork(); break;
      case 'demo': void useDemo(); break;
      case 'toggle': if (light?.available) toggleLight(light); break;
      case 'brightness':
        if (light?.available && light.supportsBrightness && typeof value === 'number' && value >= 1 && value <= 100) changeLight(light.id, { on: true, brightness: value });
        break;
      case 'temperature':
        if (light?.available && light.supportsTemperature && typeof value === 'number' && value >= light.minKelvin && value <= light.maxKelvin) changeLight(light.id, { on: true, mode: 'temperature', temperature: value });
        break;
      case 'color':
        if (light?.available && light.supportsColor && typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) {
          const color = colorTone(value);
          changeLight(light.id, { on: color !== '#000000', mode: 'color', color });
        }
        break;
      case 'power': {
        const targets = availableLights.filter(item => id === undefined || item.room === id);
        if (canControl && !controlsBusy && targets.length && (value === 0 || value === 1)) powerLights(targets, value === 1, id);
        break;
      }
      case 'apply-scene': if (scene && canControl && !controlsBusy) applyScene(scene); break;
      case 'save-scene': if (typeof value === 'string' && value.trim()) saveScene(value.trim().slice(0, 35)); break;
      case 'delete-scene': if (id) removeScene(id); break;
    }
  });
  const hasNativeDashboard = nativeBar && dashboard === 'ready';
  useEffect(() => {
    if (!hasNativeDashboard || dialog?.type !== 'connection') return;
    setNativeConnection('requested');
    setDialog(null);
  }, [hasNativeDashboard, dialog]);
  useLayoutEffect(() => {
    if (!hasNativeDashboard) return;
    document.documentElement.classList.add('native-dashboard');
    return () => document.documentElement.classList.remove('native-dashboard');
  }, [hasNativeDashboard]);
  const pagination = page === 'home' && homeLights.pages > 1 && <nav className="home-pagination" aria-label="Light pages">
    <button className="icon-button" aria-label="Previous lights" disabled={homeLights.page === 0} onClick={homeLights.previous}><ChevronLeft size={18} /></button>
    <span role="status" aria-label={`Page ${homeLights.page + 1} of ${homeLights.pages}`}>{homeLights.page + 1} / {homeLights.pages}</span>
    <button className="icon-button" aria-label="Next lights" disabled={homeLights.page === homeLights.pages - 1} onClick={homeLights.next}><ChevronRight size={18} /></button>
  </nav>;
  const lightDeviceDetails = selectedLight && <LightDeviceDetails light={selectedLight} direct={directActive} expanded={dialog?.type === 'device'}
    onReplaceKey={directActive && canControl ? authorizeTuya : undefined}
    onRename={(name, nextRoom) => {
      renameLight(selectedLight.id, name, nextRoom);
      notify('Light details saved.');
    }} />;

  return <div className={`app-shell ${page === 'home' ? 'home-screen' : ''}`}>
    {!native && <header className="topbar">
      <a className="wordmark" href="#" aria-label="Luma home" onClick={event => { event.preventDefault(); navigate('home'); }}>luma<span>.</span></a>
      <nav className="desktop-nav" aria-label="Main navigation">{nav.map(item => <button key={item.id} className={page === item.id ? 'active' : ''} aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>{item.id === 'home' ? 'Home' : item.title}</button>)}</nav>
      {connectionButton}
    </header>}
    <main id="main-content" key={page}>
      <section className="page-heading">
        <div>
          <h1>{pageTitle}</h1>
          {!native && (page === 'home' || page === 'rooms') && <p className="page-subtitle">
            {`${onLights.length} on · ${displayLights.length} ${displayLights.length === 1 ? 'light' : 'lights'}${google?.targets.length ? ` · ${google.targets.length} through Google` : ''}`}
          </p>}
        </div>
        {!native && pagination}
        {native && page === 'home' && displayLights.length > 0 && <button className="button secondary" onClick={() => setDialog({ type: 'home-controls' })} aria-label="Home controls">
          <SlidersHorizontal size={16} aria-hidden="true" />Controls
        </button>}
        {page === 'scenes' && <button className="button dark" onClick={() => setDialog({ type: 'scene' })} disabled={!canControl || !lights.some(light => light.available)}><Plus size={16} aria-hidden="true" />New scene</button>}
      </section>
      {native && page === 'home' && <div className="home-summary">
        {displayLights.length > 0 && <span>{onLights.length} of {displayLights.length} {displayLights.length === 1 ? 'light' : 'lights'} on</span>}
        {connectionButton}
      </div>}
      {page !== 'settings' && status !== 'connected' && status !== 'demo' && (!native || waitingForSavedHome || displayLights.length > 0 || page === 'scenes') && <div className="connection-alert" role="status"><Unplug size={18} /><span>{connectionMessage}</span><button onClick={() => setDialog({ type: 'connection' })}>{waitingForSavedHome ? 'Connections' : 'Connect'}<ArrowRight size={15} /></button></div>}
      {!native && pendingLightsLink}
      {page === 'settings' ? (native ? <div className="settings-list">
        <AppearancePicker appearance={appearance} nativePicker={nativeBar} onChange={changeAppearance} />
        {settings}
      </div> : settings) : <>
        {!native && page === 'home' && displayLights.length > 0 && homeControlPanel}
        {page !== 'scenes' && <section className="lights-section" aria-label="Lights">
          {page === 'rooms' && <div className="lights-toolbar">
            {displayLights.length > 0 && (native ? <div className="room-select">
              <select aria-label="Filter lights by room" value={filteredRoom === null ? 0 : rooms.indexOf(filteredRoom) + 1} onChange={event => setRoom(rooms[Number(event.target.value) - 1] ?? null)}>
                <option value={0}>All rooms</option>
                {rooms.map((name, index) => <option key={name} value={index + 1}>{name === 'All rooms' ? 'All rooms (room)' : name}</option>)}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </div> : <div className="room-tabs" role="group" aria-label="Filter lights by room">
              {[null, ...rooms].map(name => <button key={name === null ? 'home' : `room:${name}`} className={filteredRoom === name ? 'selected' : ''} aria-pressed={filteredRoom === name} onClick={() => setRoom(name)}>
                {name === null ? 'All rooms' : name === 'All rooms' ? 'All rooms (room)' : name}<span>{name === null ? displayLights.length : displayLights.filter(light => light.room === name).length}</span>
              </button>)}
            </div>)}
            <button className="text-button" disabled={!canControl || controlsBusy || !availableInRoom.length} onClick={() => {
              const on = !allInRoomOn;
              powerLights(availableInRoom, on, filteredRoom ?? 'Your lights');
            }}>{!native && <Power size={14} />}{allInRoomOn ? 'Turn all off' : 'Turn all on'}</button>
          </div>}
          {visibleLights.length ? <div className={paginateHome ? 'home-lights' : undefined} ref={paginateHome ? homeLights.container : undefined}>
            <div className="lights-grid" role={native ? 'list' : undefined}>{homeLights.lights.map(renderLight)}</div>
          </div> : (!native || !waitingForSavedHome || status === 'connected') && <div className="empty-state">
            <Lightbulb size={28} strokeWidth={1.5} />
            <h3>{filteredRoom !== null ? 'No lights in this room' : status === 'connected' ? 'Add your first light' : 'Connect to load your saved lights'}</h3>
            <p>{filteredRoom !== null ? 'Choose another room to see its lights.' : status === 'connected' ? ['wiz', 'wifi'].includes(activeMode.current) ? 'Power on a light connected to your home Wi-Fi. Luma finds compatible lights automatically.' : 'Add lights in Home Assistant to see them here.' : 'Connect to your home to get started.'}</p>
            <button className="button secondary" onClick={() => filteredRoom !== null ? setRoom(null) : setDialog({ type: 'connection' })}>
              {filteredRoom !== null ? 'Show all rooms' : 'Connect lights'}<ArrowRight size={16} />
            </button>
          </div>}
        </section>}
        {native && pendingLightsLink}
        {page === 'scenes' && <section className="scenes-section full-scenes" aria-label="Scenes"><div className="scene-grid">
          {allScenes.map(scene => {
            const Icon = sceneIcons[scene.icon] || Coffee;
            const active = activeScene === scene.id;
            return <div className="scene-container" key={scene.id}>
              <button className={`scene-card ${active ? 'scene-active' : ''}`} aria-pressed={active} onClick={() => applyScene(scene)} disabled={!canControl || controlsBusy || !lights.some(light => light.available)}>
                <Icon size={native ? 22 : 18} strokeWidth={1.7} aria-hidden="true" />
                <strong>{scene.name}</strong>
                {active && <Check size={15} className="scene-indicator" aria-hidden="true" />}
              </button>
              {scene.snapshot && <button className="delete-scene icon-button" aria-label={`Delete ${scene.name} scene`} onClick={() => removeScene(scene.id)}><X size={16} /></button>}
            </div>;
          })}
        </div></section>}
      </>}
      {activeMode.current === 'wifi' && page === 'settings' && <section className="device-setup" aria-label="Home Wi-Fi lights">
        {status === 'connected' && <NetworkDiscovery compact={native} discovery={discovery} working={scanning} connected={displayLights.filter(light => light.available).length} pending={pendingDevices.length} onScan={() => void scanNetwork()} />}
        <InventoryDevices devices={pendingDevices} canAuthorize={true} onAuthorize={authorizeTuya} onCheckQr={checkTuyaQr} direct />
      </section>}
      {activeMode.current === 'wiz' && ['home', 'rooms', 'settings'].includes(page) && <>
        {native && google && (google.targets.length > 0 || google.configured) ? <details className="google-lights-disclosure"><summary>Google Home <ChevronDown size={16} /></summary>{googleLights}</details> : googleLights}
        {page === 'settings' && <section className="device-setup" aria-label="Add lights">{status === 'connected' && <NetworkDiscovery compact={native} discovery={discovery} working={scanning} connected={displayLights.filter(light => light.available).length} pending={pendingDevices.length} onScan={() => void scanNetwork()} />}<InventoryDevices devices={pendingDevices} canAuthorize={Boolean(localStatus?.canAuthorize ?? (localStatus?.localMac || localStatus?.authMethod === 'tailscale-account'))} onAuthorize={authorizeTuya} onCheckQr={checkTuyaQr} onGoogle={id => setDialog({ type: 'google', id })} /></section>}
      </>}
    </main>
    {(!nativeBar || dashboard === 'failed') && <nav className="mobile-nav" aria-label="Mobile navigation">{nav.map(item => <button key={item.id} className={page === item.id ? 'active' : ''} aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><item.icon size={20} /><span>{item.id === 'home' ? 'Home' : item.title}</span></button>)}</nav>}
    {notice && <div className={`toast ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <Unplug size={17} /> : <Check size={17} />}<span>{notice.text}</span><button aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button></div>}
    {dialog?.type === 'connection' && <ConnectionDialog status={status} local={localStatus} localConnected={status === 'connected' && activeMode.current === 'wiz'}
      directConnected={directActive && status === 'connected' ? availableLights.length : undefined}
      directScanning={directActive && (status === 'connecting' || scanning)}
      directPending={directActive ? pendingDevices.length : 0} onPending={() => setDialog({ type: 'pending-lights' })}
      onLocalConnect={async () => { if (status === 'connected' && activeMode.current === 'wiz') await scanNetwork(); else await connectLocal(); }}
      onDirectConnect={scanDirect} onNativeConnect={connectNative} onPairPhone={() => setDialog({ type: 'pair-phone' })} onClose={() => setDialog(null)} onConnect={connect} onDemo={() => { void useDemo(); setDialog(null); notify('You’re exploring the demo home.'); }} />}
    {dialog?.type === 'home-controls' && <Modal title="Home controls" onClose={() => setDialog(null)}>{homeControlPanel}</Modal>}
    {dialog?.type === 'google-lights' && <Modal title="Google Home" onClose={() => setDialog(null)}>{googleLights}</Modal>}
    {dialog?.type === 'pending-lights' && <Modal title="Lights to connect" onClose={() => setDialog(null)}>
      <InventoryDevices devices={pendingDevices} canAuthorize={activeMode.current === 'wifi' || Boolean(localStatus?.canAuthorize ?? (localStatus?.localMac || localStatus?.authMethod === 'tailscale-account'))} onAuthorize={authorizeTuya} onCheckQr={checkTuyaQr} onGoogle={activeMode.current === 'wiz' ? id => setDialog({ type: 'google', id }) : undefined} direct={activeMode.current === 'wifi'} />
    </Modal>}
    {dialog?.type === 'light' && selectedLight && <LightDialog key={selectedLight.id} light={selectedLight} disabled={!canControl || busy}
      onToggle={() => toggleLight(selectedLight)} onClose={() => setDialog(null)} onChange={change => changeLight(selectedLight.id, change)}>
      {native ? <button className="setting-row" onClick={() => setDialog({ type: 'device', id: selectedLight.id })}>
        <Settings2 size={18} /><span>Device details</span><ChevronRight size={16} />
      </button> : lightDeviceDetails}
    </LightDialog>}
    {dialog?.type === 'device' && selectedLight && <Modal title="Device details" subtitle={`${selectedLight.name} · ${selectedLight.room}`} onClose={() => setDialog(null)}>
      {lightDeviceDetails}
    </Modal>}
    {dialog?.type === 'scene' && <SaveSceneDialog disabled={!canControl || !lights.some(light => light.available)} waiting={controlsBusy} onClose={() => setDialog(null)} onSave={saveScene} />}
    {dialog?.type === 'pair-phone' && <PairPhoneDialog onClose={() => setDialog(null)} />}
    {dialog?.type === 'widgets' && <Modal title="Home Screen widgets" subtitle="Control lights without opening the app." onClose={closeWidgets}>
      <p>Luma Light controls one light. Luma Lights puts two lights side by side. Tap a light in the widget to turn it on or off.</p>
      <ol className="widget-instructions">
        <li>Touch and hold an empty area of your iPhone Home Screen.</li>
        <li>Tap <strong>Edit → Add Widget</strong> (or the <strong>+</strong> button), then search for <strong>Luma</strong>.</li>
        <li>Add a widget. Touch and hold it, then choose <strong>Edit Widget</strong> to select your lights.</li>
      </ol>
      <p className="field-help">{activeMode.current === 'wifi' ? 'Requires iOS 17 or later. Keep this iPhone on the same home Wi-Fi as your lights. Widget taps send commands directly to the lamps.' : 'Requires iOS 17 or later and your Luma home server connection. Keep the home server running and enable Tailscale on your iPhone when using its remote address. Google Home lights show command confirmation; their current state is unavailable.'}</p>
      {widgetError && <p className="form-error" role="alert">{widgetError}</p>}
      <button className="button dark full-width" onClick={closeWidgets}><Check size={16} />Got it</button>
    </Modal>}
    {dialog?.type === 'google' && <Modal title="Connect Google Home commands" subtitle="Keep the bulb’s existing Fitop and Google Home pairing." onClose={() => setDialog(null)}><GoogleConnection google={google} localMac={Boolean(localStatus?.localMac)} canConfigure={Boolean(localStatus?.canAuthorize ?? (localStatus?.localMac || localStatus?.authMethod === 'tailscale-account'))} deviceId={dialog.id} initialName={google?.targets.find(target => target.id === dialog.id)?.name || ''} onChanged={refreshGoogle} /></Modal>}
  </div>;
}

function HomeControls({ brightness, local, anyOn, dimDisabled, powerDisabled, onBrightness, onPower }: {
  brightness: number; local: boolean; anyOn: boolean; dimDisabled: boolean; powerDisabled: boolean;
  onBrightness: (value: number) => void; onPower: () => void;
}) {
  const native = isNativeApp();
  return <section className="home-controls" aria-label="Whole-home controls">
    {!native && <div className="home-brightness">
      <label htmlFor="home-brightness"><Sun size={17} />{local ? 'Local brightness' : 'Brightness'}</label>
      <Slider id="home-brightness" label="Home brightness" value={Math.max(1, brightness)} disabled={dimDisabled}
        onCommit={onBrightness} />
      <span className="brightness-value">{brightness}%</span>
    </div>}
    <button className="button secondary" disabled={powerDisabled} onClick={onPower}><Power size={16} />{anyOn ? 'All off' : 'All on'}</button>
  </section>;
}

function LightCard({ light, native, disabled, onToggle, onDetails, onBrightness }: { light: Light; native: boolean; disabled: boolean; onToggle: () => void; onDetails: () => void; onBrightness: (value: number) => void }) {
  const Icon = lampIcon(light);
  if (native) return <IOSLightTile light={light} icon={Icon} disabled={disabled} onToggle={onToggle} onDetails={onDetails} onBrightness={onBrightness} />;
  const lit = light.on && light.available;
  const lightState = !light.available ? 'Unavailable' : light.on ? light.mode === 'color' ? 'Color' : kelvinLabel(light.temperature) : 'Off';
  return <article className={`light-card ${lit ? 'light-on' : 'light-off'} ${!light.available ? 'unavailable' : ''}`}>
    <div className="light-card-main">
      <button className="light-details" aria-label={`Adjust ${light.name}`} onClick={onDetails}>
        <Icon size={23} strokeWidth={1.6} aria-hidden="true" />
        <span><span className="light-name">{light.name}</span><span className="light-meta">{light.room} · {lightState}</span></span>
      </button>
      <Toggle on={light.on} label={`Turn ${light.name} ${light.on ? 'off' : 'on'}`} disabled={disabled || !light.available} onClick={onToggle} />
    </div>
    {light.supportsBrightness && <div className="card-slider">
      <Slider label={`${light.name} brightness`} value={light.brightness} disabled={disabled || !light.available} onCommit={onBrightness} />
      <span className="brightness-value">{lit ? `${light.brightness}%` : '—'}</span>
    </div>}
  </article>;
}

function ConnectionDialog({ status, local, localConnected, directConnected, directScanning, directPending, onPending, onLocalConnect, onDirectConnect, onNativeConnect, onPairPhone, onClose, onConnect, onDemo }: { status: ConnectionStatus; local: LocalStatus | null; localConnected: boolean; directConnected?: number; directScanning: boolean; directPending: number; onPending: () => void; onLocalConnect: () => Promise<void>; onDirectConnect: () => Promise<string[] | undefined>; onNativeConnect: (address: string, code: string) => Promise<void>; onPairPhone: () => void; onClose: () => void; onConnect: (address: string, token: string) => Promise<void>; onDemo: () => void }) {
  const [address, setAddress] = useState(() => readStored('luma.last-address', ''));
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [directResult, setDirectResult] = useState<{ scanning: boolean; error: string; warnings: string[] }>({ scanning: false, error: '', warnings: [] });
  async function submit(event: FormEvent) { event.preventDefault(); setError(''); setLoading(true); const accessToken = token.trim(); setToken(''); try { await onConnect(address.trim(), accessToken); } catch (e) { setError(e instanceof Error ? e.message : 'Connection failed.'); } finally { setLoading(false); } }
  async function scanDirect() {
    setDirectResult({ scanning: true, error: '', warnings: [] });
    try { setDirectResult({ scanning: false, error: '', warnings: [...new Set(await onDirectConnect() ?? [])] }); }
    catch (error) { setDirectResult({ scanning: false, error: error instanceof Error ? error.message : 'Could not scan your Wi-Fi.', warnings: [] }); }
  }
  if (supportsDirectLights()) {
    const bridgeSelected = getNativeConnectionMode() === 'bridge';
    const direct = <DirectWiFiConnection connected={directConnected} pending={directPending} onPending={onPending}
      scanning={directScanning || directResult.scanning} error={directResult.error} warnings={directResult.warnings} onScan={() => void scanDirect()} />;
    const bridge = <NativeBridgeConnection connected={localConnected} onConnect={onNativeConnect} />;
    return <Modal title={bridgeSelected ? 'Connections' : 'Home Wi-Fi'} onClose={onClose}>
      {bridgeSelected ? bridge : direct}
      <details className="other-connections"><summary>{bridgeSelected ? 'Direct home Wi-Fi' : 'Home server'}<ChevronDown size={16} /></summary>
        {bridgeSelected ? direct : bridge}
      </details>
    </Modal>;
  }
  return <Modal title="Connections" onClose={onClose}>
    {isNativeApp() ? <NativeBridgeConnection connected={localConnected} onConnect={onNativeConnect} /> : <LocalConnection local={local} connected={localConnected} onConnect={onLocalConnect} onPairPhone={onPairPhone} />}
    <details className="other-connections" open={!local && !isNativeApp()}><summary>Other connections<ChevronDown size={16} /></summary>
      <form className="connection-form" onSubmit={event => void submit(event)}>
        <h3>Home Assistant</h3>
        <label>Home Assistant address<input type="url" value={address} onChange={event => setAddress(event.target.value)} placeholder="https://your-home.ui.nabu.casa" autoComplete="url" required disabled={loading} /></label>
        <label>Long-lived access token<input type="password" value={token} onChange={event => setToken(event.target.value)} placeholder="Access token" autoComplete="off" required disabled={loading} spellCheck={false} /></label>
        <p className="field-help">Create a token in Home Assistant → Profile → Security. Used for this session.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button dark full-width" disabled={loading} type="submit">{loading ? <LoaderCircle className="spin" size={17} /> : <Link2 size={17} />}{loading ? 'Connecting…' : 'Connect'}</button>
      </form>
      {!isNativeApp() && !local && status !== 'connected' && <button className="text-button demo-option" disabled={loading} onClick={onDemo}>Try demo<ArrowRight size={15} /></button>}
    </details>
    {isNativeApp() && !local && status !== 'connected' && <button className="text-button demo-option" disabled={loading} onClick={onDemo}>Try demo<ArrowRight size={15} /></button>}
  </Modal>;
}

function LightDialog({ light, disabled, onToggle, onClose, onChange, children }: { light: Light; disabled: boolean; onToggle: () => void; onClose: () => void; onChange: (change: LightChange) => void; children: ReactNode }) {
  const native = isNativeApp();
  const [brightnessDraft, setBrightnessDraft] = useState<number | null>(null);
  const preview = light.mode === 'color' ? colorTone(light.color) : kelvinToHex(light.temperature);
  return <Modal title={light.name} subtitle={`${light.room} · ${light.brand === 'Other' ? 'Connected light' : light.brand}`} onClose={onClose}>
    <div className="detail-light-hero">
      {(!native || (light.available && light.on)) && <span className="light-color-preview" role="img" aria-label={light.on ? `Approximate ${light.mode === 'temperature' ? `${light.temperature} K white` : 'RGB color'} preview` : 'Light is off'} style={{ backgroundColor: light.on ? preview : undefined }} />}
      <div>
        <strong>{light.available ? light.on ? 'On' : 'Off' : 'Unavailable'}</strong>
        {(!native || !light.available) && <span>{!light.available ? 'Check power and Wi-Fi' : light.on && light.supportsBrightness ? `${light.brightness}% · ${light.mode === 'temperature' ? `${light.temperature} K white` : 'RGB color'}` : light.on ? 'Light is on' : 'Light is off'}</span>}
      </div>
      <Toggle on={light.on} label={`Turn ${light.name} ${light.on ? 'off' : 'on'}`} disabled={disabled || !light.available} onClick={onToggle} />
    </div>
    {light.supportsBrightness && <section className="detail-section">
      <div className="detail-label"><span>{!native && <Sun size={16} />}Brightness</span><strong>{brightnessDraft ?? light.brightness}%</strong></div>
      <Slider label={`${light.name} detail brightness`} value={light.brightness} disabled={disabled || !light.available} onDraftChange={native ? setBrightnessDraft : undefined} onCommit={brightness => onChange({ on: true, brightness })} />
    </section>}
    <LightColorControls light={light} disabled={disabled} onChange={onChange} immediate={native} />
    {children}
  </Modal>;
}

function LightDeviceDetails({ light, direct, expanded, onRename, onReplaceKey }: { light: Light; direct: boolean; expanded: boolean; onRename: (name: string, room: string) => void; onReplaceKey?: (id: string, input: TuyaAuthorizationInput) => Promise<void> }) {
  const [name, setName] = useState(light.name);
  const [room, setRoom] = useState(light.room);
  const [editing, setEditing] = useState(false);
  const protocol = light.deviceInfo?.protocol.match(/^Tuya (3\.[1-5]) TCP$/)?.[1];
  const information = <dl className="device-information">
    <dt>Connection</dt><dd>{light.deviceInfo?.protocol || (light.brand === 'Other' ? 'Unknown' : `${light.brand} Wi-Fi`)}</dd>
    <dt>Address</dt><dd>{light.deviceInfo?.ip || 'Unknown'}</dd>
    <dt>Device ID</dt><dd>{light.id.replace(/^(tuya|wiz)\./, '')}</dd>
    {light.brand === 'Tuya' && <><dt className="device-key-label">Local device key</dt><dd><DeviceLocalKey id={light.id} direct={direct} /></dd></>}
  </dl>;
  return <>
    {expanded ? information : light.brand === 'Tuya' && <details className="connection-details"><summary>Device information</summary>{information}</details>}
    {onReplaceKey && light.brand === 'Tuya' && light.deviceInfo?.ip && protocol && <details className="manual-key-setup">
      <summary>Replace device key</summary>
      <TuyaAuthorization device={{ id: light.id, name: light.name, ip: light.deviceInfo.ip, protocol, productId: null }} canAuthorize direct
        keyReplacement={{ minKelvin: light.minKelvin, maxKelvin: light.maxKelvin }} onAuthorize={onReplaceKey} />
    </details>}
    <div className="detail-bottom"><button className="text-button" onClick={() => setEditing(!editing)} aria-expanded={editing}><Settings2 size={15} />Edit details</button></div>
    {editing && <form className="rename-form" onSubmit={event => { event.preventDefault(); if (name.trim() && room.trim()) { onRename(name.trim(), room.trim()); setEditing(false); } }}><label>Light name<input value={name} maxLength={45} onChange={event => setName(event.target.value)} required /></label><label>Room<input value={room} maxLength={30} onChange={event => setRoom(event.target.value)} required /></label><button className="button dark" type="submit">Save details<Check size={16} /></button></form>}
  </>;
}

function SaveSceneDialog({ disabled, waiting, onClose, onSave }: { disabled: boolean; waiting: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  return <Modal title="New scene" onClose={onClose}><form className="connection-form" onSubmit={event => { event.preventDefault(); if (!disabled && !waiting && name.trim()) onSave(name.trim()); }}><label>Scene name<input value={name} onChange={event => setName(event.target.value)} placeholder="Sunday morning" maxLength={35} required autoFocus /></label><button className="button dark full-width" disabled={disabled || waiting || !name.trim()} type="submit"><Plus size={16} />{waiting ? 'Waiting for lights…' : 'Save scene'}</button></form></Modal>;
}

function AppearancePicker({ appearance, nativePicker, onChange }: { appearance: IOSAppearance; nativePicker: boolean; onChange: (next: IOSAppearance) => void }) {
  const [busy, setBusy] = useState(false);
  const [fallback, setFallback] = useState(false);

  async function open() {
    setBusy(true);
    try {
      const selected = await chooseNativeAppearance(appearance);
      if (selected && selected !== appearance) onChange(selected);
    } catch {
      setFallback(true);
    } finally {
      setBusy(false);
    }
  }

  const row = <><SunMoon size={18} aria-hidden="true" /><span>Appearance</span><span className="setting-value">{appearanceNames[appearance]}</span></>;
  if (nativePicker && !fallback) return <button className="setting-row appearance-action" disabled={busy} onClick={() => void open()}>
    {row}<ChevronRight size={16} aria-hidden="true" />
  </button>;

  return <details className="appearance-disclosure" open={fallback || undefined}>
    <summary className="setting-row">{row}<ChevronDown size={16} aria-hidden="true" /></summary>
    <fieldset className="appearance-options" aria-label="Appearance">
      {appearances.map(option => <label key={option}>
        <input type="radio" name="appearance" value={option} checked={option === appearance} onChange={() => onChange(option)} />
        <span>{appearanceNames[option]}</span>
      </label>)}
    </fieldset>
  </details>;
}

function SettingsPage({ status, source, lights, onConnect, onWidgets, widgetError }: { status: ConnectionStatus; source: 'demo' | 'live' | 'wiz' | 'wifi'; lights: Light[]; onConnect: () => void; onWidgets: () => void; widgetError: string | null }) {
  const label = status === 'demo' ? 'Demo home' : source === 'wifi' ? 'Home Wi-Fi' : source === 'wiz' ? 'Home server' : 'Home Assistant';
  const connection = status === 'connected' ? `${lights.length} ${lights.length === 1 ? 'light' : 'lights'} connected` : status === 'demo' ? 'Sample lights' : status === 'connecting' ? 'Connecting…' : 'Disconnected';
  const widgetStatus = widgetError || (status === 'connected' && ['wiz', 'wifi'].includes(source) ? 'Control lights without opening the app.' : supportsDirectLights() ? 'Find lights on your home Wi-Fi to use widgets.' : 'Connect your Luma home server to use widgets.');

  if (isNativeApp()) return <>
    <section aria-label="Home connection">
      <button className="setting-row" onClick={onConnect}><Link2 size={18} aria-hidden="true" /><span>{label}<small>{connection}</small></span><ChevronRight size={16} aria-hidden="true" /></button>
    </section>
    {supportsHomeWidgets() && <section aria-label="Home Screen widgets">
      <button className="setting-row" onClick={onWidgets}><LayoutGrid size={18} aria-hidden="true" /><span>Home Screen widgets{widgetError && <small>{widgetError}</small>}</span><ChevronRight size={16} aria-hidden="true" /></button>
    </section>}
  </>;

  return <><section className="settings-connection" aria-label="Home connection"><div><h2>{label}</h2><p>{connection}</p></div><button className="button secondary" onClick={onConnect}><Link2 size={16} />{status === 'connected' ? 'Manage' : 'Connect'}</button></section>
    {supportsHomeWidgets() && <section className="settings-connection" aria-label="Home Screen widgets"><div><h2>Home Screen widgets</h2><p>{widgetStatus}</p></div><button className="button secondary" onClick={onWidgets}><LayoutGrid size={16} />Set up</button></section>}
  </>;
}
