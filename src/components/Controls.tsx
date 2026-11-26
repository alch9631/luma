import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { X } from 'lucide-react';
import { modalVisibilityChanged } from '../lib/ios-navigation';

export function Slider({ id, value, min = 1, max = 100, label, disabled = false, className = '', style, onDraftChange, onCommit }: { id?: string; value: number; min?: number; max?: number; label: string; disabled?: boolean; className?: string; style?: CSSProperties; onDraftChange?: (value: number) => void; onCommit: (value: number) => void }) {
  const clamp = (next: number) => Math.min(max, Math.max(min, Number.isFinite(next) ? next : min));
  const [draft, setDraft] = useState(() => clamp(value));
  const latest = useRef(clamp(value));
  const lastCommit = useRef(clamp(value));
  const interacting = useRef(false);
  const controlled = useRef(value);
  const draftListener = useRef(onDraftChange);
  draftListener.current = onDraftChange;
  controlled.current = value;
  useEffect(() => {
    if (!interacting.current || disabled) {
      const next = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
      interacting.current = false;
      setDraft(next); latest.current = next; lastCommit.current = next; draftListener.current?.(next);
    }
  }, [value, min, max, disabled]);
  const commit = () => {
    interacting.current = false;
    if (!disabled && lastCommit.current !== latest.current) {
      lastCommit.current = latest.current;
      onCommit(latest.current);
    }
  };
  const cancel = () => {
    if (!interacting.current) return;
    interacting.current = false;
    latest.current = clamp(controlled.current);
    lastCommit.current = latest.current;
    setDraft(latest.current); draftListener.current?.(latest.current);
  };
  return <input id={id} className={`slider ${className}`} type="range" aria-label={label} aria-valuetext={`${clamp(draft)}${max > 100 ? ' K' : '%'}`} min={min} max={max} value={clamp(draft)} disabled={disabled} style={{ '--progress': `${max > min ? (clamp(draft) - min) / (max - min) * 100 : 0}%`, ...style } as CSSProperties}
    onPointerDown={event => { if (!disabled) { interacting.current = true; event.currentTarget.setPointerCapture?.(event.pointerId); } }}
    onChange={event => { interacting.current = true; latest.current = +event.target.value; setDraft(latest.current); draftListener.current?.(latest.current); }}
    onPointerUp={commit} onPointerCancel={cancel} onLostPointerCapture={cancel}
    onKeyUp={event => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) commit(); }} onBlur={commit} />;
}
export function Toggle({ on, label, disabled, onClick, icon }: { on: boolean; label: string; disabled?: boolean; onClick: () => void; icon?: ReactNode }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`toggle ${on ? 'is-on' : ''}`} onClick={onClick}>{icon ?? <span aria-hidden="true" />}</button>;
}
export function Modal({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdropStart = useRef(false);
  useLayoutEffect(() => {
    const current = ref.current;
    current?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const announce = () => queueMicrotask(() => document.dispatchEvent(new Event(modalVisibilityChanged)));
    announce();
    return () => { current?.close(); document.body.style.overflow = overflow; announce(); };
  }, []);
  function outside(x: number, y: number) {
    const rect = ref.current?.getBoundingClientRect();
    return !!rect && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom);
  }
  return <dialog ref={ref} className="modal" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }} onPointerDown={event => { backdropStart.current = event.target === event.currentTarget && outside(event.clientX, event.clientY); }} onClick={event => { if (backdropStart.current && event.target === event.currentTarget && outside(event.clientX, event.clientY)) onClose(); backdropStart.current = false; }}>
    <div className="modal-inner"><header className="modal-heading"><div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20} /></button></header>{children}</div>
  </dialog>;
}
