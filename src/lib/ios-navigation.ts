import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { isIOSAppearance } from './ios-appearance';
import type { IOSAppearance } from './ios-appearance';
import type { ConnectionStatus, Light, Scene } from './types';

export type Page = 'home' | 'rooms' | 'scenes' | 'settings';
export const modalVisibilityChanged = 'luma:modal-visibility-changed';

const pluginName = 'LumaNavigation';
type NavigationState = { page: Page; visible: boolean; appearance: IOSAppearance };
export type IOSDashboardAction = {
  action: string; id?: string; value?: string | number; requestId?: string; fields?: Record<string, string>;
};
export type IOSDashboardResponse = {
  connection?: string; address?: string; protocolVersion?: string; hasLocalKey?: boolean; canReplaceKey?: boolean;
  key?: string; warnings?: string[];
};
export type IOSDashboardContent = {
  lights: (Omit<Light, 'deviceInfo'> & { symbol: string; tint: string })[];
  scenes: (Pick<Scene, 'id' | 'name' | 'icon'> & { active: boolean; custom: boolean })[];
  colors: readonly { name: string; color: string }[];
  status: ConnectionStatus;
  connection: string;
  connectionTitle: string;
  connectionMessage: string;
  connectionOptions: {
    directAvailable: boolean; directSelected: boolean; connectedLights?: number; serverConnected: boolean;
    showOnLaunch: boolean;
  };
  canControl: boolean;
  busy: boolean;
  batchBusy: boolean;
  appearance: IOSAppearance;
  widgets: boolean;
  widgetError?: string;
  pending: number;
  canScan: boolean;
  scanning: boolean;
  warnings: string[];
  google: boolean;
  notice?: { text: string; error?: boolean };
};
const navigation = registerPlugin<{
  update(state: NavigationState): Promise<void>;
  updateDashboard?(state: { content: string }): Promise<void>;
  completeDashboardRequest(result: { id: string; response?: string; error?: string }): Promise<void>;
  chooseAppearance(state: { appearance: IOSAppearance }): Promise<{ appearance?: string }>;
  addListener(event: 'tabSelected', callback: (event: { page: Page }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'dashboardAction', callback: (event: IOSDashboardAction) => void): Promise<PluginListenerHandle>;
}>(pluginName);

export async function completeIOSDashboardRequest(id: string, result: IOSDashboardResponse | Error) {
  const payload = result instanceof Error ? { id, error: result.message } : { id, response: JSON.stringify(result) };
  await navigation.completeDashboardRequest(payload);
}

export async function chooseNativeAppearance(appearance: IOSAppearance) {
  const result = await navigation.chooseAppearance({ appearance });
  return isIOSAppearance(result.appearance) ? result.appearance : undefined;
}

export function useIOSNavigation(page: Page, appearance: IOSAppearance, onNavigate: (next: Page) => void) {
  const [nativeBar, setNativeBar] = useState(false);
  const current = useRef({ page, appearance, onNavigate });
  const synchronize = useRef<(() => void) | undefined>(undefined);
  current.current = { page, appearance, onNavigate };

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable?.(pluginName)) return;

    let active = true;
    let listener: PluginListenerHandle | undefined;
    let previous: NavigationState | undefined;

    function update() {
      if (!active || !listener) return;
      const state = { page: current.current.page, appearance: current.current.appearance, visible: !document.querySelector('dialog[open]') };
      if (state.page === previous?.page && state.appearance === previous.appearance && state.visible === previous.visible) return;
      previous = state;
      void navigation.update(state).then(() => {
        if (active && previous === state) setNativeBar(true);
      }, () => {
        if (active && previous === state) {
          previous = undefined;
          setNativeBar(false);
        }
      });
    }

    synchronize.current = update;
    document.addEventListener(modalVisibilityChanged, update);
    void navigation.addListener('tabSelected', ({ page: next }) => {
      if (active && !document.querySelector('dialog[open]')) current.current.onNavigate(next);
    }).then(handle => {
      if (!active) { void handle.remove(); return; }
      listener = handle;
      update();
    }).catch(() => undefined);

    return () => {
      active = false;
      synchronize.current = undefined;
      document.removeEventListener(modalVisibilityChanged, update);
      if (listener) {
        void listener.remove();
        void navigation.update({ page: current.current.page, appearance: current.current.appearance, visible: false }).catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => { synchronize.current?.(); }, [page, appearance]);

  return nativeBar;
}

export function useIOSDashboard(enabled: boolean, content: IOSDashboardContent, onAction: (action: IOSDashboardAction) => void) {
  const current = useRef(onAction);
  current.current = onAction;
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<'pending' | 'ready' | 'failed'>('pending');
  const initialized = useRef(false);
  const snapshot = enabled ? JSON.stringify(content) : '';

  useEffect(() => {
    if (!enabled) return;
    if (typeof navigation.updateDashboard !== 'function') { setState('failed'); return; }
    let active = true;
    let listener: PluginListenerHandle | undefined;
    void navigation.addListener('dashboardAction', event => current.current(event)).then(handle => {
      if (!active) { void handle.remove(); return; }
      listener = handle;
      setReady(true);
    }).catch(() => { if (active) setState('failed'); });
    return () => {
      active = false;
      if (listener) void listener.remove();
    };
  }, [enabled]);

  useEffect(() => {
    if (!snapshot || !ready) return;
    let active = true;
    void navigation.updateDashboard?.({ content: snapshot }).then(() => {
      initialized.current = true;
      if (active) setState('ready');
    }).catch(() => { if (active && !initialized.current) setState('failed'); });
    return () => { active = false; };
  }, [ready, snapshot]);

  return state;
}
