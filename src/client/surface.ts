// What the reader needs from a page of either kind. The book page and the PDF page both provide it, so highlights,
// search, the agent and the reading place are written once.
import type { Area, Color, Mark, Position, Span } from "../shared/types.ts";

/** The end of a selection that moved last, and the visible line nearest to it, in window pixels. */
export interface MovedEnd { side: "start" | "end"; rect: DOMRect }
export interface Selected { span: Span; quote: string; area: Area | null; /** The tools keep clear of this. Null when none of the selection is on the page shown. */ at: MovedEnd | null;
  /** Takes the selection to the end of this page and turns to the next. Missing where it cannot go on. */
  carryOn?(): void;
  /** It has been carried over a page: a tap now sets where it ends. */
  carried?: boolean;
}
export interface Place { from: Position; to: Position; label?: string }
export interface SurfaceEvents {
  onPlace(place: Place, by: "user" | "jump" | "layout"): void;
  onSelect(selected: Selected | null): void;
  onMark(id: string): void;
  /** A link inside the book. */
  onLink(to: Position): void;
  /** A tap on the middle of the page. */
  onTap(): void;
}
export interface Surface {
  goTo(to: Position, options?: { quiet?: boolean }): Promise<void>;
  /** Turns to a passage and lights it up. Resolves when the movement has settled. */
  show(span: Span, signal?: AbortSignal): Promise<HTMLElement>;
  unlight(): void;
  next(): void;
  prev(): void;
  clearSelection(): void;
  copyImage?(area: Area): Promise<"copied" | "opened">;
}
export type MarkLike = Pick<Mark, "id" | "s" | "o" | "e" | "color" | "note" | "area" | "kind">;
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const frames = (n = 2) => new Promise<void>((ok) => { const step = () => n-- > 0 ? requestAnimationFrame(step) : ok(); step(); });
export const colorName: Record<Color, string> = { yellow: "y", blue: "b", pink: "p", orange: "o" };

/** Joins the boxes of one line, so a highlight is one stroke a line whatever the markup inside it. */
export function lineBoxes(rects: Iterable<DOMRect>, vertical = false): { left: number; top: number; width: number; height: number }[] {
  const out: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const r of rects) {
    if (r.width < 1 || r.height < 1) continue;
    const last = out.find((l) => vertical ? Math.min(l.right, r.right) - Math.max(l.left, r.left) > Math.min(l.right - l.left, r.width) * 0.5 && r.top <= l.bottom + r.width * 1.5 && r.bottom >= l.top - r.width * 1.5
      : Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) > Math.min(l.bottom - l.top, r.height) * 0.5 && r.left <= l.right + r.height * 1.5 && r.right >= l.left - r.height * 1.5);
    if (last) { last.left = Math.min(last.left, r.left); last.right = Math.max(last.right, r.right); last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); }
    else out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return out.map((l) => ({ left: l.left, top: l.top, width: l.right - l.left, height: l.bottom - l.top }));
}
/** The agent's light: each line is drawn in reading order, then rests as a soft wash. `lane` is the width of the text around it:
 * the explanation is placed beside or below the lane, so it does not cover the rest of the sentence. */
export function light(parent: HTMLElement, boxes: { left: number; top: number; width: number; height: number }[], vertical = false, lane?: { left: number; width: number }): { element: HTMLElement; done: Promise<unknown> } {
  const element = document.createElement("div"); element.className = "lamp"; element.setAttribute("aria-hidden", "true");
  const x = Math.min(...boxes.map((b) => b.left)), y = Math.min(...boxes.map((b) => b.top));
  Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(...boxes.map((b) => b.left + b.width)) - x}px`, height: `${Math.max(...boxes.map((b) => b.top + b.height)) - y}px` });
  if (lane) { const b = document.createElement("b"); b.className = "lane"; Object.assign(b.style, { left: `${lane.left - x}px`, width: `${lane.width}px` }); element.append(b); }
  parent.append(element); const still = calm(); const step = Math.min(110, 700 / boxes.length); const running: Promise<unknown>[] = [];
  boxes.forEach((b, i) => {
    const line = document.createElement("i"); Object.assign(line.style, { left: `${b.left - x - 3}px`, top: `${b.top - y - 1}px`, width: `${b.width + 6}px`, height: `${b.height + 2}px`, transformOrigin: vertical ? "top" : "left" }); element.append(line);
    if (!still) running.push(line.animate([{ transform: vertical ? "scaleY(0)" : "scaleX(0)", opacity: 1 }, { transform: "none", opacity: 1 }], { duration: 320, delay: i * step, easing: "cubic-bezier(.2,.7,.2,1)", fill: "backwards" }).finished.catch(() => {}));
  });
  return { element, done: Promise.all(running) };
}
