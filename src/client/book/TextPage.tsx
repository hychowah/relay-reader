import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import "@fontsource/stix-two-math/index.css";
import { chaptersWith, inChapter, inPdf, type Chapter, type Shown } from "../../shared/places.ts";
import { parseTarget } from "../../shared/text.ts";
import type { BookDetail, Position, Target, TextView } from "../../shared/types.ts";
import { api } from "../api.ts";
import type { Place, Surface, SurfaceEvents } from "../surface.ts";
import { BookPage, type TextLook } from "./BookPage.tsx";
import { Printed } from "./Printed.tsx";

interface Props extends TextLook { ref: Ref<Surface>; book: BookDetail; text: TextView; /** Figures keep their colours in a dark theme. */ asPrinted: boolean; events: SurfaceEvents; /** The user wants to see a part of the PDF on its page. */ onPage(target: Target): void }
/** A prepared PDF as text. Outside this file every place is the PDF's own: here it becomes a place in a chapter, and back. */
export function TextPage({ ref, book, text, asPrinted, events, onPage, ...look }: Props) {
  const page = useRef<Surface>(null), host = useRef<HTMLDivElement>(null), loaded = useRef(new Map<number, Chapter>()), chapter = useRef(0), latest = useRef(0), [looking, setLooking] = useState<{ target: string; doubt?: string } | null>(null);
  const load = async (n: number) => { const c = await api.chapter(book.id, text.version, n); loaded.current.set(n, c); return c; };
  /** Finds a place among the chapters. Null when another was asked for in the meantime, or the page is gone. */
  const find = async (to: Position | Target): Promise<(Shown & { s: number }) | null> => {
    const mine = ++latest.current, found = await Promise.all(chaptersWith(text.starts, to.s).map(async (s) => ({ ...inChapter(await load(s), to), s }))); if (mine !== latest.current) return null;
    return found.reduce((a, b) => b.sure > a.sure ? b : a);
  };
  useEffect(() => () => { latest.current++; }, []); // What is still on its way finds no page.
  useImperativeHandle(ref, () => ({
    goTo: async (to) => { const f = await find(to); if (f) await page.current!.goTo({ s: f.s, o: f.o }); },
    show: async (target, signal) => { const f = await find(target); signal?.throwIfAborted(); if (!f) throw new DOMException("Another place was asked for.", "AbortError"); return page.current!.show(f, signal); },
    unlight: () => page.current!.unlight(), next: () => page.current!.next(), prev: () => page.current!.prev(), clearSelection: () => page.current!.clearSelection(),
  }), [book.id, text.version]);
  const onPlace = ({ from, to }: Place, by: "user" | "jump" | "layout") => {
    const c = loaded.current.get(from.s); if (!c) return; chapter.current = from.s; events.onPlace(inPdf(c, from.o, to.o), by);
    const f = host.current!.querySelector(".flow")!.getBoundingClientRect(); // The figures of the next pages, before they are turned to.
    for (const i of host.current!.querySelectorAll<HTMLImageElement>("img[loading=lazy]")) { const r = i.getBoundingClientRect(); if (r.left < f.right + 2 * f.width && r.right > f.left - f.width && r.top < f.bottom + 2 * f.height && r.bottom > f.top - f.height) i.loading = "eager"; }
  };
  const click = (e: React.MouseEvent) => {
    const on = (e.target as Element).closest<HTMLElement>("[data-part],.look"); if (!on) return; e.stopPropagation();
    setLooking(on.dataset.part ? { target: on.dataset.part } : loaded.current.get(chapter.current)!.blocks[Number(on.id.slice("b-m".length))]);
  };
  const source = { key: `${book.id}/${text.version}`, count: text.starts.length, load: async (n: number) => (await load(n)).html };
  return <div className={`textv${asPrinted ? " printed" : ""}`} ref={host} onClickCapture={click}>
    <BookPage ref={page} source={source} marks={NONE} {...look} events={{ ...events, onPlace, onSelect: () => {} }} />
    {looking && <Printed book={book} {...looking} onClose={() => setLooking(null)} onPage={() => { setLooking(null); onPage(parseTarget(looking.target)!); }} />}
  </div>;
}
const NONE: never[] = [];
