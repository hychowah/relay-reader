// Turns the blocks that were read from a book's page pictures into its transcript: items in reading order, each with its
// place, headings, label and any doubt about its numbers, and the passages that a search ranks. It uses no files and no tool.
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { chapterAt, targetId } from "../../shared/text.ts";
import type { Area, TocItem } from "../../shared/types.ts";
import type { PdfPage, Run } from "../pdf.ts";
import type { Block, Kind } from "./marker.ts";

export interface Item {
  s: number;
  /** Where its words start in the page's stored text, or those before it when it has none. */
  o: number;
  kind: Kind; headings: string[];
  /** What the book calls it: "Table 5.4", "表 1-5", "(7.17)". */
  label: string | null;
  /** For the agent: formulas as LaTeX between dollar signs, a table as short HTML. */
  text: string;
  target: string;
  /** Why its numbers need a look at the page. Only numbers are compared with the PDF's stored text: a wrong symbol, or a right number in the wrong column, is not found. */
  doubt: string | null;
}
/** Items `from` to `to`, both included, that are searched and shown together. */
export interface Passage { from: number; to: number }
export interface Transcript { items: Item[]; passages: Passage[]; /** The number printed on each page, where it is known. */ printed: (string | null)[] }

type Node = DefaultTreeAdapterTypes.ChildNode;
interface Table { head: string[]; rows: string[]; /** Rows after which the table can be cut: no cell reaches over the cut. */ cuts: Set<number> }
const kids = (n: Node) => "childNodes" in n ? n.childNodes : [], attr = (n: Node, name: string) => "attrs" in n ? n.attrs.find((a) => a.name === name)?.value : undefined;

/** The words of some markup. Inside a table a line end is a space. */
function words(nodes: Node[], line = "\n"): string {
  return nodes.map((n): string => {
    if (n.nodeName === "#text") return (n as DefaultTreeAdapterTypes.TextNode).value.replace(/\s+/g, " ");
    const inside = () => words(kids(n), line);
    switch (n.nodeName) {
      case "math": { const d = attr(n, "display") === "block" ? "$$" : "$", latex = inside().trim(); return latex && `${d}${latex}${d}`; }
      case "sup": return `^{${inside().trim()}}`; case "sub": return `_{${inside().trim()}}`;
      case "br": return line; case "li": return `- ${inside().trim()}${line}`;
      case "p": case "div": case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": case "ul": case "ol": { const t = inside().trim(); return t && t + line; }
      case "table": { const { head, rows } = tableOf(n); return `<table>${[...head, ...rows].join("")}</table>`; }
      default: return inside();
    }
  }).join("");
}
function tableOf(node: Node): Table {
  const found: { html: string; head: boolean; down: number }[] = [];
  const walk = (n: Node) => { for (const k of kids(n)) if (k.nodeName === "tr") {
    const cells = kids(k).filter((c) => c.nodeName === "td" || c.nodeName === "th"), span = (c: Node, name: string) => Number(attr(c, name)) > 1 ? ` ${name}=${attr(c, name)}` : "";
    found.push({ html: `<tr>${cells.map((c) => `<${c.nodeName}${span(c, "rowspan")}${span(c, "colspan")}>${words(kids(c), " ").trim()}`).join("")}`, head: cells.some((c) => c.nodeName === "th"), down: Math.max(1, ...cells.map((c) => Number(attr(c, "rowspan")) || 1)) });
  } else if (k.nodeName !== "td") walk(k); };
  walk(node); let reach = 0; const cuts = new Set<number>(); found.forEach((r, i) => { reach = Math.max(reach, i + r.down); if (reach <= i + 1) cuts.add(i + 1); });
  let head = 0; while (head < found.length - 1 && (found[head].head || (head && !cuts.has(head)))) head++; if (!head && found.length > 1) head = 1;
  while (head < found.length && !cuts.has(head)) head++;
  return { head: found.slice(0, head).map((r) => r.html), rows: found.slice(head).map((r) => r.html), cuts: new Set([...cuts].filter((c) => c > head).map((c) => c - head)) };
}

/** An item's text without the marks of a table. A "<" in a formula stays. */
export const unmarked = (text: string) => text.replace(/<\/?(?:table|tr|th|td)(?: (?:row|col)span=\d+)*>/g, " ");

// Labels
const NUMBER = String.raw`[A-Z]?[.\-]?\d+(?:\s?[.\-\u2010-\u2013\u2043]\s?\d+)*[A-Za-z]?(?!\w|\.\d)`;
const TITLE = new RegExp(String.raw`^\s*(table|表|figure|fig\.|图|圖)\s*(${NUMBER})`, "i"), EQUATION = /\(([A-Z]?\d+[.\-\u2013]\d+[a-z]?)\)[\s$]*$/;
const tidy = (n: string) => n.replace(/\s/g, "").replace(/[\u2010-\u2013\u2043]/g, "-");
/** The label a title starts with, and what it names. */
function titleOf(text: string): { of: "table" | "figure"; label: string } | null {
  const m = TITLE.exec(text); if (!m) return null; const name = m[1].toLowerCase(), of = name === "table" || name === "表" ? "table" : "figure";
  return { of, label: `${/^[a-z]/.test(name) ? of[0].toUpperCase() + of.slice(1) : m[1]} ${tidy(m[2])}` };
}

/** A label as a key, the same however the book writes it: "Eq. 7.17" and "(7.17)" are both "e7.17". */
const keyFor = (name: string, number: string) => `${/^(t|表)/i.test(name) ? "t" : /^(f|图|圖)/i.test(name) ? "f" : "e"}${tidy(number).toLowerCase()}`;
export const labelKey = (label: string) => { const [name, number] = label.startsWith("(") ? ["", label.slice(1, -1)] : label.split(" "); return keyFor(name, number); };
/** The keys of the tables, figures and equations that some words point to, such as "see Table 5.4" or "Equations 7.15 and 7.16". */
export function mentions(text: string): string[] {
  const list = String.raw`\(?${NUMBER}\)?`, found = text.replace(/[$]/g, "").matchAll(new RegExp(String.raw`(tables?|figures?|figs?\.|equations?|eqs?\.|[表图圖式])\s*[(（]?\s*(${list}(?:\s*(?:,|and|or|to|through|~|、|和|与)\s*${list})*)`, "gi"));
  return [...new Set([...found].flatMap(([, name, numbers]) => (numbers.match(new RegExp(NUMBER, "g")) ?? []).map((n) => keyFor(name, n))))];
}

// The number check
const plain = (t: string) => t.normalize("NFKC").replace(/(\d)\s*\.\s+(?=\d)/g, "$1.").replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
const numbers = (t: string): string[] => plain(t).match(/\d+(?:\.\d+)*/g) ?? [];
/** Compares the numbers that were read with those the PDF stores in the same box. Stored table cells often run together ("80120" for 80 and 120), so a number may be cut from a longer one, but not at its decimal point; each digit counts once. A picture in the block has numbers of its own that no text needs to repeat, but not half of one that was read. */
function numberDoubt(read: string, stored: string, pictured: boolean): string | null {
  const seen = numbers(read), pool = numbers(stored).map((n) => ({ n, cut: false })), extra: string[] = [];
  for (const n of seen.toSorted((a, b) => b.length - a.length)) {
    const part = new RegExp(`(?<!\\.)${n.replaceAll(".", "\\.")}(?!\\.)`); let i = pool.findIndex((p) => p.n === n); if (i < 0) i = pool.findIndex((p) => part.test(p.n)); if (i < 0) { extra.push(n); continue; }
    const [{ n: from }] = pool.splice(i, 1); pool.push(...from.split(part).flatMap(numbers).map((rest) => ({ n: rest, cut: true })));
  }
  const unread = pool.filter((p) => p.cut || !pictured).map((p) => p.n);
  if (extra.length > seen.length / 2 && extra.length > 2) return "The PDF holds this mostly as a picture, so its numbers could not be checked.";
  const list = (all: string[]) => { const some = [...new Set(all)]; return some.length > 6 ? `${some.slice(0, 6).join(", ")} and ${some.length - 6} more` : some.join(", "); }, are = (all: string[]) => new Set(all).size > 1 ? "are" : "is";
  const parts = [...(extra.length ? [`${list(extra)} ${are(extra)} not in the PDF's own text here.`] : []), ...(unread.length ? [`${list(unread)} ${are(unread)} in the PDF's own text here but ${new Set(unread).size > 1 ? "were" : "was"} not read.`] : [])];
  return parts.join(" ") || null;
}


// Pieces: what one page holds, before titles find their tables and figures
interface Piece { s: number; o: number; kind: Kind; label: string | null; text: string; table?: Table; notes: string; box: Area; target: string | null; doubt: string | null }
/** Points by which a tool's box may miss the words it holds. */
const NEAR = 3;
const within = ({ area: a }: Run, box: Area) => { const x = a.x + a.w / 2, y = a.y + a.h / 2; return x >= box.x - NEAR && x <= box.x + box.w + NEAR && y >= box.y - NEAR && y <= box.y + box.h + NEAR; };
/** The longest line, in characters, that can stand between a table's title and the table, such as its unit. */
const SHORT = 80;
const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");
const around = (a: Area, b: Area): Area => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

function piecesOf(block: Block, page: PdfPage, before: number): Piece[] {
  const box = page.fromPicture(block.box), nodes = parseFragment(block.html).childNodes, { s, kind } = block;
  const runs = page.runs.filter((r) => r.str.trim() && within(r, box)), first = runs[0], last = runs.at(-1);
  const doubt = kind === "figure" || kind === "contents" ? null : numberDoubt(unmarked(words(nodes, " ")), runs.map((r) => r.str).join("\n"), block.html.includes("<img"));
  const piece: Piece = { s, o: first?.o ?? before, kind: kind as Kind, label: null, text: "", notes: "", box, target: null, doubt };
  if (kind !== "table") {
    // Words that stand together in the stored text are shown as words, so a highlight of them keeps its quote.
    const together = first && last && kind !== "equation" && kind !== "figure" && page.runs.filter((r) => r.o >= first.o && r.o <= last.o && r.str.trim()).length === runs.length;
    const text = words(nodes).trim() || (kind === "text" ? runs.map((r) => r.str).join("").trim() : ""), number = kind === "equation" ? EQUATION.exec(text)?.[1] : undefined;
    return text || kind === "figure" ? [{ ...piece, text, label: number ? `(${tidy(number)})` : null, target: together ? targetId({ s, o: first.o, e: last.e }) : null }] : [];
  }
  // One block can hold a title, its table and notes, and also the title of the table after it.
  const out: Piece[] = [];
  for (const n of nodes) {
    if (n.nodeName === "table") { out.push({ ...piece, table: tableOf(n) }); continue; }
    const text = words([n]).trim(), above = out.at(-1); if (!text) continue;
    if (above?.table && !titleOf(text)) above.notes = lines(above.notes, text); else out.push({ ...piece, kind: "caption", text, doubt: null });
  }
  if (out[0] && !out.some((p) => p.table)) out[0].doubt = doubt; return out;
}
/** Joins each title to its table or figure. A table's title stands above it; a figure's below it, or else above. */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [], titled = (p: Piece, titles: Piece[]): Piece => ({ ...p, label: titleOf(titles[0].text)!.label, text: lines(...titles.map((t) => t.text), p.text), box: titles.reduce((b, t) => around(b, t.box), p.box), doubt: [...titles.map((t) => t.doubt), p.doubt].filter(Boolean).join(" ") || null });
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i], above = out.at(-1), found = p.kind === "caption" || (p.kind === "text" && p.text.length < SHORT) ? titleOf(p.text)?.of : undefined;
    const of = found === "figure" && p.kind === "text" ? undefined : found, bare = above && above.kind === of && !above.label; // "Figure 3 shows..." is a sentence.
    if (of === "table" || (of && !bare)) { let j = i + 1; while (of === "table" && pieces[j] && (pieces[j].kind === "text" || pieces[j].kind === "caption") && pieces[j].text.length < SHORT && !titleOf(pieces[j].text)) j++; if (pieces[j]?.kind === of) { out.push(titled(pieces[j], pieces.slice(i, j))); i = j; continue; } }
    if (bare) out[out.length - 1] = titled(above, [p]);
    else if ((p.kind === "figure" || (p.kind === "caption" && !of)) && above?.kind === "figure" && !above.label) out[out.length - 1] = { ...above, text: lines(above.text, p.text), box: around(above.box, p.box), doubt: lines(above.doubt ?? "", p.doubt ?? "") || null }; // Parts a), b) and c) of one figure, each with its own words.
    else out.push(p);
  }
  return out;
}

// Items and passages
/** Words in a passage: enough to carry an equation with its conditions, few enough to rank well and to send several. A Chinese character counts as a little more than half a word. */
const PASSAGE = 350, LONGEST = 700;
const size = (text: string) => { const t = unmarked(text), han = t.match(/\p{Script=Han}/gu)?.length ?? 0; return han * 0.6 + (t.replace(/\p{Script=Han}/gu, " ").match(/\S+/g)?.length ?? 0); };
/** A table's text, in parts when it is long. Each part repeats the title, the head and the notes. */
function parts({ text, table, notes }: Piece): string[] {
  if (!table) return [text]; const whole = (rows: string[]) => lines(text, `<table>${[...table.head, ...rows].join("")}</table>`, notes), out: string[] = []; let from = 0, words = 0;
  table.rows.forEach((r, i) => { words += size(r); if (words >= PASSAGE && table.cuts.has(i + 1)) { out.push(whole(table.rows.slice(from, i + 1))); from = i + 1; words = 0; } });
  if (from < table.rows.length || !out.length) out.push(whole(table.rows.slice(from))); return out;
}
/** What a book prints above the rest of a table. */
const CONTINUED = /^[(（]\s*(续|續|cont)|^[续續]表/i;
const same = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Where each contents entry leads, from the book's own chapter down to it. */
function pathsOf(contents: TocItem[]) { const open: string[] = []; return new Map(contents.map((t) => { open.length = Math.min(open.length, t.depth); open.push(t.title); return [t, [...open]] as [TocItem, string[]]; })); }

function passagesOf(items: Item[]): Passage[] {
  const out: Passage[] = []; let from = 0;
  const close = (to: number) => { if (items.slice(from, to + 1).some((i) => i.kind !== "heading" && i.kind !== "contents" && i.text)) out.push({ from, to }); };
  for (let i = 1, words = size(items[0]?.text ?? ""); i <= items.length; i++) {
    const item = items[i], last = items[i - 1], more = item ? size(item.text) : 0; if (!item) { close(i - 1); break; }
    const section = item.headings.join() !== last.headings.join() || item.kind === "contents" || last.kind === "contents";
    // An equation stays with the words before it, which name it, and those after it, which give its symbols.
    if (section || (words + more > PASSAGE && ((item.kind !== "equation" && last.kind !== "equation") || words + more > LONGEST))) { close(i - 1); const again = !section && size(last.text) < PASSAGE / 4 && last.kind !== "table" && i - 1 > from; from = again ? i - 1 : i; words = again ? size(last.text) : 0; }
    words += more;
  }
  return out;
}

/** `pages` are the book's pages, all of them; `blocks` are in reading order. */
export function build(blocks: Block[], pages: PdfPage[], contents: TocItem[]): Transcript {
  const byPage = Map.groupBy(blocks.filter((b) => b.kind !== "margin"), (b) => b.s);
  const read = pages.map((page, s) => { let o = 0; return joined((byPage.get(s) ?? []).flatMap((b) => { const found = piecesOf(b, page, o); o = found.at(-1)?.o ?? o; return found; })); });
  // A chapter starts at its printed heading, which may be written otherwise than in the contents, such as in capitals.
  const chapters = contents.map((t) => ({ ...t, o: read[t.s]?.find((p) => p.kind === "heading" && same(p.text) === same(t.title))?.o ?? t.o })), paths = pathsOf(chapters);
  const items: Item[] = []; let chapter: TocItem | undefined, heading = "", last: Piece | undefined, titled: Piece | undefined;
  for (const [s, pieces] of read.entries()) {
    const top = pieces.findIndex((p) => p.kind !== "text" || p.text.length >= SHORT); let goesOn = false; // `top` is below a line such as "(continued)".
    for (const [i, p] of pieces.entries()) {
      // A table without a title goes on with the one before when the page says so, when it follows straight after it, or at the top of the next page.
      if (!p.table && p.text.length < SHORT && CONTINUED.test(p.text)) { goesOn = true; continue; }
      if (p.table && p.label) titled = p; else if (p.table && titled && (goesOn || last?.table && last.label === titled.label && (i === top ? s - last.s < 2 : last.s === s))) { p.label = titled.label; p.text = lines(`${titled.text.split("\n")[0]} (continued)`, p.text); }
      if (p.table) goesOn = false; if (i >= top) last = p;
      const now = chapterAt(chapters, p); if (now !== chapter) { chapter = now; heading = ""; } if (p.kind === "heading") heading = p.text.replace(/\s+/g, " ");
      const path = (chapter && paths.get(chapter)) ?? [], headings = heading && !path.some((t) => same(t) === same(heading)) ? [...path, heading] : path;
      for (const text of parts(p)) items.push({ s, o: p.o, kind: p.kind, headings, label: p.label, text, target: p.target ?? targetId({ s, o: 0, e: 0, area: p.box }), doubt: p.doubt });
    }
  }
  // The PDF's own page numbers, or else the only number in the page's header or footer.
  const margins = Map.groupBy(blocks.filter((b) => b.kind === "margin"), (b) => b.s);
  const printed = pages.map((page, s) => page.label ?? margins.get(s)?.map((b) => { const box = page.fromPicture(b.box); return page.runs.filter((r) => within(r, box)).sort((x, y) => x.area.x - y.area.x).map((r) => r.str).join("").replace(/[^\p{L}\p{N}]/gu, ""); }).find((t) => /^\d{1,4}$/.test(t)) ?? null);
  return { items, passages: passagesOf(items), printed };
}
