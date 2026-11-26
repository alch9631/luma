import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { colorTone, kelvinToHex } from '../lib/light-color';
import type { Light } from '../lib/types';
import { Slider } from './Controls';

type Press = { id: number; x: number; y: number; gesture?: 'drag' | 'hold' };

export function IOSLightTile({ light, icon: Icon, disabled, onToggle, onDetails, onBrightness }: {
  light: Light; icon: LucideIcon; disabled: boolean; onToggle: () => void; onDetails: () => void; onBrightness: (value: number) => void;
}) {
  const canPower = !disabled && light.available;
  const canDim = canPower && light.supportsBrightness;
  const lit = light.available && light.on;
  const value = lit ? (light.supportsBrightness ? light.brightness : 100) : 0;
  const [draft, setDraft] = useState<number | null>(null);
  const level = draft ?? value;
  const press = useRef<Press | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const suppressClick = useRef(false);
  const tint = !lit ? 'var(--primary)' : light.mode === 'color' ? colorTone(light.color) : kelvinToHex(light.temperature);
  const state = !light.available ? 'Unavailable' : draft !== null ? level + '%' : !lit ? 'Off' : light.supportsBrightness ? value + '%' : 'On';
  const subtitle = light.available ? light.room + ' · ' + state : state;

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const active: Press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    press.current = active;
    suppressClick.current = false;
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      active.gesture = 'hold';
      suppressClick.current = true;
      onDetails();
    }, 500);
  }

  function brightnessAt(event: PointerEvent<HTMLButtonElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - left) / Math.max(1, width);
    const fraction = getComputedStyle(event.currentTarget).direction === 'rtl' ? 1 - position : position;
    return Math.max(1, Math.min(100, Math.round(fraction * 100)));
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = press.current;
    if (!active || active.id !== event.pointerId || active.gesture === 'hold') return;
    if (!active.gesture) {
      const dx = Math.abs(event.clientX - active.x), dy = Math.abs(event.clientY - active.y);
      if (Math.max(dx, dy) < 10) return;
      window.clearTimeout(holdTimer.current);
      suppressClick.current = true;
      if (!canDim || dy >= dx) { press.current = null; return; }
      active.gesture = 'drag';
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setDraft(brightnessAt(event));
  }

  function setBrightness(brightness: number) {
    setDraft(null);
    const next = Math.max(1, brightness);
    if (canDim && next !== value) onBrightness(next);
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = press.current;
    if (!active || active.id !== event.pointerId) return;
    window.clearTimeout(holdTimer.current);
    press.current = null;
    if (!commit) suppressClick.current = true;
    if (commit && active.gesture === 'drag') setBrightness(brightnessAt(event));
    else setDraft(null);
  }

  return <article role="listitem" className={'light-card ios-light-tile ' + (lit ? 'light-on' : 'light-off') + (light.available ? '' : ' unavailable')}>
    <button type="button" className="light-details light-tile-track" aria-label={light.name + ', ' + state}
      style={{ '--level': level + '%', '--lamp-tint': tint } as CSSProperties}
      aria-pressed={lit} aria-disabled={!canPower} aria-keyshortcuts="Shift+F10"
      onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)} onPointerLeave={event => {
        if (press.current?.gesture !== 'drag') finish(event, false);
      }} onContextMenu={event => {
        event.preventDefault();
        window.clearTimeout(holdTimer.current);
        if (press.current?.gesture !== 'hold') onDetails();
        if (press.current) press.current.gesture = 'hold';
        suppressClick.current = true;
      }} onKeyDown={event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          onDetails();
        }
      }} onClick={event => {
        if (canPower && (!suppressClick.current || event.detail === 0)) onToggle();
        suppressClick.current = false;
      }}>
      <span className="light-tile-fill" aria-hidden="true" />
      <span className="light-tile-sun" aria-hidden="true">{light.supportsBrightness ? <Sun /> : <Icon />}</span>
    </button>
    <span className="light-tile-caption" aria-hidden="true">
      <span className="light-name">{light.name}</span><span className="light-meta">{subtitle}</span>
    </span>
    {light.supportsBrightness && <Slider className="light-tile-slider" label={light.name + ' brightness'} min={0} value={value} disabled={!canDim} onCommit={setBrightness} />}
    <button type="button" className="light-tile-options" onClick={onDetails}>{light.name} options</button>
  </article>;
}
