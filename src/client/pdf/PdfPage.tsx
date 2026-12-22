import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { BookDetail, Mark, Position } from "../../shared/types.ts";
import type { Surface, SurfaceEvents } from "../surface.ts";
import { swipes } from "../gestures.ts";
import { Sheet, type View } from "./sheet.ts";
import "pdfjs-dist/web/pdf_viewer.css";

interface Props { ref: Ref<Surface>; book: BookDetail; marks: Mark[]; view: View; asPrinted: boolean; /** On while the user draws a box around a figure. */ boxing: boolean; onBoxed(): void; events: SurfaceEvents }
export function PdfPage({ ref, book, marks, view, asPrinted, boxing, onBoxed, events }: Props) {
  const host = useRef<HTMLDivElement>(null), sheet = useRef<Sheet>(null!), ready = useRef<Promise<void>>(null!), on = useRef(events), [error, setError] = useState(""), box = useRef<HTMLDivElement>(null); on.current = events;
  useLayoutEffect(() => {
    const el = host.current!, s = new Sheet(el, { onPlace: (p, by) => on.current.onPlace(p, by), onLink: (p) => on.current.onLink(p) }); sheet.current = s; setError("");
    let alive = true; ready.current = s.open(`/api/books/${book.id}/original`); ready.current.catch(() => { if (alive) setError("This PDF could not be opened. Check the connection, then open it again."); });
    let timer = 0, down = false, moved = 0, text = false; // `text`: words are selected, rather than a boxed figure.
    const read = () => {
      const sel = getSelection(); if (!sel?.rangeCount || sel.isCollapsed) { if (text) { text = false; on.current.onSelect(null); } return; } const r = sel.getRangeAt(0); if (!s.sheet.contains(r.commonAncestorContainer)) return;
      const o = s.offset(r.startContainer, r.startOffset); let e = s.offset(r.endContainer, r.endOffset); if (e === null) { const last = [...s.sheet.querySelectorAll(".textLayer span")].findLast((d) => r.intersectsNode(d) && d.firstChild); e = last ? s.offset(last.firstChild!, last.textContent!.length) : null; }
      if (o === null || e === null || e <= o) return on.current.onSelect(null); const quote = s.text(o, e).replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/g, " ").trim(); if (!quote) return on.current.onSelect(null);
      text = true; on.current.onSelect({ span: { s: s.page, o, e }, quote, area: null, rect: [...r.getClientRects()].filter((q) => q.width > 1).at(-1) ?? r.getBoundingClientRect() });
    };
    const changed = () => { clearTimeout(timer); if (!down) timer = window.setTimeout(read, 220); }, press = () => { down = true; if (!text) on.current.onSelect(null); }, lift = () => { down = false; clearTimeout(timer); timer = window.setTimeout(read, 20); };
    const click = (ev: MouseEvent) => {
      if (getSelection()?.isCollapsed === false || (ev.target as Element).closest(".plink")) return; const id = s.markAt(ev.clientX, ev.clientY); if (id) return on.current.onMark(id); if ((ev as PointerEvent).pointerType !== "touch") return;
      const x = (ev.clientX - el.getBoundingClientRect().left) / el.clientWidth; if (!s.zoomed && x < 0.2) void s.turn(-1); else if (!s.zoomed && x > 0.8) void s.turn(1); else on.current.onTap();
    };
    const scroll = () => { clearTimeout(moved); moved = window.setTimeout(() => s.scrolled(), 160); };
    const wheel = (ev: WheelEvent) => { if (!ev.ctrlKey) return; ev.preventDefault(); s.setZoom(s.zoom * Math.exp(-ev.deltaY / 250), ev.clientX, ev.clientY); };
    let pinch: { d: number; z: number } | null = null; const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const t0 = (ev: TouchEvent) => { pinch = ev.touches.length === 2 ? { d: dist(ev.touches), z: s.zoom } : null; }, t1 = (ev: TouchEvent) => { if (!pinch || ev.touches.length !== 2) return; ev.preventDefault(); s.setZoom(pinch.z * dist(ev.touches) / pinch.d, (ev.touches[0].clientX + ev.touches[1].clientX) / 2, (ev.touches[0].clientY + ev.touches[1].clientY) / 2); };
    document.addEventListener("selectionchange", changed); el.addEventListener("pointerdown", press); window.addEventListener("pointerup", lift); window.addEventListener("pointercancel", lift); el.addEventListener("click", click); el.addEventListener("scroll", scroll, { passive: true }); el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("touchstart", t0, { passive: true }); el.addEventListener("touchmove", t1, { passive: false });
    const stop = swipes(el, (way) => { if (!s.zoomed && !pinch) void s.turn(way); });
    return () => { alive = false; stop(); clearTimeout(timer); clearTimeout(moved); document.removeEventListener("selectionchange", changed); el.removeEventListener("pointerdown", press); window.removeEventListener("pointerup", lift); window.removeEventListener("pointercancel", lift); el.removeEventListener("click", click); el.removeEventListener("scroll", scroll); el.removeEventListener("wheel", wheel); el.removeEventListener("touchstart", t0); el.removeEventListener("touchmove", t1); s.destroy(); };
  }, [book.id]);
  useImperativeHandle(ref, () => ({
    goTo: async (p: Position) => { await ready.current; await sheet.current.goTo(p); }, show: async (span, signal) => { await ready.current; return sheet.current.show(span, signal); }, unlight: () => sheet.current.unlight(), next: () => void sheet.current.turn(1), prev: () => void sheet.current.turn(-1), clearSelection: () => getSelection()?.removeAllRanges(),
    copyImage: async (area) => { const blob = await sheet.current.image(area); try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); return "copied"; } catch { window.open(URL.createObjectURL(blob), "_blank"); return "opened"; } }, // Without HTTPS a page may not copy pictures.
  }), []);
  useLayoutEffect(() => { sheet.current.setMarks(marks); }, [marks, book.id]);
  useLayoutEffect(() => { sheet.current.setView(view); }, [view, book.id]);
  // Drawing a box around a figure.
  const from = useRef<{ x: number; y: number } | null>(null);
  const draw = (e: React.PointerEvent) => { const b = box.current!, r = e.currentTarget.getBoundingClientRect(), f = from.current!; Object.assign(b.style, { display: "block", left: `${Math.min(f.x, e.clientX) - r.left}px`, top: `${Math.min(f.y, e.clientY) - r.top}px`, width: `${Math.abs(e.clientX - f.x)}px`, height: `${Math.abs(e.clientY - f.y)}px` }); };
  return <div className={`pdfv${asPrinted ? " printed" : ""}`}>
    <div className="pdfhost" ref={host} tabIndex={-1} />
    {error && <p className="center" role="alert">{error}</p>}
    {boxing && <div className="boxing" onPointerDown={(e) => { from.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (from.current) draw(e); }}
      onPointerUp={(e) => { const f = from.current; from.current = null; if (!f) return; const s = sheet.current, a = s.point(Math.min(f.x, e.clientX), Math.min(f.y, e.clientY)), b = s.point(Math.max(f.x, e.clientX), Math.max(f.y, e.clientY)); onBoxed(); if (b.x - a.x < 8 || b.y - a.y < 8) return; events.onSelect({ span: { s: s.page, o: 0, e: 0 }, quote: "", area: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }, rect: new DOMRect(Math.min(f.x, e.clientX), Math.min(f.y, e.clientY), Math.abs(e.clientX - f.x), Math.abs(e.clientY - f.y)) }); }}><p>Draw a box around a figure</p><div className="box" ref={box} /></div>}
  </div>;
}
