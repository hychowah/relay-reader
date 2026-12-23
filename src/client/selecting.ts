// What the user selects with the browser's own selection, for both kinds of page.
import type { MovedEnd } from "./surface.ts";

/** Reports what the user selects inside `el` once it rests, so the tools do not chase the finger, and null when nothing
 *  is selected. A selection elsewhere on the screen is not reported. Returns a function that stops it. */
export function selections(el: HTMLElement, report: (s: { range: Range; at: MovedEnd | null } | null) => void): () => void {
  let timer = 0, down = false;
  const read = () => {
    const sel = getSelection(); if (!sel?.rangeCount || sel.isCollapsed) return report(null); const range = sel.getRangeAt(0); if (!el.contains(range.commonAncestorContainer)) return;
    report({ range, at: endOnScreen(range, movedSide(sel, range), el) });
  };
  const rest = (ms: number) => { clearTimeout(timer); timer = window.setTimeout(read, ms); };
  const changed = () => { clearTimeout(timer); if (!down) rest(220); }, press = () => { down = true; }, lift = () => { down = false; rest(20); };
  document.addEventListener("selectionchange", changed); el.addEventListener("pointerdown", press); window.addEventListener("pointerup", lift); window.addEventListener("pointercancel", lift);
  return () => { clearTimeout(timer); document.removeEventListener("selectionchange", changed); el.removeEventListener("pointerdown", press); window.removeEventListener("pointerup", lift); window.removeEventListener("pointercancel", lift); };
}
/** The end of a selection that moved last: the one being dragged. */
export const movedSide = (sel: Selection, range: Range): MovedEnd["side"] => sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset ? "start" : "end";
/** The first or last line of a range that shows in `el`, or null if none of the range does. */
function endOnScreen(range: Range, side: MovedEnd["side"], el: HTMLElement): MovedEnd | null {
  const h = el.getBoundingClientRect(), seen = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1 && r.right > h.left && r.left < h.right && r.bottom > h.top && r.top < h.bottom), rect = side === "start" ? seen[0] : seen.at(-1);
  return rect ? { side, rect } : null;
}
