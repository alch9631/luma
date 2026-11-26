// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal, Slider } from '../src/components/Controls';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function changeRange(value: string) {
  await act(async () => {
    const input = container.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('slider interaction', () => {
  it('keeps a drag intact when a state poll arrives and commits it once', async () => {
    const commit = vi.fn();
    await act(async () => root.render(<Slider value={30} label="Brightness" onCommit={commit} />));
    await changeRange('75');
    await act(async () => root.render(<Slider value={45} label="Brightness" onCommit={commit} />));
    const input = container.querySelector('input')!;
    expect(input.value).toBe('75');
    await act(async () => { input.dispatchEvent(new Event('pointerup', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(commit).toHaveBeenCalledExactlyOnceWith(75);
    await act(async () => root.render(<Slider value={75} label="Brightness" onCommit={commit} />));
    expect(input.value).toBe('75');
  });
  it('discards a cancelled touch instead of sending an accidental command on blur', async () => {
    const commit = vi.fn();
    await act(async () => root.render(<Slider value={30} label="Brightness" onCommit={commit} />));
    await changeRange('80');
    const input = container.querySelector('input')!;
    await act(async () => { input.dispatchEvent(new Event('pointercancel', { bubbles: true })); input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(input.value).toBe('30');
    expect(commit).not.toHaveBeenCalled();
  });
  it('does not commit a draft after the connection disables controls', async () => {
    const commit = vi.fn();
    await act(async () => root.render(<Slider value={30} label="Brightness" onCommit={commit} />));
    await changeRange('80');
    await act(async () => root.render(<Slider value={30} label="Brightness" disabled onCommit={commit} />));
    await act(async () => container.querySelector('input')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    expect(commit).not.toHaveBeenCalled();
  });
  it('handles a fixed range without generating an invalid progress value', async () => {
    await act(async () => root.render(<Slider value={2700} min={2700} max={2700} label="Temperature" onCommit={vi.fn()} />));
    expect(container.querySelector('input')!.style.getPropertyValue('--progress')).toBe('0%');
  });
});

describe('modal dismissal', () => {
  it('keeps the dialog open when clicking its own padding and closes on a backdrop click', async () => {
    const close = vi.fn();
    await act(async () => root.render(<Modal title="Light" onClose={close}>Controls</Modal>));
    const dialog = container.querySelector('dialog')!;
    dialog.getBoundingClientRect = () => ({ left: 10, top: 10, right: 410, bottom: 310, width: 400, height: 300, x: 10, y: 10, toJSON() {} });
    await act(async () => {
      dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 20 }));
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }));
    });
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
    });
    expect(close).toHaveBeenCalledOnce();
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => root.unmount());
    expect(document.body.style.overflow).toBe('');
    root = createRoot(container);
  });
});
