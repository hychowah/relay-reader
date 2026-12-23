// The user's selection in the open chapter, and turning the page under it.
import { movedSide, selections } from "../selecting.ts";
import type { Selected } from "../surface.ts";
import type { Flow } from "./flow.ts";

/** How long the end of a selection is held at the end of the page before the page turns. */
const HOLD = 700;
/** Reports the selection in the open chapter. Held at the end of the page, it goes on: the page turns and the browser's
 *  own drag continues there. Returns a function that stops it. */
export function bookSelection(host: HTMLElement, flow: Flow, report: (s: Selected | null) => void): () => void {
  const deaf = selections(host, (sel) => {
    const o = sel && flow.offset(sel.range.startContainer, sel.range.startOffset), e = sel && flow.offset(sel.range.endContainer, sel.range.endOffset), quote = getSelection()!.toString().trim();
    report(!sel || o === null || e === null || e <= o || !quote ? null : { span: { s: flow.section, o, e }, quote, area: null, at: sel.at });
  });
  // One turn for each time the end arrives, so a finger still resting there does not run through the book. Dragging the
  // phone's handles sends no pointer events, so lifting the finger there cannot be seen: a selection left at the end of the
  // page turns it once. A mouse button let go stops the wait.
  let timer = 0, turned = false;
  const atEnd = () => { const s = getSelection(); if (!s?.rangeCount || s.isCollapsed) return false; const r = s.getRangeAt(0); if (movedSide(s, r) === "start") return false; const e = flow.offset(r.endContainer, r.endOffset); return e !== null && flow.pageEndsAt(e); };
  const moved = () => { clearTimeout(timer); if (!atEnd()) turned = false; else if (!turned) timer = window.setTimeout(() => { if (atEnd()) { turned = true; void flow.turn(1); } }, HOLD); };
  const lift = () => clearTimeout(timer);
  document.addEventListener("selectionchange", moved); window.addEventListener("pointerup", lift);
  return () => { deaf(); clearTimeout(timer); document.removeEventListener("selectionchange", moved); window.removeEventListener("pointerup", lift); };
}
