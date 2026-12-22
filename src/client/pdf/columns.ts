// Splits a PDF page into the regions a reader goes through, in reading order: full-width matter, and left then
// right columns. Units are PDF points from the page's top left.
export interface Box { x: number; y: number; w: number; h: number }
export interface Region extends Box { kind: "full" | "left" | "right" }
/** A run of text as the PDF holds it: its box, with y at the top. */
export interface TextRun extends Box { text: string }
/** True when something is drawn inside the box. */
export type Ink = (x0: number, y0: number, x1: number, y1: number) => boolean;

interface Line extends Box { chars: number }

/** Joins runs on one baseline into lines. A gap wider than a word space, such as the gutter, starts a new line. */
export function toLines(runs: TextRun[]): Line[] {
  const lines: Line[] = [];
  for (const run of runs.filter((r) => r.text.trim() && r.w > 0).sort((a, b) => a.x - b.x)) {
    const base = run.y + run.h;
    const line = lines.find((l) => Math.abs(l.y + l.h - base) < Math.max(3, run.h * 0.35) && run.x - (l.x + l.w) < Math.max(l.h, run.h) * 0.95);
    if (!line) { lines.push({ x: run.x, y: run.y, w: run.w, h: run.h, chars: run.text.trim().length }); continue; }
    const right = Math.max(line.x + line.w, run.x + run.w), top = Math.min(line.y, run.y), bottom = Math.max(line.y + line.h, base);
    Object.assign(line, { w: right - line.x, y: top, h: bottom - top, chars: line.chars + run.text.trim().length });
  }
  return lines;
}

const right = (b: Box) => b.x + b.w;
const bottom = (b: Box) => b.y + b.h;

/** The gutter's centre, or null for a page without two filled columns. */
function findGutter(lines: Line[], x0: number, x1: number): number | null {
  const width = x1 - x0;
  let best = { score: 0, x: 0 };
  for (let x = x0 + width * 0.38; x <= x0 + width * 0.62; x += 1) {
    const wideLeft = lines.filter((l) => right(l) <= x && l.w > (x - x0) * 0.75 && l.x < x0 + width * 0.2);
    const wideRight = lines.filter((l) => l.x >= x && l.w > (x1 - x) * 0.75 && right(l) > x1 - width * 0.2);
    const pairs = Math.min(wideLeft.length, wideRight.length);
    // Between equal candidates take the middle of the gap, so nothing is cut at the edge of a letter.
    const room = Math.min(x - Math.max(x0, ...wideLeft.map(right)), Math.min(x1, ...wideRight.map((l) => l.x)) - x);
    const score = pairs + Math.min(room, 20) / 100;
    if (pairs >= 4 && score > best.score) best = { score, x };
  }
  return best.score ? best.x : null;
}

export function pageRegions(runs: TextRun[], page: { w: number; h: number }, ink: Ink): Region[] {
  const lines = toLines(runs).filter((l) => l.w > 0 && l.h > 0);
  // The content's own edges, found from what is drawn, so figures count too.
  let x0 = 0, x1 = page.w, y0 = 0, y1 = page.h;
  while (x0 < page.w && !ink(x0, 0, x0 + 2, page.h)) x0 += 2;
  if (x0 >= page.w) return [];
  while (x1 > x0 && !ink(x1 - 2, 0, x1, page.h)) x1 -= 2;
  while (y0 < page.h && !ink(0, y0, page.w, y0 + 2)) y0 += 2;
  while (y1 > y0 && !ink(0, y1 - 2, page.w, y1)) y1 -= 2;

  const region = (kind: Region["kind"], a: number, b: number, l: number, r: number): Region[] => {
    while (a < b && !ink(l, a, r, a + 1)) a += 1;
    while (b > a && !ink(l, b - 1, r, b)) b -= 1;
    if (b - a < 2) return [];
    while (l < r && !ink(l, a, l + 1, b)) l += 1;
    while (r > l && !ink(r - 1, a, r, b)) r -= 1;
    return [{ kind, x: l, y: a, w: r - l, h: b - a }];
  };
  const textX0 = Math.min(x1, ...lines.map((l) => l.x)), textX1 = Math.max(x0, ...lines.map(right));
  const gutter = lines.length ? findGutter(lines, textX0, textX1) : null;
  if (gutter === null) return region("full", y0, y1, x0, x1);

  const inLeft = (l: Line) => right(l) <= gutter + 2, inRight = (l: Line) => l.x >= gutter - 2;
  const column = lines.filter((l) => (inLeft(l) && l.w > (gutter - textX0) * 0.75) || (inRight(l) && l.w > (textX1 - gutter) * 0.75));
  const crossing = lines.filter((l) => !inLeft(l) && !inRight(l) && l.w > (textX1 - textX0) * 0.3);
  const clear = (a: number, b: number) => a >= b || !ink(gutter - 1.5, a, gutter + 1.5, b);
  // Runs of column lines with no full-width line, figure or rule between them.
  const splits: { a: number; b: number; n: number }[] = [];
  let run: (typeof splits)[number] | null = null;
  for (const line of [...column.map((l) => ({ l, full: false })), ...crossing.map((l) => ({ l, full: true }))].sort((p, q) => p.l.y - q.l.y)) {
    if (line.full) { run = null; continue; }
    if (!run || !clear(run.b + 1, line.l.y - 1)) splits.push(run = { a: line.l.y, b: bottom(line.l), n: 0 });
    run.b = Math.max(run.b, bottom(line.l)); run.n++;
  }
  const bands = splits.filter((s) => s.n >= 3);
  // Widen each run over short lines, headings and one-column figures until something reaches across the gutter.
  const joined: typeof bands = [];
  for (const [i, band] of bands.entries()) {
    const above = joined.at(-1), limit = above ? above.b : y0;
    if (above && clear(above.b, band.a) && !crossing.some((c) => c.y >= above.b - 1 && bottom(c) <= band.a + 1)) { above.b = band.b; above.n += band.n; }
    else {
      let a = band.a; while (a > limit && clear(a - 1, a)) a -= 1;
      // The short last line of a full-width caption or paragraph stays with it.
      const before = crossing.filter((c) => bottom(c) <= band.a + 1).sort((p, q) => bottom(q) - bottom(p))[0];
      const tail = before && lines.find((l) => inLeft(l) && l.y > before.y + 2 && l.y - bottom(before) < before.h * 0.8 && l.w < (gutter - textX0) * 0.75
        && !lines.some((r) => inRight(r) && Math.abs(r.y - l.y) < 4));
      if (before) a = Math.max(a, bottom(before) + before.h * 0.25);
      if (tail) a = Math.max(a, bottom(tail) + tail.h * 0.25);
      joined.push({ ...band, a: Math.min(a, band.a) });
    }
    const last = joined.at(-1)!, next = Math.min(bands[i + 1]?.a ?? y1, ...crossing.filter((c) => c.y >= last.b - 1).map((c) => c.y));
    while (last.b < next && clear(last.b, last.b + 1)) last.b += 1;
  }
  const out: Region[] = []; let at = y0;
  for (const band of joined) {
    if (band.a > at) out.push(...region("full", at, band.a, x0, x1));
    out.push(...region("left", band.a, band.b, x0, gutter), ...region("right", band.a, band.b, gutter, x1));
    at = band.b;
  }
  if (at < y1) out.push(...region("full", at, y1, x0, x1));
  // A page number or running head on its own is not a stop; the whole-page view still shows it.
  return out.filter((r, i) => r.kind !== "full" || r.h > 16 || (i > 0 && i < out.length - 1));
}
