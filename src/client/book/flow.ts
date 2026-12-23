// Lays out one chapter of an ebook as pages or as a scroll, and maps between screen and text offsets.
// The page's own element scrolls in whole pages, so nothing here depends on the text size or typeface.
import type { Position, Span } from "../../shared/types.ts";
import { calm, frames, light, lineBoxes, type MarkLike, type Place } from "../surface.ts";

export interface Layout { scroll: boolean; vertical: boolean; gap: number }
export interface FlowEvents { onPlace(p: Place, by: "user" | "jump" | "layout"): void }
const NAMES = ["yellow", "blue", "pink", "orange"] as const;

export class Flow {
  readonly #host: HTMLElement; readonly #body: HTMLElement; readonly #load: (s: number) => Promise<string>; readonly #count: number; readonly #events: FlowEvents;
  #nodes: Text[] = []; #starts: number[] = []; #length = 0; #section = -1; #anchor = 0; #pages = 1; #page = 0; #columns = 1; #marks: MarkLike[] = []; #lamp: { span: Span; element: HTMLElement } | null = null;
  #layout: Layout = { scroll: false, vertical: false, gap: 72 }; #turning: Animation | null = null; #observer: ResizeObserver; #ticket = 0; #scrollTimer = 0; #quiet = false; #convert: ((s: string) => string) | null = null;

  constructor(host: HTMLElement, count: number, load: (s: number) => Promise<string>, events: FlowEvents) {
    this.#host = host; this.#count = count; this.#load = load; this.#events = events;
    this.#body = document.createElement("div"); this.#body.className = "bk"; host.replaceChildren(this.#body);
    let size = ""; this.#observer = new ResizeObserver(() => { const now = `${host.clientWidth}x${host.clientHeight}`; if (now !== size) { size = now; this.relayout(); } }); this.#observer.observe(host);
    host.addEventListener("scroll", this.#onScroll, { passive: true });
  }
  destroy() { this.#observer.disconnect(); this.#host.removeEventListener("scroll", this.#onScroll); clearTimeout(this.#scrollTimer); this.#ticket++; for (const n of NAMES) CSS.highlights?.delete(`hl-${n}`); CSS.highlights?.delete("hl-note"); this.#body.remove(); }
  get section() { return this.#section; }
  get body() { return this.#body; }
  get atStart() { return this.#section === 0 && (this.#layout.scroll ? this.#pos() < 2 : this.#page === 0); }
  get atEnd() { return this.#section === this.#count - 1 && (this.#layout.scroll ? this.#pos() + this.#span() >= this.#extent() - 2 : this.#page >= this.#pages - 1); }
  /** The chapter goes on after the page shown. In a scroll there is no page to turn. */
  get pageFollows() { return !this.#layout.scroll && this.#page < this.#pages - 1; }

  // Text
  async #open(s: number) {
    if (s === this.#section) return true;
    const ticket = ++this.#ticket, html = await this.#load(s); if (ticket !== this.#ticket) return false;
    const doc = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml">${html}</div>`, "application/xhtml+xml");
    if (doc.querySelector("parsererror")) throw new Error("This chapter could not be shown.");
    this.unlight(); this.#body.replaceChildren(...[...doc.documentElement.childNodes].map((n) => document.importNode(n, true))); this.#section = s;
    this.#nodes = []; this.#starts = []; this.#length = 0; const w = document.createTreeWalker(this.#body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode as Text; this.#nodes.push(n); this.#starts.push(this.#length); this.#length += n.length; if (this.#convert) n.data = this.#same(n.data); }
    for (const img of this.#body.querySelectorAll("img")) img.addEventListener("load", () => this.relayout(), { once: true });
    return true;
  }
  #same(s: string) { const c = this.#convert!(s); return c.length === s.length ? c : [...s].map((x) => { const y = this.#convert!(x); return y.length === x.length ? y : x; }).join(""); }
  /** Shows the text in the other script. Always the same length, so places and highlights hold. */
  setConvert(f: ((s: string) => string) | null) { if (f === this.#convert) return; this.#convert = f; const s = this.#section; if (s < 0) return; this.#section = -1; void this.goTo({ s, o: this.#anchor }, "layout"); }
  #point(o: number, end = false): [Text, number] | null {
    if (!this.#nodes.length) return null; let lo = 0, hi = this.#nodes.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (end ? this.#starts[m] < o : this.#starts[m] <= o) lo = m; else hi = m - 1; }
    return [this.#nodes[lo], Math.max(0, Math.min(this.#nodes[lo].length, o - this.#starts[lo]))];
  }
  range(o: number, e: number): Range | null { const a = this.#point(o), b = this.#point(e, true); if (!a || !b) return null; const r = document.createRange(); r.setStart(...a); r.setEnd(...b); return r; }
  text(o: number, e: number) { return this.#nodes.map((n) => n.data).join("").slice(o, e); }
  /** The offset just past the character at a point in the window. */
  endAt(x: number, y: number): number | null {
    const at = document.caretRangeFromPoint(x, y), o = at && this.offset(at.startContainer, at.startOffset); if (o === null) return null; // The caret goes to the nearer side of the character.
    const b = [...this.range(o, Math.min(this.#length, o + 1))?.getClientRects() ?? []]; return b.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) ? o + 1 : o;
  }
  offset(node: Node, at: number): number | null {
    if (!this.#body.contains(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) { const i = this.#nodes.indexOf(node as Text); return i < 0 ? null : this.#starts[i] + at; }
    const r = document.createRange(); r.setStart(this.#body, 0); r.setEnd(node, at); let n = 0;
    for (let i = 0; i < this.#nodes.length; i++) { if (r.comparePoint(this.#nodes[i], 0) > 0) break; n = this.#starts[i] + (r.comparePoint(this.#nodes[i], this.#nodes[i].length) <= 0 ? this.#nodes[i].length : 0); }
    return n;
  }

  // Layout. "Along" is the way pages follow each other: sideways, or down when the text itself runs down.
  #along() { return this.#layout.scroll ? !this.#layout.vertical : this.#layout.vertical; } // true: scrolls down
  #pos() { return this.#along() ? this.#host.scrollTop : Math.abs(this.#host.scrollLeft); }
  #span() { return this.#along() ? this.#host.clientHeight : this.#host.clientWidth; }
  #extent() { return this.#along() ? this.#host.scrollHeight : this.#host.scrollWidth; }
  #step() { return this.#span() + this.#layout.gap; }
  setLayout(l: Layout) { this.#layout = l; this.relayout(); }
  relayout() {
    const h = this.#host, b = this.#body, { scroll, vertical, gap } = this.#layout, W = h.clientWidth, H = h.clientHeight; if (!W || !H) return;
    h.classList.toggle("scrolling", scroll); b.classList.toggle("vertical", vertical);
    this.#columns = !scroll && !vertical && W >= 820 ? 2 : 1;
    const width = this.#columns === 2 ? (W - gap) / 2 : vertical ? H : W;
    b.style.cssText = scroll ? "" : `${vertical ? `width:${W}px;height:${H}px` : `height:${H}px`};column-width:${Math.floor(width * 100) / 100}px;column-gap:${gap}px;column-fill:auto;--pw:${this.#columns === 2 ? width : W}px;--ph:${H}px`;
    if (this.#section < 0) return;
    this.#measure(); this.#settle(this.#anchor); this.#relight(); this.#events.onPlace(this.place(), "layout");
  }
  #measure() { this.#pages = this.#layout.scroll ? 1 : Math.max(1, Math.round((this.#extentOfText() + this.#layout.gap) / this.#step())); }
  #extentOfText() { const down = this.#along(); const b = this.#body.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(this.#body); const c = r.getBoundingClientRect(); const far = down ? c.bottom - b.top : c.right - b.left; return Math.max(this.#span(), Math.ceil((far - 1) / this.#step()) * this.#step() - this.#layout.gap); }
  /** How far along the chapter a character sits. */
  #whereIs(o: number): number {
    const r = this.range(o, Math.min(this.#length, o + 1)); const q = r && [...r.getClientRects()].find((x) => x.width + x.height > 0) || r?.startContainer.parentElement?.getBoundingClientRect(); if (!q) return 0; const h = this.#host.getBoundingClientRect();
    if (this.#along()) return q.top - h.top + this.#host.scrollTop;
    return this.#layout.scroll && this.#layout.vertical ? h.right - q.right - this.#host.scrollLeft : q.left - h.left + this.#host.scrollLeft;
  }
  #pageAt(o: number) { return Math.max(0, Math.min(this.#pages - 1, Math.floor((this.#whereIs(o) + 2) / this.#step()))); }
  #moveTo(x: number) { this.#quiet = true; if (this.#along()) this.#host.scrollTop = x; else this.#host.scrollLeft = this.#layout.scroll && this.#layout.vertical ? -x : x; requestAnimationFrame(() => requestAnimationFrame(() => { this.#quiet = false; })); }
  #settle(o: number) { if (this.#layout.scroll) this.#moveTo(o <= 0 ? 0 : Math.max(0, this.#whereIs(o) - 24)); else { this.#page = this.#pageAt(o); this.#moveTo(this.#page * this.#step()); } }
  /** The first character at or past a distance along the chapter. */
  #firstFrom(x: number) { let lo = 0, hi = this.#length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.#whereIs(m) < x) lo = m + 1; else hi = m; } return Math.min(lo, Math.max(0, this.#length - 1)); }
  place(): Place {
    const s = this.#section, start = this.#layout.scroll ? this.#pos() : this.#page * this.#step(); const last = this.#layout.scroll ? start + this.#span() >= this.#extent() - 2 : this.#page >= this.#pages - 1;
    const from = start < 2 ? 0 : this.#firstFrom(start - 2); return { from: { s, o: from }, to: { s, o: last ? this.#length : Math.max(from, this.#firstFrom(start + this.#span()) ) } };
  }

  // Movement
  async goTo(p: Position, by: "user" | "jump" | "layout" = "jump") {
    const s = Math.max(0, Math.min(this.#count - 1, p.s)), other = s !== this.#section; if (!await this.#open(s)) return;
    this.#anchor = p.o; const old = this.#page;
    if (other) this.relayout(); else { this.#settle(p.o); }
    this.#draw(); await document.fonts.ready; if (other) { this.#measure(); this.#settle(this.#anchor); }
    if (by === "jump" && !calm() && (other || old !== this.#page || this.#layout.scroll)) this.#body.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    this.#relight(); this.#events.onPlace(this.place(), by);
  }
  async turn(way: 1 | -1) {
    this.unlight();
    if (this.#layout.scroll) {
      const pos = this.#pos(), end = this.#extent() - this.#span();
      if (way > 0 ? pos >= end - 2 : pos <= 2) return this.#cross(way);
      const to = Math.max(0, Math.min(end, pos + way * (this.#span() - 60))); this.#host.scrollTo({ [this.#along() ? "top" : "left"]: !this.#along() ? -to : to, behavior: calm() ? "auto" : "smooth" }); return;
    }
    const to = this.#page + way; if (to < 0 || to >= this.#pages) return this.#cross(way);
    this.#page = to; this.#moveTo(to * this.#step()); this.#slide(way); const place = this.place(); this.#anchor = place.from.o; this.#events.onPlace(place, "user");
  }
  async #cross(way: 1 | -1) {
    const s = this.#section + way; if (s < 0 || s >= this.#count) return; if (!await this.#open(s)) return;
    this.#anchor = way > 0 ? 0 : Math.max(0, this.#length - 1); this.relayout(); this.#draw(); this.#slide(way);
    const place = this.place(); if (!this.#layout.scroll) this.#anchor = place.from.o; this.#events.onPlace(place, "user");
  }
  #slide(way: 1 | -1) {
    this.#turning?.cancel(); if (calm()) return; const d = way * (this.#layout.vertical ? -1 : 1) * Math.min(56, this.#host.clientWidth * 0.12);
    this.#turning = this.#body.animate([{ transform: `translateX(${d}px)`, opacity: 0.1 }, { transform: "none", opacity: 1 }], { duration: 190, easing: "cubic-bezier(.2,.7,.2,1)" });
  }
  #onScroll = () => {
    if (!this.#layout.scroll) { const x = this.#page * this.#step(); if (!this.#quiet && Math.abs(this.#pos() - x) > 1) this.#moveTo(x); return; } // Selecting past the edge must not move the page.
    if (this.#quiet) return; clearTimeout(this.#scrollTimer); this.#scrollTimer = window.setTimeout(() => { const p = this.place(); this.#anchor = p.from.o; this.#events.onPlace(p, "user"); }, 140);
  };

  // Highlights are drawn by the browser on the text itself, so they follow every change of layout.
  setMarks(marks: MarkLike[]) { this.#marks = marks; this.#draw(); }
  #draw() {
    if (!CSS.highlights || this.#section < 0) return; const here = this.#marks.filter((m) => m.kind === "highlight" && m.s === this.#section && !m.area);
    const set = (name: string, list: MarkLike[]) => { const rs = list.flatMap((m) => this.range(m.o, m.e) ?? []); if (rs.length) CSS.highlights.set(name, new Highlight(...rs)); else CSS.highlights.delete(name); };
    for (const n of NAMES) set(`hl-${n}`, here.filter((m) => m.color === n)); set("hl-note", here.filter((m) => m.note));
  }
  markAt(x: number, y: number): string | null { for (const m of this.#marks) if (m.kind === "highlight" && m.s === this.#section) for (const r of this.range(m.o, m.e)?.getClientRects() ?? []) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return m.id; return null; }

  async show(span: Span, signal?: AbortSignal): Promise<HTMLElement> {
    this.unlight(); await this.goTo(span); signal?.throwIfAborted(); if (this.#section !== span.s || span.o >= this.#length) throw new Error("That passage is not in this book.");
    if (!calm()) await new Promise((ok) => setTimeout(ok, 140)); signal?.throwIfAborted();
    const { element, done } = this.#lightUp(span); this.#lamp = { span, element }; await done; await frames(); signal?.throwIfAborted(); return element;
  }
  #lightUp(span: Span) {
    const b = this.#body.getBoundingClientRect(), h = this.#host.getBoundingClientRect(), all = lineBoxes(this.range(span.o, Math.min(span.e, this.#length))!.getClientRects(), this.#layout.vertical);
    const seen = all.filter((r) => r.left < h.right && r.left + r.width > h.left && r.top < h.bottom && r.top + r.height > h.top);
    const boxes = (seen.length ? seen : all).map((r) => ({ ...r, left: r.left - b.left, top: r.top - b.top })); if (this.#layout.vertical) return light(this.#body, boxes, true);
    const W = this.#host.clientWidth, w = this.#columns === 2 ? (W - this.#layout.gap) / 2 : W, step = w + this.#layout.gap, at = this.#layout.scroll ? [0] : boxes.map((r) => Math.floor((r.left + 1) / step)), first = Math.min(...at);
    return light(this.#body, boxes, false, { left: first * step, width: (Math.max(...at) - first) * step + w });
  }
  #relight() { if (!this.#lamp) return; const { span } = this.#lamp; this.#lamp.element.remove(); if (span.s !== this.#section) { this.#lamp = null; return; } const { element } = this.#lightUp(span); element.getAnimations({ subtree: true }).forEach((a) => a.finish()); this.#lamp = { span, element }; }
  get lamp() { return this.#lamp?.element ?? null; }
  unlight() { this.#lamp?.element.remove(); this.#lamp = null; }
}
