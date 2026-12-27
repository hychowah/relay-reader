// How the Text view of a prepared PDF corresponds to the PDF. Every place that is kept or shared is the PDF's own, as
// `types.ts` says; only the Text view counts in chapters. This is the one file that turns one kind of place into the other.
import { parseTarget } from "./text.ts";
import type { Area, Position, Span, Target } from "./types.ts";

/** `n` characters from `t` in the chapter are the `n` characters from `o` on the PDF's page `s`. Each block starts with one of its own, which may have no length. */
export type Run = [t: number, s: number, o: number, n: number];
/** A block of the chapter: where it starts, the part of the page it was read from, and why its numbers may be wrong. */
export interface Block { t: number; target: string; doubt?: string }
/** Markup for the reader's book page. The element of block `i` has the id `b-i`, a mark beside a doubt or a picture that was left out `b-mi`, and a picture the target it shows as its address. */
export interface Chapter { html: string; length: number; runs: Run[]; blocks: Block[] }
/** Words of a chapter that show a part of the PDF. The higher `sure`, the better: 2 for the very words or the part asked for, from 1 up for the block whose words come nearest before the place, 0 when the chapter only has something of that page, below 0 when the chapter has nothing of that page. */
export interface Shown { o: number; e: number; sure: number }

/** The chapters that may show page `s`, when each starts on the page that `starts` tells. */
export function chaptersWith(starts: number[], s: number): number[] {
  const last = Math.max(0, starts.findLastIndex((p) => p <= s)); let first = last; while (first > 0 && starts[first] >= s) first--;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

const overlap = (a: Area, b: Area) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** Always finds something, because a page may be empty: then it is what comes next. */
export function inChapter({ runs, blocks, length }: Chapter, to: Position | Target): Shown {
  const whole = (i: number, sure: number): Shown => ({ o: blocks[i].t, e: blocks[i + 1]?.t ?? length, sure }), holding = (t: number) => Math.max(0, blocks.findLastIndex((b) => b.t <= t));
  if ("area" in to && to.area) {
    let best = -1, most = 0; blocks.forEach((b, i) => { const { s, area } = parseTarget(b.target)!, shared = s === to.s ? overlap(area!, to.area!) : 0; if (shared > most) { most = shared; best = i; } });
    if (best >= 0) return whole(best, 2);
  }
  const here = runs.filter((r) => r[1] === to.s), find = (o: number) => here.reduce<Run | undefined>((a, r) => r[2] <= o && (!a || r[2] > a[2] || (r[2] === a[2] && r[3] > a[3])) ? r : a, undefined);
  if (!here.length) { const next = runs.find((r) => r[1] > to.s) ?? runs.at(-1); return next ? { ...whole(holding(next[0]), 0), sure: -1 - Math.abs(next[1] - to.s) } : { o: 0, e: length, sure: -Infinity }; }
  const from = "area" in to && to.area ? undefined : find(to.o); if (!from) return whole(holding(here[0][0]), 0);
  const end = (to as Span).e, last = end > to.o ? find(end - 1) : undefined, o = from[0] + Math.min(to.o - from[2], from[3]);
  const past = to.o - from[2] - Math.max(1, from[3]); if (past >= 0) return whole(holding(from[0]), 1 + 1 / (2 + past));
  return { o, e: last && last[0] >= from[0] ? Math.max(o + 1, last[0] + Math.min(end - last[2], last[3])) : o + 1, sure: 2 };
}
/** The PDF's places of a screen that shows the characters from `from` to `to`. The first leads back to the same screen. */
export function inPdf({ runs }: Chapter, from: number, to: number): { from: Position; to: Position } {
  const before = runs.findLast(([t]) => t < to) ?? runs[0], first = runs.find(([t, , , n]) => t < to && (t >= from || t + n > from)) ?? before, at = ([t, s, o, n]: Run, c: number): Position => ({ s, o: o + Math.min(n, Math.max(0, c - t)) });
  return before && first ? { from: at(first, from), to: at(before, to) } : { from: { s: 0, o: 0 }, to: { s: 0, o: 0 } };
}
