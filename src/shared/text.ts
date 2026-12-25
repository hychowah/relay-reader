import type { Position, Target, TocItem } from "./types.ts";

const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/g;
/** Characters on one counted page. A Chinese page holds fewer, wider characters. */
export const pageSize = (sample: string) => (sample.match(CJK)?.length ?? 0) > sample.length * 0.3 ? 550 : 1700;

/** Page numbers: the page itself in a PDF, else counted along the text. */
export interface Pager { pages: number; pageOf(p: Position): number; fractionOf(p: Position): number; at(fraction: number): Position }
export function pager(lengths: number[], size: number | null): Pager {
  const starts: number[] = []; let total = 0;
  for (const n of lengths) { starts.push(total); total += n; }
  if (size === null) return {
    pages: lengths.length, pageOf: (p) => p.s + 1, fractionOf: (p) => lengths.length < 2 ? 0 : p.s / (lengths.length - 1),
    at: (f) => ({ s: Math.round(Math.max(0, Math.min(1, f)) * (lengths.length - 1)), o: 0 }),
  };
  const along = (p: Position) => Math.min(total, (starts[p.s] ?? total) + p.o);
  return {
    pages: Math.max(1, Math.ceil(total / size)),
    pageOf: (p) => Math.min(Math.max(1, Math.ceil(total / size)), Math.floor(along(p) / size) + 1),
    fractionOf: (p) => total ? along(p) / total : 0,
    at(f) { const x = Math.max(0, Math.min(1, f)) * total; let s = 0; while (s < starts.length - 1 && starts[s + 1] <= x) s++; return { s, o: Math.max(0, Math.min(lengths[s] - 1, Math.round(x - starts[s]))) }; },
  };
}

/** The last contents entry at or before a position. */
export function chapterAt(toc: TocItem[], p: Position): TocItem | undefined {
  let found: TocItem | undefined;
  for (const item of toc) if (item.s < p.s || (item.s === p.s && item.o <= p.o)) { if (!found || item.s > found.s || (item.s === found.s && item.o >= found.o)) found = item; }
  return found;
}

/** The text of a PDF page. The server and the page both use this, so offsets agree. */
export const itemText = (item: { str: string; hasEOL: boolean }) => item.str + (item.hasEOL ? "\n" : "");
export const pageText = (items: unknown[]) => items.map((i) => typeof (i as { str?: unknown }).str === "string" ? itemText(i as { str: string; hasEOL: boolean }) : "").join("");

/** Names a target for Relay's agent: words, such as `12:3400-3520`, or a part of a PDF page, such as `12@86,51,213,43`: left, top, width and height in points. */
export function targetId(t: Target): string {
  if (!t.area) return `${t.s}:${t.o}-${t.e}`;
  const x = Math.max(0, Math.floor(t.area.x)), y = Math.max(0, Math.floor(t.area.y)); return `${t.s}@${x},${y},${Math.ceil(t.area.x + t.area.w) - x},${Math.ceil(t.area.y + t.area.h) - y}`;
}
export function parseTarget(id: string): Target | null {
  const box = /^(\d{1,6})@(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5})$/.exec(id);
  if (box) { const [s, x, y, w, h] = box.slice(1).map(Number); return w && h ? { s, o: 0, e: 0, area: { x, y, w, h } } : null; }
  const m = /^(\d{1,6}):(\d{1,9})-(\d{1,9})$/.exec(id);
  return m && +m[2] < +m[3] ? { s: +m[1], o: +m[2], e: +m[3] } : null;
}

/** Lower case with straight quotes and plain spaces, always the same length as the text. */
export function fold(text: string): string {
  const low = text.toLowerCase();
  return (low.length === text.length ? low : [...text].map((c) => c.toLowerCase().length === c.length ? c.toLowerCase() : c).join(""))
    .replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[\u2010\u2011]/g, "-");
}
/** Finds a phrase in folded text, across line ends and words broken by a hyphen at a line end. */
export function phrase(query: string): RegExp | null {
  const words = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const esc = (c: string) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
  return new RegExp(words.map((w) => [...w].map(esc).join("(?:-?\\n)?")).join("\\s+"), "g");
}
