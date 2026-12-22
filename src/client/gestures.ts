/** Calls back with 1 for a swipe to the left (the next page) and -1 for one to the right. */
export function swipes(el: HTMLElement, turn: (way: 1 | -1) => void): () => void {
  let from: { x: number; y: number; t: number } | null = null;
  const start = (e: TouchEvent) => { from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null; };
  const end = (e: TouchEvent) => {
    if (!from || getSelection()?.isCollapsed === false) return; const t = e.changedTouches[0], dx = t.clientX - from.x, dy = t.clientY - from.y;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.6 && e.timeStamp - from.t < 700) turn(dx < 0 ? 1 : -1); from = null;
  };
  el.addEventListener("touchstart", start, { passive: true }); el.addEventListener("touchend", end, { passive: true });
  return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchend", end); };
}
