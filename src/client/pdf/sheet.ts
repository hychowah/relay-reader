// Draws one PDF page: the picture, its text for selecting, links, highlights, and the view (whole page, full width or
// one column at a time). Boxes are kept in PDF points from the page's top left and scaled when drawn.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { itemText } from "../../shared/text.ts";
import type { Area, Position, Target } from "../../shared/types.ts";
import { calm, colorName, frames, light, lineBoxes, type MarkLike, type Place } from "../surface.ts";
import { pageRegions, type Region, type TextRun } from "./columns.ts";
import { source } from "./parts.ts";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export type View = "auto" | "page" | "width" | "column";
interface Loaded { n: number; page: pdfjs.PDFPageProxy; w: number; h: number; items: { str: string; hasEOL: boolean }[]; starts: number[]; regions: Region[]; content: Awaited<ReturnType<pdfjs.PDFPageProxy["getTextContent"]>> }
/** Where to stand: a page, and on it a column, words, a point or a part of the page. */
interface Goal { n: number; stop?: number | "last"; o?: number; at?: { x: number; y: number }; area?: Area | null }
export interface SheetEvents { onPlace(p: Place, by: "user" | "jump" | "layout"): void; onLink(to: Position): void }
const NAMES = { full: "Full width", left: "Left column", right: "Right column" };

export class Sheet {
  readonly #host: HTMLElement; readonly #crop: HTMLElement; readonly #sheet: HTMLElement; readonly #events: SheetEvents; #pdf: pdfjs.PDFDocumentProxy | null = null; #task: pdfjs.PDFDocumentLoadingTask | null = null; readonly #closed = new AbortController();
  #now: Loaded | null = null; #cache = new Map<number, Promise<Loaded>>(); #stop = 0; #view: View = "auto"; #put = 0; #zoom = 1; #scale = 1; #marks: MarkLike[] = []; #lamp: { target: Target; element: HTMLElement } | null = null; #divs: HTMLElement[] = []; #render: pdfjs.RenderTask | null = null; #ticket = 0; #observer: ResizeObserver; #draw = 0; #moving = 0; #again = false;
  constructor(host: HTMLElement, events: SheetEvents) {
    this.#host = host; this.#events = events; this.#crop = document.createElement("div"); this.#crop.className = "crop"; this.#sheet = document.createElement("div"); this.#sheet.className = "sheet"; this.#crop.append(this.#sheet); host.replaceChildren(this.#crop);
    let size = ""; this.#observer = new ResizeObserver(() => { const now = `${host.clientWidth}x${host.clientHeight}`; if (now !== size && host.clientWidth) { size = now; void this.#show(this.#keep()); } }); this.#observer.observe(host);
  }
  async open(url: string) { const from = await source(url, this.#closed.signal); this.#task = pdfjs.getDocument({ ...from, disableStream: true /* else pdf.js leaves the rest of the file to us */, cMapUrl: "/pdf/cmaps/", standardFontDataUrl: "/pdf/standard_fonts/", wasmUrl: "/pdf/wasm/", isEvalSupported: false } as never); this.#pdf = await this.#task.promise; }
  destroy() { this.#closed.abort(new Error("Loading aborted")); this.#observer.disconnect(); this.#ticket++; this.#render?.cancel(); void this.#task?.destroy(); this.#crop.remove(); }
  get page() { return this.#now?.n ?? 0; }
  get sheet() { return this.#sheet; }
  get scale() { return this.#scale; }
  get zoomed() { return this.#zoom > 1.01; }
  get atEnd() { return !!this.#pdf && this.page >= this.#pdf.numPages - 1 && this.#stop >= this.#stops().length - 1 && this.#host.scrollTop + this.#host.clientHeight >= this.#host.scrollHeight - 4; }

  #load(n: number): Promise<Loaded> {
    let p = this.#cache.get(n); if (p) return p;
    p = (async () => {
      const page = await this.#pdf!.getPage(n + 1), vp = page.getViewport({ scale: 1 }), w = vp.width, h = vp.height, content = await page.getTextContent();
      const canvas = document.createElement("canvas"); canvas.width = Math.ceil(w); canvas.height = Math.ceil(h); await page.render({ canvas, viewport: vp }).promise;
      const W = canvas.width, H = canvas.height, d = canvas.getContext("2d")!.getImageData(0, 0, W, H).data, dark = new Uint8Array(W * H);
      for (let i = 0; i < dark.length; i++) dark[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11 < 225 ? 1 : 0;
      const items = content.items.filter((i) => "str" in i), runs: TextRun[] = [], starts: number[] = []; let at = 0;
      for (const it of items) {
        starts.push(at); at += itemText(it).length; const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
        if (Math.abs(it.transform[1]) > 1) { if (x < W * 0.08) for (let yy = Math.max(0, Math.floor(y - it.width - 2)); yy < Math.min(H, y + 3); yy++) dark.fill(0, yy * W + Math.max(0, Math.floor(x - it.height)), yy * W + Math.ceil(x + it.height / 2)); continue; } // A stamp up the margin.
        runs.push({ text: it.str, x, y: y - it.height, w: it.width, h: it.height });
      }
      const sum = new Uint32Array((W + 1) * (H + 1)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sum[(y + 1) * (W + 1) + x + 1] = dark[y * W + x] + sum[y * (W + 1) + x + 1] + sum[(y + 1) * (W + 1) + x] - sum[y * (W + 1) + x];
      const cl = (v: number, m: number) => Math.max(0, Math.min(m, Math.round(v)));
      const ink = (x0: number, y0: number, x1: number, y1: number) => { const a = cl(x0, W), b = cl(y0, H), x = cl(x1, W), y = cl(y1, H); return x > a && y > b && sum[y * (W + 1) + x] - sum[b * (W + 1) + x] - sum[y * (W + 1) + a] + sum[b * (W + 1) + a] > 0; };
      return { n, page, w, h, items, starts, content, regions: pageRegions(runs, { w: W, h: H }, ink) };
    })();
    this.#cache.set(n, p); p.catch(() => this.#cache.delete(n)); if (this.#cache.size > 8) this.#cache.delete(this.#cache.keys().next().value!); return p;
  }

  // View
  #kind(): Exclude<View, "auto"> { return this.#view !== "auto" ? this.#view : this.#host.clientWidth < 640 ? "column" : "width"; }
  setView(v: View) { if (v === this.#view) return; const keep = this.#keep(); this.#view = v; this.#zoom = 1; void this.#show(keep); }
  setZoom(z: number, x?: number, y?: number) {
    const old = this.#zoom; this.#zoom = Math.max(1, Math.min(6, z)); if (this.#zoom === old || !this.#now) return; const k = this.#zoom / old, h = this.#host, r = h.getBoundingClientRect(), px = (x ?? r.left + r.width / 2) - r.left, py = (y ?? r.top + r.height / 2) - r.top, sx = h.scrollLeft, sy = h.scrollTop;
    this.#place(); h.scrollLeft = (sx + px) * k - px; h.scrollTop = (sy + py) * k - py;
  }
  get zoom() { return this.#zoom; }
  #whole(l: Loaded): Area { const rs = l.regions; if (!rs.length) return { x: 0, y: 0, w: l.w, h: l.h }; const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y)); return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }; }
  #stops(l = this.#now): (Area & { kind?: Region["kind"] })[] { if (!l) return []; const k = this.#kind(); return k === "page" ? [{ x: 0, y: 0, w: l.w, h: l.h }] : k === "column" && l.regions.length ? l.regions : [this.#whole(l)]; }
  /** Sizes the sheet and moves it so the current stop fills the view. */
  #place() {
    const l = this.#now!, a = this.#stops()[this.#stop] ?? this.#stops()[0], k = this.#kind(), W = this.#host.clientWidth, H = this.#host.clientHeight, pad = k === "page" ? 0 : W < 640 ? 14 : 28;
    const fit = k === "page" ? Math.min(W / a.w, H / a.h) : Math.min((W - 2 * pad) / a.w, k === "column" ? 3.4 : 1.9); const s = this.#scale = fit * this.#zoom, p = pad * this.#zoom;
    const cw = Math.max(W, a.w * s + 2 * p), ch = a.h * s + 2 * p; Object.assign(this.#crop.style, { width: `${cw}px`, height: `${Math.max(H, ch)}px` });
    Object.assign(this.#sheet.style, { width: `${l.w * s}px`, height: `${l.h * s}px`, left: `${(cw - a.w * s) / 2 - a.x * s}px`, top: `${(k === "page" ? Math.max(0, (H - ch) / 2) : p) - a.y * s}px` });
    // Only what belongs to this stop shows; the rest of the page is a stop of its own.
    this.#sheet.style.clipPath = k === "page" ? "" : `inset(${Math.max(0, a.y - 3) * s}px ${Math.max(0, l.w - a.x - a.w - 4) * s}px ${Math.max(0, l.h - a.y - a.h - 3) * s}px ${Math.max(0, a.x - 4) * s}px)`;
    this.#sheet.style.setProperty("--total-scale-factor", String(s)); this.#sheet.style.setProperty("--scale-factor", String(s)); this.#sheet.style.setProperty("--scale-round-x", "1px"); this.#sheet.style.setProperty("--scale-round-y", "1px");
    this.#boxes(); clearTimeout(this.#draw); this.#draw = window.setTimeout(() => void this.#paint(), this.#sheet.querySelector("canvas") ? 120 : 0);
  }
  async #paint() {
    const l = this.#now; if (!l) return; const ticket = this.#ticket; this.#render?.cancel(); const most = Math.sqrt(16e6 / (l.w * l.h)), vp = l.page.getViewport({ scale: Math.min(this.#scale * Math.min(devicePixelRatio || 1, 3), most) }); const canvas = document.createElement("canvas"); canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const task = this.#render = l.page.render({ canvas, viewport: vp }); try { await task.promise; } catch { return; } if (ticket !== this.#ticket) return; this.#sheet.querySelector("canvas")?.remove(); this.#sheet.prepend(canvas);
  }
  /** Swaps in a page, and stands at a stop. */
  async #show(to: Goal, by: "user" | "jump" | "layout" = "layout"): Promise<void> {
    // A change of size waits for a move under way, so it never cancels where the reader or the agent is going.
    if (by === "layout" && this.#moving) { this.#again = true; return; }
    const move = by !== "layout"; if (move) this.#moving++;
    try { await this.#stand(to, by); } finally { if (move) this.#moving--; if (this.#again && !this.#moving) { this.#again = false; await this.#stand(this.#keep(), "layout"); } }
  }
  async #stand(to: Goal, by: "user" | "jump" | "layout") {
    if (!this.#pdf) return; const n = Math.max(0, Math.min(this.#pdf.numPages - 1, to.n)), ticket = ++this.#ticket, l = await this.#load(n); if (ticket !== this.#ticket) return; const fresh = this.#now?.n !== n; this.#now = l;
    if (fresh) {
      this.#lamp = null; const layer = document.createElement("div"); layer.className = "textLayer"; const tl = new pdfjs.TextLayer({ textContentSource: l.content, container: layer, viewport: l.page.getViewport({ scale: 1 }) }); await tl.render(); if (ticket !== this.#ticket) return;
      this.#divs = tl.textDivs; const over = document.createElement("div"); over.className = "over"; const links = document.createElement("div"); links.className = "links"; this.#sheet.replaceChildren(over, layer, links); void this.#links(l, links, ticket);
    }
    const stops = this.#stops(); let stop = to.stop === "last" ? stops.length - 1 : Math.min(to.stop ?? 0, stops.length - 1), y = to.at?.y;
    const box = to.area ?? (to.o && y === undefined ? this.#runBox(to.o) : null); if (box) { y = box.y; stop = this.#stopOf(box); } else if (to.at) stop = this.#stopOf({ ...to.at, w: 0, h: 0 });
    this.#stop = Math.max(0, stop); this.#place(); this.#host.scrollLeft = (this.#host.scrollWidth - this.#host.clientWidth) / 2; const a = stops[this.#stop]; this.#host.scrollTop = to.stop === "last" ? this.#host.scrollHeight : y !== undefined && a ? Math.max(0, (y - a.y) * this.#scale - this.#host.clientHeight * 0.18) : 0; this.#put = this.#host.scrollTop;
    this.#events.onPlace(this.place(), by); if (n + 1 < this.#pdf.numPages) void this.#load(n + 1).catch(() => {});
  }
  #stopOf(b: Area) { const cx = b.x + b.w / 2, cy = b.y + b.h / 2, d = (r: Area) => Math.max(0, r.x - cx, cx - r.x - r.w) + Math.max(0, r.y - cy, cy - r.y - r.h); const stops = this.#stops(); let best = 0; stops.forEach((r, i) => { if (d(r) < d(stops[best])) best = i; }); return best; }
  #runBox(o: number): Area | null { const l = this.#now!; let i = l.starts.findLastIndex((s) => s <= o); while (i < l.items.length && !l.items[i]?.str.trim()) i++; const it = l.items[i] as unknown as { transform: number[]; width: number; height: number } | undefined; if (!it) return null; const [x, y] = l.page.getViewport({ scale: 1 }).convertToViewportPoint(it.transform[4], it.transform[5]); return { x, y: y - it.height, w: it.width, h: it.height }; }
  #keep() { const l = this.#now; if (!l) return { n: 0 }; const a = this.#stops()[this.#stop]; return { n: l.n, stop: this.#stop, ...(this.#host.scrollTop > 4 && a ? { at: { x: a.x + a.w / 2, y: a.y + (this.#host.scrollTop + this.#host.clientHeight * 0.18) / this.#scale } } : {}) }; }
  place(): Place { const l = this.#now, n = l?.n ?? 0, a = this.#stops()[this.#stop]; let o = 0; if (l && a && (this.#stop > 0 || this.#host.scrollTop > 40)) { const top = a.y + this.#host.scrollTop / this.#scale; const i = l.items.findIndex((it, k) => it.str.trim() && ((b) => b && b.x >= a.x - 3 && b.x < a.x + a.w && b.y >= top - 2)(this.#runBox(l.starts[k]))); if (i > 0) o = l.starts[i]; } return { from: { s: n, o }, to: { s: n, o: l ? (l.starts.at(-1) ?? 0) + 1 : 0 }, ...(this.#kind() === "column" && a?.kind && this.#stops().length > 1 ? { label: NAMES[a.kind] } : {}) }; }
  get column() { return this.#stops()[this.#stop]?.kind ?? null; }
  /** Call it when a scroll came to rest. The one that followed a jump is no reading. */
  scrolled() { if (!this.#now || Math.abs(this.#host.scrollTop - this.#put) <= 1) return; this.#put = -Infinity; this.#events.onPlace(this.place(), "user"); }

  goTo(p: Position | Target, by: "user" | "jump" = "jump") { return this.#show({ n: p.s, o: p.o, area: "area" in p ? p.area : null }, by); }
  async turn(way: 1 | -1) {
    this.unlight(); const h = this.#host, end = h.scrollHeight - h.clientHeight;
    if (this.#kind() !== "page" && (way > 0 ? h.scrollTop < end - 4 : h.scrollTop > 4)) { h.scrollTo({ top: h.scrollTop + way * (h.clientHeight - 48), behavior: calm() ? "auto" : "smooth" }); return; }
    const stop = this.#stop + way, l = this.#now; if (!l || !this.#pdf) return;
    if (stop >= 0 && stop < this.#stops().length) await this.#show({ n: l.n, stop: way < 0 ? stop : stop }, "user"); else if (l.n + way >= 0 && l.n + way < this.#pdf.numPages) await this.#show({ n: l.n + way, stop: way < 0 ? "last" : 0 }, "user"); else return;
    if (!calm()) this.#sheet.animate([{ transform: `translateX(${way * 40}px)`, opacity: 0.1 }, { transform: "none", opacity: 1 }], { duration: 190, easing: "cubic-bezier(.2,.7,.2,1)" });
  }
  async #links(l: Loaded, into: HTMLElement, ticket: number) {
    const vp = l.page.getViewport({ scale: 1 });
    for (const a of await l.page.getAnnotations().catch(() => [])) {
      if (a.subtype !== "Link" || (!a.dest && !a.url) || ticket !== this.#ticket) continue; const [x0, y0, x1, y1] = [...vp.convertToViewportPoint(a.rect[0], a.rect[1]), ...vp.convertToViewportPoint(a.rect[2], a.rect[3])] as number[], b = document.createElement("button"); b.className = "plink"; b.setAttribute("aria-label", a.url ? `Open ${a.url}` : "Go to the place this refers to");
      Object.assign(b.style, { left: `${(Math.min(x0, x1) / l.w) * 100}%`, top: `${(Math.min(y0, y1) / l.h) * 100}%`, width: `${(Math.abs(x1 - x0) / l.w) * 100}%`, height: `${(Math.abs(y1 - y0) / l.h) * 100}%` });
      b.onclick = async (e) => { e.stopPropagation(); if (a.url) { window.open(a.url, "_blank", "noopener"); return; } const to = await this.#dest(a.dest); if (to) this.#events.onLink(to); }; into.append(b);
    }
  }
  async #dest(dest: string | unknown[]): Promise<Position | null> {
    const d = typeof dest === "string" ? await this.#pdf!.getDestination(dest) : dest; if (!d) return null; const n = typeof d[0] === "number" ? d[0] : await this.#pdf!.getPageIndex(d[0] as never), l = await this.#load(n); const x = typeof d[2] === "number" ? d[2] as number : 0, top = d[1] && (d[1] as { name: string }).name === "XYZ" ? d[3] : d[2]; if (typeof top !== "number") return { s: n, o: 0 };
    const [vx, vy] = l.page.getViewport({ scale: 1 }).convertToViewportPoint(x, top); let best = 0, near = Infinity; l.items.forEach((it, i) => { if (!it.str.trim()) return; const t = (it as unknown as { transform: number[] }).transform, [ix, iy] = l.page.getViewport({ scale: 1 }).convertToViewportPoint(t[4], t[5]); const far = Math.abs(iy - vy - 8) + (Math.abs(ix - vx) > l.w * 0.3 ? 200 : 0); if (far < near) { near = far; best = l.starts[i]; } }); return { s: n, o: best };
  }

  // Text and boxes
  offset(node: Node, at: number): number | null { const div = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node as HTMLElement)?.closest?.(".textLayer span") as HTMLElement | null; const i = div ? this.#divs.indexOf(div) : -1; return i < 0 || !this.#now ? null : this.#now.starts[i] + (node.nodeType === Node.TEXT_NODE ? at : at > 0 ? this.#now.items[i].str.length : 0); }
  text(o: number, e: number) { return this.#now ? this.#now.items.map(itemText).join("").slice(o, e) : ""; }
  /** Boxes of a passage, in points. */
  boxes(o: number, e: number): Area[] {
    const l = this.#now; if (!l) return []; const rects: DOMRect[] = [], at = this.#sheet.getBoundingClientRect(), s = this.#scale;
    l.items.forEach((it, i) => { const from = l.starts[i], a = Math.max(o, from) - from, b = Math.min(e, from + it.str.length) - from, t = this.#divs[i]?.firstChild; if (b <= a || !t) return; const r = document.createRange(); r.setStart(t, Math.min(a, t.textContent!.length)); r.setEnd(t, Math.min(b, t.textContent!.length)); rects.push(...r.getClientRects()); });
    return lineBoxes(rects).map((r) => ({ x: (r.left - at.left) / s, y: (r.top - at.top) / s, w: r.width / s, h: r.height / s }));
  }
  /** The boxes that a mark or the light covers. */
  #places(t: Pick<Target, "o" | "e" | "area">) { return t.area ? [t.area] : this.boxes(t.o, t.e); }
  setMarks(m: MarkLike[]) { this.#marks = m; this.#boxes(); }
  #here() { return this.#marks.filter((m) => m.kind === "highlight" && m.s === this.#now?.n); }
  #boxes() {
    const over = this.#sheet.querySelector<HTMLElement>(".over"), l = this.#now; if (!over || !l) return;
    over.replaceChildren(...this.#here().flatMap((m) => this.#places(m).map((b, i, all) => { const d = document.createElement("i"); d.className = `pm ${colorName[m.color]}${m.area ? " area" : ""}${m.note && i === all.length - 1 ? " has" : ""}`; Object.assign(d.style, { left: `${b.x * this.#scale}px`, top: `${b.y * this.#scale}px`, width: `${b.w * this.#scale}px`, height: `${b.h * this.#scale}px` }); return d; })));
    if (this.#lamp) { const { target } = this.#lamp; this.#lamp.element.remove(); const { element } = this.#lightUp(target); element.getAnimations({ subtree: true }).forEach((a) => a.finish()); this.#lamp = { target, element }; }
  }
  point(x: number, y: number) { const r = this.#sheet.getBoundingClientRect(); return { x: (x - r.left) / this.#scale, y: (y - r.top) / this.#scale }; }
  markAt(x: number, y: number): string | null { const p = this.point(x, y); return this.#here().find((m) => this.#places(m).some((b) => p.x >= b.x - 1 && p.x <= b.x + b.w + 1 && p.y >= b.y - 1 && p.y <= b.y + b.h + 1))?.id ?? null; }
  async show(target: Target, signal?: AbortSignal): Promise<HTMLElement> { this.unlight(); await this.#show({ n: target.s, o: target.o, area: target.area }, "jump"); signal?.throwIfAborted(); if (this.page !== target.s) throw new Error("That page is not in this PDF."); if (!calm()) await new Promise((ok) => setTimeout(ok, 160)); signal?.throwIfAborted(); const { element, done } = this.#lightUp(target); this.#lamp = { target, element }; await done; await frames(); signal?.throwIfAborted(); return element; }
  #lightUp(target: Target) { const s = this.#scale, bs = this.#places(target); if (!bs.length) throw new Error("That passage has no place on the page."); const r = this.#now!.regions.find((r) => bs.every((b) => b.x >= r.x - 3 && b.x + b.w <= r.x + r.w + 3 && b.y >= r.y - 3 && b.y + b.h <= r.y + r.h + 3)); return light(this.#sheet, bs.map((b) => ({ left: b.x * s, top: b.y * s, width: b.w * s, height: b.h * s })), false, r && { left: r.x * s, width: r.w * s }); }
  get lamp() { return this.#lamp?.element ?? null; }
  unlight() { this.#lamp?.element.remove(); this.#lamp = null; }
  async image(a: Area): Promise<Blob> { const l = this.#now!, scale = Math.min(4, Math.sqrt(12e6 / (a.w * a.h))), c = document.createElement("canvas"); c.width = Math.ceil(a.w * scale); c.height = Math.ceil(a.h * scale); await l.page.render({ canvas: c, viewport: l.page.getViewport({ scale, offsetX: -a.x * scale, offsetY: -a.y * scale }) }).promise; return new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error("No picture.")), "image/png")); }
}
