// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindAppViewport } from '../src/lib/app-viewport';

let viewport: EventTarget & { height: number; width: number; offsetTop: number; offsetLeft: number; scale: number };
let stop: (() => void) | undefined;
const value = (property: string) => document.documentElement.style.getPropertyValue(property);
beforeEach(() => {
  vi.useFakeTimers();
  viewport = Object.assign(new EventTarget(), { height: 791, width: 393, offsetTop: 0, offsetLeft: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 853);
  vi.stubGlobal('innerWidth', 393);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('app viewport sizing', () => {
  it('uses the visible area when the layout viewport still includes hidden browser space', () => {
    stop = bindAppViewport();
    expect(value('--app-height')).toBe('791px');
    expect(value('--app-width')).toBe('393px');
  });
  it('follows keyboard panning and restores the full frame after dismissal', () => {
    stop = bindAppViewport();
    Object.assign(viewport, { height: 430, offsetTop: 120 });
    viewport.dispatchEvent(new Event('resize')); viewport.dispatchEvent(new Event('scroll'));
    vi.runOnlyPendingTimers();
    expect(value('--app-height')).toBe('430px');
    expect(value('--app-top')).toBe('120px');
    Object.assign(viewport, { height: 791, offsetTop: 0 });
    viewport.dispatchEvent(new Event('resize')); vi.runOnlyPendingTimers();
    expect(value('--app-height')).toBe('791px');
    expect(value('--app-top')).toBe('0px');
  });
  it('remeasures after rotation and a restored page', () => {
    stop = bindAppViewport();
    Object.assign(viewport, { height: 393, width: 791, offsetLeft: 5 });
    window.dispatchEvent(new Event('pageshow')); vi.runOnlyPendingTimers();
    expect(value('--app-height')).toBe('393px');
    expect(value('--app-width')).toBe('791px');
    expect(value('--app-left')).toBe('5px');
  });
  it('preserves the layout while the user magnifies it with pinch zoom', () => {
    stop = bindAppViewport();
    Object.assign(viewport, { scale: 2, height: 395, width: 196 });
    viewport.dispatchEvent(new Event('resize')); vi.runOnlyPendingTimers();
    expect(value('--app-height')).toBe('791px');
    expect(value('--app-width')).toBe('393px');
  });
  it('falls back to window dimensions without the Visual Viewport API', () => {
    vi.stubGlobal('visualViewport', undefined);
    stop = bindAppViewport();
    expect(value('--app-height')).toBe('853px');
    expect(value('--app-top')).toBe('0px');
  });
  it('coalesces resize and scroll events and removes pending work on cleanup', () => {
    stop = bindAppViewport();
    const request = vi.spyOn(window, 'requestAnimationFrame');
    viewport.dispatchEvent(new Event('resize')); viewport.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('resize'));
    expect(request).toHaveBeenCalledTimes(1);
    stop(); stop = undefined; vi.runOnlyPendingTimers();
    viewport.dispatchEvent(new Event('resize')); vi.runOnlyPendingTimers();
    expect(value('--app-height')).toBe('');
  });
});
