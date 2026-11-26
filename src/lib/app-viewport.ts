/** Keep the app frame aligned with the visible viewport, including iOS keyboard pans. */
export function bindAppViewport() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let frame = 0;
  function measure() {
    frame = 0;
    // Pinch zoom must magnify the existing layout, rather than resize and reflow it.
    if (viewport && viewport.scale !== 1) return;
    const height = viewport?.height || window.innerHeight;
    if (!Number.isFinite(height) || height <= 0) return;
    root.style.setProperty('--app-height', `${height}px`);
    root.style.setProperty('--app-top', `${viewport?.offsetTop || 0}px`);
    root.style.setProperty('--app-left', `${viewport?.offsetLeft || 0}px`);
    root.style.setProperty('--app-width', `${viewport?.width || window.innerWidth}px`);
  }
  function schedule() { if (!frame) frame = window.requestAnimationFrame(measure); }
  function resume() { if (document.visibilityState === 'visible') schedule(); }
  measure();
  window.addEventListener('resize', schedule);
  window.addEventListener('pageshow', schedule);
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  document.addEventListener('visibilitychange', resume);
  return () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('pageshow', schedule);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
    document.removeEventListener('visibilitychange', resume);
    for (const property of ['--app-height', '--app-top', '--app-left', '--app-width']) root.style.removeProperty(property);
  };
}
