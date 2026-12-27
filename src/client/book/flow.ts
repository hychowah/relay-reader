// Lays out one chapter of an ebook as pages or as a scroll, and maps between screen and text offsets.
// The page's own element scrolls in whole pages, so nothing here depends on the text size or typeface.
import type { Position, Span } from "../../shared/types.ts";
import type { DevicePrefs } from "../device.ts";
import { calm, frames, light, lineBoxes, type MarkLike, type Place } from "../surface.ts";
import { decode } from "./decode.ts";

export interface Layout { scroll: boolean; vertical: boolean; gap: number }
export interface FlowEvents { onPlace(p: Place, by: "user" | "jump" | "layout"): void }
const NAMES = ["yellow", "blue", "pink", "orange"] as const;

export class Flow {
  readonly #host: HTMLElement; readonly #body: HTMLElement; readonly #load: (s: number) => Promise<string>; readonly #count: number; readonly #events: FlowEvents;
  #nodes: Text[] = []; #starts: number[] = []; #length = 0; #section = -1; #anchor = 0; #pages = 1; #page = 0; #columns = 1; #marks: MarkLike[] = []; #lamp: { span: Span; element: HTMLElement } | null = null;
  #layout: Layout = { scroll: false, vertical: false, gap: 72 }; #turning: Animation | null = null; #style: DevicePrefs["turn"] = "slide"; #observer: ResizeObserver; #ticket = 0; #scrollTimer = 0; #quiet = false; #kept: { height: number; window: string } | null = null; #gap = 72; #laid = ""; #convert: ((s: string) => string) | null = null;
  /** Tables and formulas that stand in no other one, and the boxes in which those wider than a column scroll, in the order of the text. */
  #wide: Element[] = []; #pans: HTMLElement[] = [];

  constructor(host: HTMLElement, count: number, load: (s: number) => Promise<string>, events: FlowEvents) {
    this.#host = host; this.#count = count; this.#load = load; this.#events = events;
    this.#body = document.createElement("div"); this.#body.className = "bk"; host.replaceChildren(this.#body);
    this.#observer = new ResizeObserver(() => this.#keepUp()); this.#observer.observe(host, { box: "border-box" });
    host.addEventListener("scroll", this.#onScroll, { passive: true }); this.#body.addEventListener("scroll", this.#onPan, { passive: true, capture: true });
    document.fonts.addEventListener("loadingdone", this.#onFont);
  }
  destroy() { document.fonts.removeEventListener("loadingdone", this.#onFont); this.#observer.disconnect(); this.#host.removeEventListener("scroll", this.#onScroll); clearTimeout(this.#scrollTimer); this.#ticket++; for (const n of NAMES) CSS.highlights?.delete(`hl-${n}`); CSS.highlights?.delete("hl-note"); this.#body.remove(); }
  get section() { return this.#section; }
  get body() { return this.#body; }
  get atStart() { return this.#section === 0 && (this.#layout.scroll ? this.#pos() < 2 : this.#page === 0); }
  get atEnd() { return this.#section === this.#count - 1 && (this.#layout.scroll ? this.#pos() + this.#span() >= this.#extent() - 2 : this.#page >= this.#pages - 1); }
  /** Whether at most two characters stand between an offset and the end of the page shown, and the chapter goes on.
   *  In a scroll there is no page to end. */
  pageEndsAt(o: number) {
    if (this.#layout.scroll || this.#page >= this.#pages - 1) return false;
    const third = /^\s*\S\s*\S\s*\S/.exec(this.range(o, Math.min(this.#length, o + 60))!.toString()); // Spaces between paragraphs have no place of their own.
    return !!third && this.#whereIs(o + third[0].length - 1) >= (this.#page + 1) * this.#step() - 2;
  }

  // Text
  async #open(s: number) {
    if (s === this.#section) return true;
    const ticket = ++this.#ticket, html = await this.#load(s); if (ticket !== this.#ticket) return false;
    const doc = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml">${html}</div>`, "application/xhtml+xml");
    if (doc.querySelector("parsererror")) throw new Error("This chapter could not be shown.");
    this.unlight(); this.#kept = null; this.#fit(); this.#body.replaceChildren(...[...doc.documentElement.childNodes].map((n) => document.importNode(n, true))); this.#section = s;
    this.#nodes = []; this.#starts = []; this.#length = 0; const w = document.createTreeWalker(this.#body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode as Text; this.#nodes.push(n); this.#starts.push(this.#length); this.#length += n.length; if (this.#convert) n.data = this.#same(n.data); }
    this.#pans = []; this.#wide = [...this.#body.querySelectorAll("table, math")].filter((e) => !e.parentElement!.closest("table, math"));
    for (const img of this.#body.querySelectorAll("img")) if (!img.style.aspectRatio) img.addEventListener("load", () => this.relayout(!!img.closest("table")), { once: true });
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
  #step() { return this.#span() + this.#gap; }
  #size() { return `${this.#host.clientWidth}x${this.#host.clientHeight}+${this.#gap}`; }
  /** A typeface, such as the one for formulas, comes when the first words need it, and is wider or narrower than what stood in for it. */
  #onFont = () => this.relayout();
  /** Lays the text out again if the room for it has changed. */
  #keepUp() { this.#fit(); if (this.#size() !== this.#laid) this.relayout(); }
  /** How a page turn looks. A change plays once on the page shown, so the user sees what they picked. */
  setTurn(style: DevicePrefs["turn"]) { if (style === this.#style) return; this.#style = style; if (this.#section >= 0) this.#leave(1)(); }
  setLayout(l: Layout) { this.#layout = l; this.#fit(); this.relayout(); }
  /** Once a page is turned, the chapter's pages do not grow when a bar over or under them goes: other words would come
   *  on the page, and the ones that moved back a page would never be read. The room left over is border, so it still takes
   *  taps; where pages follow downwards, the next one starts below it. A new chapter takes all the room, and so does a
   *  window of another size while it lasts. */
  #fit() {
    const h = this.#host, k = this.#kept, spare = k && !this.#layout.scroll && k.window === `${innerWidth}x${innerHeight}` ? h.offsetHeight - k.height : 0;
    h.style.borderBottom = spare > 0 ? `${spare}px solid transparent` : ""; this.#gap = this.#layout.gap + (this.#layout.vertical ? Math.max(0, spare) : 0);
  }
  /** Lays the text out for the size there is, and notes it in `#laid`: a bar that comes or goes is a change from that. Without `fold` no table or formula has changed its width. */
  relayout(fold = true) {
    const h = this.#host, b = this.#body, { scroll, vertical } = this.#layout, gap = this.#gap, W = h.clientWidth, H = h.clientHeight; if (!W || !H) return; if (this.#size() !== this.#laid) { this.#turning?.cancel(); fold = true; } this.#laid = this.#size();
    h.classList.toggle("scrolling", scroll); b.classList.toggle("vertical", vertical);
    this.#columns = !scroll && !vertical && W >= 820 ? 2 : 1;
    const width = this.#columns === 2 ? (W - gap) / 2 : vertical ? H : W;
    // Set, because the room may be a fraction wider or narrower than the whole pixels the turns count in, and the text would drift a little more each page.
    b.style.cssText = scroll ? "" : `width:${W}px;height:${H}px;column-width:${Math.floor(width * 100) / 100}px;column-gap:${gap}px;column-fill:auto;--pw:${this.#columns === 2 ? width : W}px;--ph:${H}px`;
    if (this.#section < 0) return; if (fold) this.#fold(width);
    this.#lamp?.element.remove(); // It is still where the old layout had it, and would count as pages; relighting draws it anew.
    this.#measure(); this.#settle(this.#anchor); this.#relight(); this.#events.onPlace(this.place(), "layout");
  }
  /** Gives each table or formula that reaches out of its column a box of its own, in which it scrolls, at most a page high. The text in it takes the box's place on the page. */
  #fold(width: number) {
    // Out of their boxes first: a book's own styles may not reach into one, and without them a table has another width.
    const s = getSelection()!, held = [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] as const, before = new Map(this.#pans.map((p) => [p.firstElementChild!, [p.scrollLeft, p.scrollTop]])); for (const p of this.#pans) p.replaceWith(...p.childNodes); this.#pans = [];
    const start = this.#body.getBoundingClientRect().left, step = width + this.#gap, beyond = (r?: DOMRect) => !!r && (this.#layout.scroll ? r.left - start : (r.left - start + 1) % step - 1) + r.width > width + 1;
    if (!this.#layout.vertical) for (const e of this.#wide.filter((e) => beyond(e.getClientRects()[0]))) { const p = document.createElement("span"); p.className = "pan"; e.replaceWith(p); p.append(e); this.#pans.push(p); }
    for (const p of this.#pans) p.scrollTo(...(before.get(p.firstElementChild!) ?? [0, 0]) as [number, number]);
    if (!before.size && !this.#pans.length) return; this.#draw(); // Moving text takes its highlights and the selection off it.
    if (held[0] && held[2] && this.#body.contains(held[0]) && this.#body.contains(held[2]) && (s.anchorNode !== held[0] || s.focusNode !== held[2])) s.setBaseAndExtent(held[0], held[1], held[2], held[3]);
  }
  #onPan = () => this.#relight();
  #panOf(node: Node) { return this.#pans.length ? node.parentElement!.closest<HTMLElement>(".pan") : null; }
  /** The boxes of some text as they are seen. */
  #rects(o: number, e: number): DOMRect[] {
    const range = this.range(o, e); if (!range) return []; if (!this.#pans.some((p) => range.intersectsNode(p))) return [...range.getClientRects()];
    return this.#nodes.flatMap((n, i) => {
      const from = Math.max(o, this.#starts[i]), to = Math.min(e, this.#starts[i] + n.length); if (from >= to) return []; const own = [...this.range(from, to)!.getClientRects()], b = this.#panOf(n)?.getBoundingClientRect(); if (!b) return own;
      return own.flatMap((r) => { const x = Math.max(r.left, b.left), y = Math.max(r.top, b.top), w = Math.min(r.right, b.right) - x, h = Math.min(r.bottom, b.bottom) - y; return w > 0 && h > 0 ? [new DOMRect(x, y, w, h)] : []; });
    });
  }
  /** Counts the pages. Of a last spread with text only on the left, the empty right side is no content to scroll to, so
   *  `--end` tells the styles where that spread ends. */
  #measure() {
    this.#pages = this.#layout.scroll ? 1 : Math.max(1, Math.round((this.#extentOfText() + this.#gap) / this.#step()));
    this.#host.style.setProperty("--end", this.#columns === 2 ? `${this.#pages * this.#step() - this.#gap}px` : "");
  }
  #extentOfText() { const down = this.#along(); const b = this.#body.getBoundingClientRect(), r = document.createRange(), boxes: DOMRect[] = []; r.setStart(this.#body, 0); for (const p of this.#pans) { r.setEndBefore(p); boxes.push(r.getBoundingClientRect(), p.getBoundingClientRect()); r.setStartAfter(p); } r.setEnd(this.#body, this.#body.childNodes.length); boxes.push(r.getBoundingClientRect());
    const far = Math.max(...boxes.filter((c) => c.width || c.height).map((c) => down ? c.bottom - b.top : c.right - b.left)); return Math.max(this.#span(), Math.ceil((far - 1) / this.#step()) * this.#step() - this.#gap); }
  /** The box of a character. One without a box, such as the break between two paragraphs, takes the next that has one, or
   *  at the chapter's end the last: places are searched for, so they must follow the order of the text. */
  #boxOf(o: number): DOMRect | undefined {
    const boxes = (from: number, to: number) => { if (from >= to) return []; const own = [...this.range(from, to)!.getClientRects()].filter((x) => x.width + x.height > 0), p = this.#panOf(this.#point(from)![0])?.getBoundingClientRect(); return p ? own.map((x) => new DOMRect(p.left, Math.max(p.top, Math.min(p.bottom, x.top)), 1, 1)) : own; };
    const own = boxes(o, Math.min(this.#length, o + 1))[0]; if (own || !this.#nodes.length) return own; const at = this.#nodes.indexOf(this.#point(o)![0]), end = (i: number) => this.#starts[i] + this.#nodes[i].length;
    for (let i = at; i < this.#nodes.length; i++) { const next = boxes(Math.max(o, this.#starts[i]), end(i))[0]; if (next) return next; }
    for (let i = at; i >= 0; i--) { const last = boxes(this.#starts[i], Math.min(o, end(i))).at(-1); if (last) return last; }
  }
  /** How far along the chapter a character sits. */
  #whereIs(o: number): number {
    const q = this.#boxOf(o); if (!q) return 0; const h = this.#host.getBoundingClientRect();
    if (this.#along()) return q.top - h.top + this.#host.scrollTop;
    return this.#layout.scroll && this.#layout.vertical ? h.right - q.right - this.#host.scrollLeft : q.left - h.left + this.#host.scrollLeft;
  }
  /** Offset 0 is the first page and any from the chapter's length on the last, also where those hold only a picture. */
  #pageAt(o: number) { return o <= 0 ? 0 : o >= this.#length ? this.#pages - 1 : Math.max(0, Math.min(this.#pages - 1, Math.floor((this.#whereIs(o) + 2) / this.#step()))); }
  #moveTo(x: number) { this.#quiet = true; if (this.#along()) this.#host.scrollTop = x; else this.#host.scrollLeft = this.#layout.scroll && this.#layout.vertical ? -x : x; requestAnimationFrame(() => requestAnimationFrame(() => { this.#quiet = false; })); }
  #settle(o: number) { if (this.#layout.scroll) this.#moveTo(o <= 0 ? 0 : o >= this.#length ? this.#extent() : Math.max(0, this.#whereIs(o) - 24)); else { this.#page = this.#pageAt(o); this.#moveTo(this.#page * this.#step()); } }
  /** The first character at or past a distance along the chapter. */
  #firstFrom(x: number) { let lo = 0, hi = this.#length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.#whereIs(m) < x) lo = m + 1; else hi = m; } return Math.min(lo, Math.max(0, this.#length - 1)); }
  place(): Place {
    const s = this.#section, start = this.#layout.scroll ? this.#pos() : this.#page * this.#step(); const last = this.#layout.scroll ? start + this.#span() >= this.#extent() - 2 : this.#page >= this.#pages - 1;
    const from = start < 2 ? 0 : this.#firstFrom(start - 2); return { from: { s, o: from }, to: { s, o: last ? this.#length : Math.max(from, this.#firstFrom(start + this.#span()) ) } };
  }

  // Movement
  async goTo(p: Position, by: "user" | "jump" | "layout" = "jump") {
    const s = Math.max(0, Math.min(this.#count - 1, p.s)), other = s !== this.#section; if (!await this.#open(s)) return;
    this.#turning?.cancel(); this.#anchor = p.o; const old = this.#page;
    if (other) this.relayout(); else { this.#settle(p.o); }
    this.#draw(); await document.fonts.ready; if (other) { this.#measure(); this.#settle(this.#anchor); }
    if (by === "jump" && !calm() && (other || old !== this.#page || this.#layout.scroll)) this.#body.animate([{ opacity: 0.15 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    this.#relight(); this.#events.onPlace(this.place(), by);
  }
  async turn(way: 1 | -1) {
    if (this.#section < 0) return; // Nothing is open yet: a turn from there would count as reading the book's first page.
    this.unlight(); this.#keepUp(); // A quick second turn comes before the browser tells that a bar went.
    if (this.#layout.scroll) {
      const pos = this.#pos(), end = this.#extent() - this.#span();
      if (way > 0 ? pos >= end - 2 : pos <= 2) return this.#cross(way);
      const to = Math.max(0, Math.min(end, pos + way * (this.#span() - 60))); this.#host.scrollTo({ [this.#along() ? "top" : "left"]: !this.#along() ? -to : to, behavior: calm() ? "auto" : "smooth" }); return;
    }
    const to = this.#page + way; if (to < 0 || to >= this.#pages) return this.#cross(way);
    if (!this.#host.style.borderBottom) this.#kept = { height: this.#host.clientHeight, window: `${innerWidth}x${innerHeight}` }; const arrive = this.#leave(way); this.#page = to; this.#moveTo(to * this.#step()); arrive(); const place = this.place(); this.#anchor = place.from.o; this.#events.onPlace(place, "user");
  }
  async #cross(way: 1 | -1) {
    const s = this.#section + way; if (s < 0 || s >= this.#count) return; const arrive = this.#leave(way); if (!await this.#open(s)) return;
    this.#anchor = way > 0 ? 0 : Math.max(1, this.#length); this.relayout(); this.#draw(); arrive(); this.#events.onPlace(this.place(), "user");
  }
  /** The look of a page turn. Call it before the page changes, and what it returns once the new page is in place. A turn
   *  still playing ends when another starts, when something else moves the page, and when the room for the page changes.
   *  The page must turn and its place be saved whatever a book holds, so where decode cannot start, the page slides,
   *  and where it fails on the way, its cover goes. */
  #leave(way: 1 | -1): () => void {
    const attempt = <T>(f: () => T) => { try { return f(); } catch (e) { console.warn("The page turn's effect failed.", e); return null; } };
    const side = this.#layout.vertical ? -way : way; // Of the page where the next one comes from: 1 is the right. Text that runs down is read from the right, so its next page comes from the left.
    const still = calm(), uncover = !still && this.#style === "decode" && !this.#layout.scroll ? attempt(() => decode(this.#host, side > 0 ? "right" : "left")) : null;
    return () => {
      this.#turning?.cancel(); if (still) return; this.#turning = uncover && attempt(uncover); if (this.#turning) return;
      // Moves the page, not the text in it: the browser would not scroll as far as the last page while its text is off its place.
      const d = side * Math.min(56, this.#host.clientWidth * 0.12);
      this.#turning = this.#host.animate([{ transform: `translateX(${d}px)`, opacity: 0.1 }, { transform: "none", opacity: 1 }], { duration: 190, easing: "cubic-bezier(.2,.7,.2,1)" });
    };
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
  markAt(x: number, y: number): string | null { for (const m of this.#marks) if (m.kind === "highlight" && m.s === this.#section) for (const r of this.#rects(m.o, m.e)) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return m.id; return null; }

  async show(span: Span, signal?: AbortSignal): Promise<HTMLElement> {
    this.unlight(); await this.goTo(span); signal?.throwIfAborted(); if (this.#section !== span.s || span.o >= this.#length) throw new Error("That passage is not in this book.");
    const pan = this.#panOf(this.#point(span.o)![0]), at = pan && this.range(span.o, span.o + 1)!.getBoundingClientRect(), box = pan?.getBoundingClientRect(); if (pan && at && box) { if (at.left < box.left || at.right > box.right) pan.scrollLeft += at.left - box.left - box.width / 4; if (at.top < box.top || at.bottom > box.bottom) pan.scrollTop += at.top - box.top - box.height / 4; }
    if (!calm()) await new Promise((ok) => setTimeout(ok, 140)); signal?.throwIfAborted();
    const { element, done } = this.#lightUp(span); this.#lamp = { span, element }; await done; await frames(); signal?.throwIfAborted(); return element;
  }
  #lightUp(span: Span) {
    const b = this.#body.getBoundingClientRect(), h = this.#host.getBoundingClientRect(), all = lineBoxes(this.#rects(span.o, Math.min(span.e, this.#length)), this.#layout.vertical);
    const seen = all.filter((r) => r.left < h.right && r.left + r.width > h.left && r.top < h.bottom && r.top + r.height > h.top);
    const boxes = (seen.length ? seen : all).map((r) => ({ ...r, left: r.left - b.left, top: r.top - b.top })); if (this.#layout.vertical) return light(this.#body, boxes, true);
    const W = this.#host.clientWidth, w = this.#columns === 2 ? (W - this.#gap) / 2 : W, step = w + this.#gap, at = this.#layout.scroll ? [0] : boxes.map((r) => Math.floor((r.left + 1) / step)), first = Math.min(...at);
    return light(this.#body, boxes, false, { left: first * step, width: (Math.max(...at) - first) * step + w });
  }
  #relight() { if (!this.#lamp) return; const { span } = this.#lamp; this.#lamp.element.remove(); if (span.s !== this.#section) { this.#lamp = null; return; } const { element } = this.#lightUp(span); element.getAnimations({ subtree: true }).forEach((a) => a.finish()); this.#lamp = { span, element }; }
  get lamp() { return this.#lamp?.element ?? null; }
  unlight() { this.#lamp?.element.remove(); this.#lamp = null; }
}
