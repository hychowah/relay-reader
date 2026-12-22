import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { api } from "../api.ts";
import type { BookDetail, Mark } from "../../shared/types.ts";
import type { Surface, SurfaceEvents } from "../surface.ts";
import { swipes } from "../gestures.ts";
import { Flow, type Layout } from "./flow.ts";

interface Props { ref: Ref<Surface>; book: BookDetail; marks: Mark[]; layout: Layout; style: React.CSSProperties; lang?: string; convert: ((s: string) => string) | null; /** Changes when the typeface or size does. */ look: string; events: SurfaceEvents }
export function BookPage({ ref, book, marks, layout, style, lang, convert, look, events }: Props) {
  const host = useRef<HTMLDivElement>(null), flow = useRef<Flow>(null!), on = useRef(events); on.current = events;
  useLayoutEffect(() => {
    const el = host.current!; const f = new Flow(el, book.lengths.length, (s) => api.section(book.id, s), { onPlace: (p, by) => on.current.onPlace(p, by) }); flow.current = f;
    // Made before the reader hands out its controls, so the agent never meets a page that is not there.
    // A selection is reported once it rests, so the toolbar does not chase the finger.
    let timer = 0, down = false;
    const read = () => {
      const sel = getSelection(); if (!sel?.rangeCount || sel.isCollapsed) return on.current.onSelect(null); const r = sel.getRangeAt(0); if (!f.body.contains(r.commonAncestorContainer)) return;
      const o = f.offset(r.startContainer, r.startOffset), e = f.offset(r.endContainer, r.endOffset); if (o === null || e === null || e <= o) return on.current.onSelect(null);
      const quote = sel.toString().trim(); if (!quote) return on.current.onSelect(null); const rects = [...r.getClientRects()].filter((q) => q.width > 1), h = el.getBoundingClientRect(); const seen = rects.filter((q) => q.right > h.left && q.left < h.right);
      on.current.onSelect({ span: { s: f.section, o, e }, quote, area: null, rect: seen.at(-1) ?? r.getBoundingClientRect() });
    };
    const changed = () => { clearTimeout(timer); if (!down) timer = window.setTimeout(read, 220); };
    const press = () => { down = true; }, lift = () => { down = false; clearTimeout(timer); timer = window.setTimeout(read, 20); };
    document.addEventListener("selectionchange", changed); el.addEventListener("pointerdown", press); window.addEventListener("pointerup", lift); window.addEventListener("pointercancel", lift);
    const click = (ev: MouseEvent) => {
      if (getSelection()?.isCollapsed === false) return; const a = (ev.target as Element).closest<HTMLElement>("[data-to],[data-out]");
      if (a?.dataset.to) { const [s, o] = a.dataset.to.split(":").map(Number); return on.current.onLink({ s, o }); }
      if (a?.dataset.out) { window.open(a.dataset.out, "_blank", "noopener"); return; }
      const id = f.markAt(ev.clientX, ev.clientY); if (id) return on.current.onMark(id);
      if ((ev as PointerEvent).pointerType !== "touch") return; const x = (ev.clientX - el.getBoundingClientRect().left) / el.clientWidth; const back = f.body.classList.contains("vertical");
      if (!el.classList.contains("scrolling") && x < 0.24) void f.turn(back ? 1 : -1); else if (!el.classList.contains("scrolling") && x > 0.76) void f.turn(back ? -1 : 1); else on.current.onTap();
    };
    el.addEventListener("click", click); const stop = swipes(el, (way) => { if (!el.classList.contains("scrolling")) void f.turn(f.body.classList.contains("vertical") ? (way === 1 ? -1 : 1) : way); });
    return () => { stop(); clearTimeout(timer); document.removeEventListener("selectionchange", changed); el.removeEventListener("pointerdown", press); window.removeEventListener("pointerup", lift); window.removeEventListener("pointercancel", lift); el.removeEventListener("click", click); f.destroy(); };
  }, [book.id, book.lengths.length]);
  useImperativeHandle(ref, () => ({
    goTo: (p) => flow.current.goTo(p), show: (s, signal) => flow.current.show(s, signal), unlight: () => flow.current.unlight(), next: () => void flow.current.turn(1), prev: () => void flow.current.turn(-1), clearSelection: () => getSelection()?.removeAllRanges(),
  }), []);
  useLayoutEffect(() => { flow.current.setMarks(marks); }, [marks]);
  useLayoutEffect(() => { flow.current.setConvert(convert); }, [convert]);
  useLayoutEffect(() => { flow.current.setLayout(layout); void document.fonts.ready.then(() => flow.current.relayout()); }, [layout.scroll, layout.vertical, layout.gap, look]);
  return <div className="flow" ref={host} style={style} lang={lang} tabIndex={-1} />;
}
