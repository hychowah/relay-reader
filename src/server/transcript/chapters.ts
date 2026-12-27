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
interface Piece { from: number; html: string; /** Set for a plain paragraph: the words between its tags, with those joined to it. */ inner?: string }

const plain = (html: string) => html.replace(/<br\b[^>]*>/g, " ").replace(/<[^>]*>/g, "").replace(/&(lt|gt|amp|quot|#39);/g, (_, n: string) => ({ lt: "<", gt: ">", amp: "&", quot: '"', "#39": "'" })[n]!);
const HAN = /\p{Script=Han}/u;
/** As large as it is printed. The character before it gives it a place in the text. */
const picture = ({ s, sideways }: Checked, area: Area) => { const [w, h] = (sideways ? [area.h, area.w] : [area.w, area.h]).map((n) => Math.round(n * 4 / 3)); return `\u200b<img src="${targetId({ s, o: 0, e: 0, area })}" width="${w}" height="${h}"/>`; };
const mark = (i: number) => `<a class="look" id="m${i}"></a>`;

/** The markup's formulas as MathML, or null for the markup when one of them on a line of its own cannot be set. */
function formulas(html: string): string | null {
  let whole = true; const out = html.replace(/<math([^>]*)>([\s\S]*?)<\/math>/g, (_, attrs: string, latex: string) => {
    const displayMode = attrs.includes("block"), tex = plain(latex); try { return temml.renderToString(tex, { displayMode, throwOnError: true }); } catch { if (displayMode) whole = false; return `<code>${latex}</code>`; }
  });
  return whole ? out : null;
}
/** The part of a figure's box without the title that is printed under or over it: that title is set as text. */
function drawing({ box, runs, sideways }: Checked, titles: string[]): Area {
  if (sideways) return box;
  const said = plain(titles.join("")).normalize("NFKC").replace(/\s/g, ""); let { y, h } = box;
  for (const { str, area } of runs) { const own = str.normalize("NFKC").replace(/\s/g, ""); if (own.length < 6 || !said.includes(own)) continue; if (area.y > box.y + box.h / 2) h = Math.min(h, area.y - 2 - y); else { const top = area.y + area.h + 2; if (top > y) { h -= top - y; y = top; } } }
  return h > box.h / 3 ? { ...box, y, h } : box;
}
function pieceOf(b: Checked, i: number, level: number): Piece | null {
  const paragraphs = () => b.html.match(/<p\b[^>]*>[\s\S]*?<\/p>/g) ?? [], figure = (titles: string[]) => `<p class="fig" id="${i}">${picture(b, titles.length ? drawing(b, titles) : b.box)}</p>${titles.map((t) => t.replace(/^<p\b[^>]*>/, '<p class="cap">')).join("")}`;
  const html = formulas(b.html); if (html === null) return { from: i, html: figure([]) };
  if (b.kind === "figure") { const titles = paragraphs().filter((p) => plain(p).trim()); return { from: i, html: formulas(figure(titles)) ?? figure([]) }; }
  if (b.kind === "heading") { const words = html.replace(/<\/?(h[1-6]|p|hr)\b[^>]*>/g, " ").trim(); return plain(words).trim() ? { from: i, html: `<h${level} id="${i}">${words}${b.doubt ? mark(i) : ""}</h${level}>` } : null; }
  const look = b.doubt || html.includes("<img") ? mark(i) : "", body = html.replace(/<img\b[^>]*>/g, "").replace(/<p\b[^>]*>\s*<\/p>/g, "").replace(/(<li\b[^>]*>)\s*[•▪◦●■–]\s*/g, "$1").trim().replace(/<ol\b[^>]*>/g, /<li\b[^>]*>\s*(?:<\w+>)?[([]?\w{1,4}[).\]、]/.test(html) ? '<ol style="list-style-type:none">' : "$&"); // Most lists carry their printed numbers.
  if (!plain(body).trim()) return null; const only = /^<p\b[^>]*>((?:(?!<p\b)[\s\S])*)<\/p>$/.exec(body)?.[1];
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
    pieces.push(piece); if (piece.inner !== undefined) { open = piece; at = b.s; } else if (!b.aside && b.kind !== "figure" && b.kind !== "table" && b.kind !== "caption") open = null;
  });
  const groups: Piece[][] = []; let size = 0;
  for (const p of pieces) {
    const d = depth.get(p.from); if (!groups.length || d === 0 || (size > LONG && (d !== undefined || blocks[p.from].kind === "heading")) || size > TOO_LONG) { groups.push([]); size = 0; }
    if (p.inner !== undefined) p.html = `<p>${p.inner}</p>`; groups.at(-1)!.push(p); size += p.html.length;
  }
  const starts = new Map<Checked, number>(); let page = -1, end = 0; for (const b of blocks) { if (b.s !== page) { page = b.s; end = 0; } starts.set(b, b.runs[0]?.o ?? end); end = b.runs.at(-1)?.e ?? end; }
  return groups.map((group): Chapter => {
    // Blocks count from 0 in each chapter.
    const own: number[] = [], raw = group.map((p) => p.html.replace(/ id="(m?)(\d+)"/g, (_, m: string, i: string) => { if (!m) own.push(+i); return ` id="${m}${m ? own.lastIndexOf(+i) : own.length - 1}"`; })).join("");
    const { html, text, ids } = cleanHtml(raw, { image: (src) => src, link: () => null }), from = own.map((_, k) => { let t = ids.get(String(k))!; while (/\s/.test(text[t] ?? "")) t++; return t; });
    return { html, length: text.length, runs: own.flatMap((i, k) => shared(text.slice(from[k], from[k + 1] ?? text.length), from[k], blocks[i], starts.get(blocks[i])!)), blocks: own.map((i, k) => ({ t: from[k], target: targetId({ s: blocks[i].s, o: 0, e: 0, area: blocks[i].box }), ...(blocks[i].doubt ? { doubt: blocks[i].doubt } : {}) })) };
  });
}
