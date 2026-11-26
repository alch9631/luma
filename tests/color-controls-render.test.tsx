// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LightColorControls } from '../src/components/LightColorControls';
import { initialLights } from '../src/lib/demo';

let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const fixture = { ...initialLights[0], on: true, brightness: 8, temperature: 2700, color: '#080000' };

describe.each([{ brand: 'WiZ' as const, minKelvin: 2200 }, { brand: 'Tuya' as const, minKelvin: 2700 }])('$brand color panel', ({ brand, minKelvin }) => {
  it('uses white mode and preserves brightness for warm and cool presets', async () => {
    const change = vi.fn();
    await act(async () => root.render(<LightColorControls light={{ ...fixture, brand, minKelvin }} disabled={false} onChange={change} />));
    const buttons = container.querySelectorAll('.white-presets button');
    await act(async () => (buttons[0] as HTMLButtonElement).click());
    expect(change).toHaveBeenLastCalledWith({ on: true, temperature: minKelvin, mode: 'temperature' });
    await act(async () => (buttons[2] as HTMLButtonElement).click());
    expect(change).toHaveBeenLastCalledWith({ on: true, temperature: 6500, mode: 'temperature' });
  });
  it('shows the current slider draft and sends that same temperature on release', async () => {
    const change = vi.fn();
    await act(async () => root.render(<LightColorControls light={{ ...fixture, brand, minKelvin }} disabled={false} onChange={change} />));
    const input = container.querySelector('input[type=range]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '5200');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('.white-controls strong')?.textContent).toBe('5200 K');
    await act(async () => input.dispatchEvent(new Event('pointerup', { bubbles: true })));
    expect(change).toHaveBeenCalledWith({ on: true, temperature: 5200, mode: 'temperature' });
  });
  it('keeps a dim red selected without marking any white preset as active', async () => {
    const change = vi.fn();
    await act(async () => root.render(<LightColorControls light={{ ...fixture, brand, minKelvin, mode: 'color' }} disabled={false} onChange={change} />));
    const selected = container.querySelector('.color-swatch[aria-pressed=true]');
    expect(selected?.getAttribute('aria-label')).toBe(`Set ${fixture.name} color red`);
    expect((container.querySelector('input[type=color]') as HTMLInputElement).value).toBe('#ff0000');
    expect(container.querySelectorAll('.white-presets [aria-pressed=true]')).toHaveLength(0);
    await act(async () => (container.querySelector('[aria-label$="color blue"]') as HTMLButtonElement).click());
    expect(change).toHaveBeenLastCalledWith({ on: true, color: '#0000ff', mode: 'color' });
  });
  it('holds the exact custom picker draft through a light refresh and sends it once on save', async () => {
    const change = vi.fn();
    const render = (color: string) => root.render(<LightColorControls light={{ ...fixture, brand, minKelvin, color, mode: 'color' }} disabled={false} onChange={change} />);
    await act(async () => render(fixture.color));
    const input = container.querySelector('input[type=color]') as HTMLInputElement;
    await act(async () => {
      input.value = '#205080';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => render('#0000ff'));
    expect(input.value).toBe('#205080');
    expect(change).not.toHaveBeenCalled();
    await act(async () => (container.querySelector('.save-color') as HTMLButtonElement).click());
    expect(change).toHaveBeenCalledExactlyOnceWith({ on: true, color: '#409fff', mode: 'color' });
  });
});
