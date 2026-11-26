import { useLayoutEffect, useRef, useState } from 'react';
import type { Light } from './types';

export function useHomeLights(lights: Light[], enabled: boolean) {
  const container = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(1);
  const [page, setPage] = useState(0);
  const measuredCapacity = useRef(1);

  useLayoutEffect(() => {
    if (!enabled || !container.current) return;
    const element = container.current;
    const measure = () => {
      const style = getComputedStyle(element);
      const columns = Number(style.getPropertyValue('--home-light-columns')) || 1;
      const rowHeight = parseFloat(style.getPropertyValue('--home-light-row')) || 110;
      const next = element.clientHeight > 0 ? Math.max(1, Math.floor(element.clientHeight / rowHeight)) * columns : Math.max(1, lights.length);
      if (next !== measuredCapacity.current) {
        measuredCapacity.current = next;
        setCapacity(next);
        setPage(0);
      }
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [enabled, lights.length]);

  const pages = Math.max(1, Math.ceil(lights.length / capacity));
  const current = Math.min(page, pages - 1);
  return {
    container,
    lights: enabled ? lights.slice(current * capacity, (current + 1) * capacity) : lights,
    page: current,
    pages,
    previous: () => setPage(Math.max(0, current - 1)),
    next: () => setPage(Math.min(pages - 1, current + 1)),
  };
}
