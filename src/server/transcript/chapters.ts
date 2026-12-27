// The Text view of a prepared PDF: its blocks as chapters of safe markup, for the page that shows ebooks, each with its
// places in the PDF. Like build.ts it uses no files and no tool.
import temml from "temml";
import type { Block, Chapter, Run } from "../../shared/places.ts";
import { targetId } from "../../shared/text.ts";
import type { Area, TocItem } from "../../shared/types.ts";
import { cleanHtml } from "../import/clean.ts";
import type { Checked } from "./build.ts";

/** A contents entry with the block it leads to, counted among the blocks. */
export interface Entry extends TocItem { block: number }
/** Characters of markup after which a chapter ends at the next heading, and after which it ends anyway: a phone lays out a chapter at once. */
const LONG = 60_000, TOO_LONG = 180_000;
/** A block on its way to the page. The parts of a paragraph that pages, columns or a figure broke are one piece. */
interface Piece { from: number; html: string; /** Set for a plain paragraph: the words between its tags, with those joined to it. */ inner?: string; /** A picture in the middle of a text: the paragraph before it may go on after it. */ within?: boolean }

const plain = (html: string) => html.replace(/<br\b[^>]*>/g, " ").replace(/<\/?[a-z!][^>]*>/gi, "").replace(/&(lt|gt|amp|quot|#39);/g, (_, n: string) => ({ lt: "<", gt: ">", amp: "&", quot: '"', "#39": "'" })[n]!);
const HAN = /\p{Script=Han}/u;
/** As large as it is printed. The character before it gives it a place in the text. */
const picture = ({ s, sideways }: Checked, area: Area) => { const [w, h] = (sideways ? [area.h, area.w] : [area.w, area.h]).map((n) => Math.round(n * 4 / 3)); return `\u200b<img src="${targetId({ s, o: 0, e: 0, area })}" width="${w}" height="${h}"/>`; };
const mark = (i: number) => `<a class="look" id="m${i}"></a>`;

/** A formula as it was read, without the few tags that stray into it. A "<" that belongs to the formula stays. */
const untagged = (html: string) => html.replace(/<(\w+)\b[^<>]*>(?=[\s\S]*<\/\1>)|<\/\w+>|<(?:br|img|math)\b[^<>]*>/g, " ").replace(/<(?=[a-z!/])/gi, "&lt;");
/** Its LaTeX. A bare "%" would start a comment there. */
const latexOf = (html: string) => plain(untagged(html)).replace(/\\[\s\S]|%/g, (c) => c === "%" ? "\\%" : c);
/** The markup's formulas as MathML, or null for the markup when one of them on a line of its own cannot be set. */
function formulas(html: string): string | null {
  let whole = true; const out = html.replace(/<math([^>]*)>([\s\S]*?)<\/math>/g, (_, attrs: string, latex: string) => {
    const displayMode = attrs.includes("block"), tex = latexOf(latex); try { return temml.renderToString(tex, { displayMode, throwOnError: true }); } catch { if (displayMode) whole = false; return `<code>${untagged(latex)}</code>`; }
  });
  return whole ? out : null;
}
/** A block's markup, made safe by itself: a tag that was left open ends with its block. The tool's own pictures go. Null as for `formulas`. */
function tidy(html: string): string | null {
  const set = formulas(html); return set && cleanHtml(set, { image: () => null, link: () => null }).html.trim();
}
const letters = (s: string) => s.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
/** The part of a figure's box without the title that is printed under or over it: that title is set as text. Only whole lines at the edge that hold the title's words in their order and nothing else are left out. When in doubt the box stays whole: a title seen twice is better than half a drawing. */
function drawing({ box, runs, sideways }: Checked, titles: string[]): Area {
  if (sideways) return box;
  const said = letters(plain(titles.join(" "))), lines: { top: number; end: number; runs: Checked["runs"] }[] = []; let top = box.y, end = box.y + box.h;
  for (const r of runs.toSorted((a, b) => a.area.y - b.area.y)) { const last = lines.at(-1), { y, h } = r.area; if (last && y + h / 2 < last.end) { last.runs.push(r); last.end = Math.max(last.end, y + h); } else lines.push({ top: y, end: y + h, runs: [r] }); }
  for (const over of [true, false]) {
    let words = "", edge = over ? top : end, count = 0, narrow = 0, left = 0;
    for (const l of over ? lines : lines.toReversed()) {
      const own = letters(l.runs.toSorted((a, b) => a.area.x - b.area.x).map((r) => r.str).join("")), all = over ? words + own : own + words; if ((over ? l.top - edge : edge - l.end) > 14 || l.runs.some((r) => r.turn) || !own || !said.includes(all)) break; // Words up the side of a photo are as high as the photo.
      words = all; edge = over ? l.end : l.top; count++; left = Math.min(...l.runs.map((r) => r.area.x)); if (Math.min(box.x + box.w, Math.max(...l.runs.map((r) => r.area.x + r.area.w))) - left < box.w * 0.6) narrow++;
    }
    if (words.length < 6 || (narrow * 2 > count && !(count === 1 && left < box.x + box.w / 2 && titles.some((t) => letters(plain(t)) === words)))) continue; // Lines that break early have the drawing beside them. A short title is one line, but not one at the right.
    if (over) top = edge + 2; else end = edge - 2;
  }
  return end - top > box.h / 3 ? { ...box, y: top, h: end - top } : box;
}
function pieceOf(b: Checked, i: number, level: number): Piece | null {
  const figure = (titles: string[], after = "") => ({ from: i, html: `<p class="fig" id="${i}">${picture(b, titles.length ? drawing(b, titles) : b.box)}</p>${titles.map((t) => t.replace(/^<p\b[^>]*>/, '<p class="cap">')).join("")}${after}` });
  const html = tidy(b.html); if (html === null) return figure([]);
  if (b.kind === "figure") return figure((html.match(/<p\b[^>]*>[\s\S]*?<\/p>/g) ?? []).filter((p) => plain(p).trim()));
  const lists: boolean[] = [], unsigned = html.replace(/<(\/?)[uo]l\b([^>]*)>|(<li\b[^>]*>)\s*(?:[•▪◦●■]|–(?!\s*(?:<[^>]*>\s*)*[\d.,])\s)\s*/g, (all, end: string, attrs: string, item?: string) => { if (item) return lists.at(-1) ? all : item; if (end) lists.pop(); else lists.push(attrs.includes("list-style-type:none")); return all; }); // A list that draws no signs keeps the printed ones.
  const look = b.doubt || b.html.includes("<img") ? mark(i) : "", body = unsigned.replace(/<p\b[^>]*>\s*<\/p>/g, "").trim().replace(/<ol\b[^>]*>/g, /<li\b[^>]*>\s*(?:<\w+>)?[([]?\w{1,4}[).\]、]/.test(html) ? '<ol style="list-style-type:none">' : "$&"); // A dash right before its word or before a number may be a minus. Most lists carry their printed numbers.
  if (!plain(body).trim()) return look ? { ...figure([], `<p class="cap">${look}</p>`), within: b.kind === "text" && !b.doubt } : null; // Something stands there that was not read.
  if (b.kind === "heading") return { from: i, html: `<h${level} id="${i}">${body.replace(/<\/?(h[1-6]|p|hr)\b[^>]*>/g, " ").trim()}${b.doubt ? mark(i) : ""}</h${level}>` };
  const only = /^<p\b[^>]*>((?:(?!<p\b)[\s\S])*)<\/p>$/.exec(body)?.[1];
  if (only !== undefined && b.kind === "text" && !b.aside) return { from: i, html: "", inner: `<span id="${i}">${only}${look}</span>` };
  const tagged = !/^<(p|ul|ol|table|pre|h[1-6]|blockquote|div|dl)\b/.test(body) ? `<p>${body}</p>` : b.kind === "table" ? body.replace(/<p\b[^>]*>/g, '<p class="cap">') : body, cls = b.aside ? "note" : b.kind === "caption" ? "cap" : b.kind === "equation" ? "eq" : "";
  const first = tagged.replace(/^<(\w+)\b([^>]*)>/, (_, tag: string, rest: string) => `<${tag} id="${i}"${cls ? ` class="${cls}"` : ""}${rest}>`); // Of two attributes with one name the first counts.
  return { from: i, html: first.endsWith("</p>") && look ? `${first.slice(0, -4)}${look}</p>` : first + (look && `<p class="cap">${look}</p>`) };
}
/** Words printed beside the text, such as the terms some books repeat there: narrow, and next to every wide block of the page. */
function besides(blocks: Checked[]): Set<Checked> {
  const out = new Set<Checked>(); for (const all of Map.groupBy(blocks.filter((b) => b.kind === "text" || b.kind === "heading"), (b) => b.s).values()) {
    const most = Math.max(...all.map((b) => b.box.w)), wide = all.filter((b) => b.box.w > most / 2); for (const b of all) if (b.box.w < most * 0.35 && wide.every((w) => b.box.x + b.box.w <= w.box.x + 2 || b.box.x >= w.box.x + w.box.w - 2)) out.add(b);
  }
  return out;
}
/** Whether a paragraph goes on in a later one, which may be on a later page. A new Chinese paragraph starts like any other line, so there only a new page tells. */
function goesOn(a: string, b: string, later: boolean): boolean {
  const before = plain(a).trimEnd(), after = plain(b).trimStart(); if (before.length < 25 || /^\s*(?:<span[^>]*>)?\s*<math/.test(b)) return false;
  return HAN.test(before.at(-1) ?? "") || before.endsWith("，") ? later && HAN.test(after[0] ?? "") : /[\p{L},\-\u2010]$/u.test(before) && /^\p{Ll}/u.test(after);
}

/** The characters a block's words share with those the PDF stores in its box. Where the two differ, it looks for the nearest place where they agree again. */
function shared(text: string, from: number, { s, runs }: Checked, start: number): Run[] {
  const stored: { c: string; o: number }[] = []; for (const r of runs) { const last = stored.at(-1); if (last && r.o > last.o + 1) stored.push({ c: " ", o: last.o + 1 }); for (let k = 0; k < r.str.length; k++) stored.push({ c: r.str[k], o: r.o + k }); }
  const same = (i: number, j: number) => text[i] === stored[j].c || (/\s/.test(text[i]) && /\s/.test(stored[j].c)), agree = (i: number, j: number) => { let n = 0; while (n < 5 && i + n < text.length && j + n < stored.length && same(i + n, j + n)) n++; return n === 5 || (n > 1 && i + n === text.length); };
  const out: Run[] = [[from, s, start, 0]]; let i = 0, j = 0;
  while (i < text.length && j < stored.length) {
    if (same(i, j)) { const last = out.at(-1)!; if (last[0] + last[3] === from + i && last[2] + last[3] === stored[j].o) last[3]++; else out.push([from + i, s, stored[j].o, 1]); i++; j++; continue; }
    let found: [number, number] | null = null; for (let d = 1; d <= 90 && !found; d++) for (let k = 0; k <= d && !found; k++) if (agree(i + k, j + d - k)) found = [i + k, j + d - k];
    if (found) [i, j] = found; else i += 8; // A formula, most often: the PDF stores its signs in another order.
  }
  return out.filter((r, k) => !k || r[3] > 2);
}

/** `blocks` are in reading order, without what stands in the margins. */
export function chaptersOf(blocks: Checked[], contents: Entry[]): Chapter[] {
  const depth = new Map<number, number>(); for (const t of contents) if (!depth.has(t.block)) depth.set(t.block, t.depth);
  const pieces: Piece[] = []; let open: Piece | null = null, at = 0; // `open` can still go on: since it came only what may stand between the parts of a paragraph.
  const beside = besides(blocks); blocks.forEach((block, i) => {
    const b = beside.has(block) && !depth.has(i) ? { ...block, kind: "text" as const, aside: true } : block; if (b.kind === "contents") return; const piece = pieceOf(b, i, b.kind === "heading" && depth.has(i) ? Math.min(4, 2 + depth.get(i)!) : 4); if (!piece) return;
    if (piece.inner !== undefined && open && b.s - at < 4 && !depth.has(i) && goesOn(open.inner!, piece.inner, b.s > at)) { open.inner = /[-\u2010](?:<[^>]*>|\s)*$/.test(open.inner!) ? open.inner!.replace(/[-\u2010]((?:<[^>]*>|\s)*)$/, "$1") + piece.inner : `${open.inner}${HAN.test(plain(piece.inner)[0]) ? "" : " "}${piece.inner}`; at = b.s; return; }
    pieces.push(piece); if (piece.inner !== undefined) { open = piece; at = b.s; } else if (!b.aside && b.kind !== "figure" && b.kind !== "table" && b.kind !== "caption" && !piece.within) open = null;
  });
  const groups: Piece[][] = []; let size = 0;
  for (const p of pieces) {
    const d = depth.get(p.from); if (!groups.length || d === 0 || (size > LONG && (d !== undefined || blocks[p.from].kind === "heading")) || size > TOO_LONG) { groups.push([]); size = 0; }
    if (p.inner !== undefined) p.html = `<p>${p.inner}</p>`; groups.at(-1)!.push(p); size += p.html.length;
  }
  const starts = new Map<Checked, number>(); let page = -1, end = 0; for (const b of blocks) { if (b.s !== page) { page = b.s; end = 0; } starts.set(b, b.runs[0]?.o ?? end); end = b.runs.at(-1)?.e ?? end; }
  return groups.map((group): Chapter => {
    // Blocks count from 0 in each chapter.
    const own: number[] = [], raw = group.map((p) => p.html.replace(/(<\w+\b[^<>]*?) id="(m?)(\d+)"/g, (_, tag: string, m: string, i: string) => { if (!m) own.push(+i); return `${tag} id="${m}${m ? own.lastIndexOf(+i) : own.length - 1}"`; })).join("");
    const { html, text, ids } = cleanHtml(raw, { image: (src) => src, link: () => null }), from = own.map((_, k) => { let t = ids.get(String(k))!; while (/\s/.test(text[t] ?? "")) t++; return t; });
    return { html, length: text.length, runs: own.flatMap((i, k) => shared(text.slice(from[k], from[k + 1] ?? text.length), from[k], blocks[i], starts.get(blocks[i])!)), blocks: own.map((i, k) => ({ t: from[k], target: targetId({ s: blocks[i].s, o: 0, e: 0, area: blocks[i].box }), ...(blocks[i].doubt ? { doubt: blocks[i].doubt } : {}) })) };
  });
}
