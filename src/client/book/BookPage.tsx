import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import type { Mark } from "../../shared/types.ts";
import type { DevicePrefs } from "../device.ts";
import type { Surface, SurfaceEvents } from "../surface.ts";
import { swipes } from "../gestures.ts";
import { Flow, type Layout } from "./flow.ts";
import { bookSelection } from "./selection.ts";

/** What is read: `count` chapters of safe markup, under one `key`. */
export interface Source { key: string; count: number; load(s: number): Promise<string> }
export interface TextLook { layout: Layout; turn: DevicePrefs["turn"]; style: React.CSSProperties; lang?: string; convert: ((s: string) => string) | null; /** Changes when the typeface or size does. */ look: string }
interface Props extends TextLook { ref: Ref<Surface>; source: Source; marks: Mark[]; events: SurfaceEvents }
export function BookPage({ ref, source, marks, layout, turn, style, lang, convert, look, events }: Props) {
  const host = useRef<HTMLDivElement>(null), flow = useRef<Flow>(null!), on = useRef(events); on.current = events;
  useLayoutEffect(() => {
    const el = host.current!; const f = new Flow(el, source.count, source.load, { onPlace: (p, by) => on.current.onPlace(p, by) }); flow.current = f;
    // Made before the reader hands out its controls, so the agent never meets a page that is not there.
    const deaf = bookSelection(el, f, (s) => on.current.onSelect(s));
    const click = (ev: MouseEvent) => {
      if (getSelection()?.isCollapsed === false) return; const a = (ev.target as Element).closest<HTMLElement>("[data-to],[data-out]");
      if (a?.dataset.to) { const [s, o] = a.dataset.to.split(":").map(Number); return on.current.onLink({ s, o }); }
      if (a?.dataset.out) { window.open(a.dataset.out, "_blank", "noopener"); return; }
      const id = f.markAt(ev.clientX, ev.clientY); if (id) return on.current.onMark(id);
      if ((ev as PointerEvent).pointerType !== "touch") return; const x = (ev.clientX - el.getBoundingClientRect().left) / el.clientWidth; const back = f.body.classList.contains("vertical");
      if (!el.classList.contains("scrolling") && x < 0.24) void f.turn(back ? 1 : -1); else if (!el.classList.contains("scrolling") && x > 0.76) void f.turn(back ? -1 : 1); else on.current.onTap();
    };
    el.addEventListener("click", click); const stop = swipes(el, (way) => { if (!el.classList.contains("scrolling")) void f.turn(f.body.classList.contains("vertical") ? (way === 1 ? -1 : 1) : way); });
    return () => { stop(); el.removeEventListener("click", click); deaf(); f.destroy(); };
  }, [source.key, source.count]);
  useImperativeHandle(ref, () => ({
    goTo: (p) => flow.current.goTo(p), show: (s, signal) => flow.current.show(s, signal), unlight: () => flow.current.unlight(), next: () => void flow.current.turn(1), prev: () => void flow.current.turn(-1), clearSelection: () => getSelection()?.removeAllRanges(),
  }), []);
  useLayoutEffect(() => { flow.current.setMarks(marks); }, [marks]);
  useLayoutEffect(() => { flow.current.setConvert(convert); }, [convert]);
  useLayoutEffect(() => { flow.current.setTurn(turn); }, [turn]);
  useLayoutEffect(() => { flow.current.setLayout(layout); void document.fonts.ready.then(() => flow.current.relayout()); }, [layout.scroll, layout.vertical, layout.gap, look]);
  return <div className="flow" ref={host} style={style} lang={lang} tabIndex={-1} />;
}
