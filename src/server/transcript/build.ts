// Turns the blocks that were read from a book's page pictures into its transcript: items in reading order, each with its
// place, headings, label and any doubt about its numbers, and the passages that a search ranks. With it come the
// chapters of the Text view, made in chapters.ts from the same blocks. It uses no files and no tool.
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { chapterAt, targetId } from "../../shared/text.ts";
import type { Chapter } from "../../shared/places.ts";
import type { Area, TocItem } from "../../shared/types.ts";
import type { PdfPage, Run } from "../pdf.ts";
import { chaptersOf, type Entry } from "./chapters.ts";
import type { Block, Kind } from "./marker.ts";

/** Raise it when what a prepared book is built into changes, here, in chapters.ts or in what they take from marker.ts, pdf.ts and clean.ts: the queue then makes every prepared book again from what the tool wrote. */
export const BUILT = 1;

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
  /** The number printed on its page, where that is known. */
  printedPage: string | null;
  /** The other tables, figures and equations that its text names. */
  refersTo: Reference[];
  /** Why its numbers need a look at the page. Only numbers are compared with the PDF's stored text, and Chinese characters are put right from it: a wrong symbol, or a right number in the wrong column, is not found. */
  doubt: string | null;
}
/** Where a table, figure or equation of the book stands. */
export interface Reference { label: string; target: string; page: number }
/** Items `from` to `to`, both included, that are searched and shown together, and the plain words that stand for them in a search: its headings with the titles of its tables and figures, and all it says. */
export interface Passage { from: number; to: number; titles: string; words: string }
/** `contents` are the PDF's own, each at the heading it names. `language` is Chinese or unknown. */
export interface Transcript { items: Item[]; passages: Passage[]; chapters: Chapter[]; contents: TocItem[]; language: "zh" | "" }
/** A block once its words are put right and its numbers compared: `box` is in points, `runs` are the stored words in it. */
export interface Checked { s: number; kind: Block["kind"]; aside: boolean; html: string; box: Area; sideways: boolean; runs: Run[]; doubt: string | null }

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
const unmarked = (text: string) => text.replace(/<\/?(?:table|tr|th|td)(?: (?:row|col)span=\d+)*>/g, " ");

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
const labelKey = (label: string) => { const [name, number] = label.startsWith("(") ? ["", label.slice(1, -1)] : label.split(" "); return keyFor(name, number); };
/** The keys of the tables, figures and equations that some words point to, such as "see Table 5.4" or "Equations 7.15 and 7.16". */
function mentions(text: string): string[] {
  const list = String.raw`\(?${NUMBER}\)?`, found = text.replace(/[$]/g, "").matchAll(new RegExp(String.raw`(tables?|figures?|figs?\.|equations?|eqs?\.|[表图圖式])\s*[(（]?\s*(${list}(?:\s*(?:,|and|or|to|through|~|、|和|与)\s*${list})*)`, "gi"));
  return [...new Set([...found].flatMap(([, name, numbers]) => (numbers.match(new RegExp(NUMBER, "g")) ?? []).map((n) => keyFor(name, n))))];
}

// The word check
/** Not the parts of characters that some PDFs store for whole ones, such as ⻛. */
const HAN = /(?![\u2E80-\u2EFF])\p{Script=Han}/u;
/** The markup with its misread Chinese characters put right from the PDF's stored text. A tool that reads pictures takes a rare character for a common one that looks like it, and the rare ones are the terms of the trade: 剃齿 becomes 削齿. A character changes only when it was read more often than it is stored, the other one less often, and the stored one stands between the same neighbours, where the end of a cell or line is one too, and fits better there than what was read fits anywhere. */
function spelled(html: string, stored: string): string {
  const read: { at: number; c: string; first: boolean }[] = []; let first = true; for (const { 0: c, index: at } of html.matchAll(/<[^>]*>|\S/gu)) if (c.length > 2) first = true; else { read.push({ at, c: c.normalize("NFKC"), first }); first = false; }
  const print = [...stored.normalize("NFKC").replace(/\s/g, "")];
  const more = new Map<string, number>(); for (const { c } of read) if (HAN.test(c)) more.set(c, (more.get(c) ?? 0) + 1); for (const c of print) if (HAN.test(c)) more.set(c, (more.get(c) ?? 0) - 1);
  const wrong = read.flatMap(({ c }, i) => (more.get(c) ?? 0) > 0 && HAN.test(c) ? [i] : []), right = print.flatMap((c, j) => (more.get(c) ?? 0) < 0 ? [j] : []);
  const alike = (i: number, j: number, step: number) => { let n = 0; while (n < 8 && read[i + step * (n + 1)] && read[i + step * (n + 1)].c === print[j + step * (n + 1)]) n++; return n; };
  const own = new Map(wrong.map((i) => [i, Math.max(0, ...print.flatMap((c, j) => c === read[i].c ? [alike(i, j, -1) + alike(i, j, 1)] : []))]));
  const pairs = wrong.flatMap((i) => right.map((j) => { const before = alike(i, j, -1), after = alike(i, j, 1); return { i, j, n: (before || read[i].first) && (after || (read[i + 1]?.first ?? true)) ? before + after : 0 }; })).filter((p) => p.n > 1 && p.n > own.get(p.i)!).sort((a, b) => b.n - a.n), used = new Set<number>(), done = new Set<number>(), out = html.split("");
  for (const { i, j } of pairs) { const a = read[i], b = print[j]; if (done.has(i) || used.has(j) || more.get(a.c)! <= 0 || more.get(b)! >= 0) continue; done.add(i); used.add(j); more.set(a.c, more.get(a.c)! - 1); more.set(b, more.get(b)! + 1); out[a.at] = b; if (html.codePointAt(a.at)! > 0xffff) out[a.at + 1] = ""; }
  return out.join("");
}

// The number check
const numbers = (t: string): string[] => t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").match(/\d+(?:\.\d+)*/g) ?? [];
/** Compares the numbers that were read with those the PDF stores in the same box. Stored table cells often run together ("80120" for 80 and 120), so a number may be cut from a longer one, but not at its decimal point; each digit counts once. Where the stored text leaves open what a space or a line end parts, the reading decides, but only between what a book could have printed: "2. 5" is 2.5 unless it was read as two numbers (perhaps with the "- " of a list between them), and a space stands for a missing point or comma only in "0 6" and "20 000". In a `table` it does so only inside a formula, and a line end never joins, because they part two cells. `pictured` says that the block holds a picture, whose own numbers no text needs to repeat, though half of a number that was read is no such number. */
function numberDoubt(read: string, stored: string, table: boolean, pictured: boolean): string | null {
  read = read.normalize("NFKC"); stored = stored.normalize("NFKC").replace(table ? /(\d+) *\. +(?=(\d+))/g : /(\d+)\s*\.\s+(?=(\d+))/g, (_, a, b) => new RegExp(`(?<!\\d)${a}\\.\\s+(?:- )?${b}(?!\\d)`).test(read) ? `${a}. ` : `${a}.`);
  for (const n of (table ? read.match(/\$\$[^$]+\$\$|\$[^$]+\$/g)?.join() ?? "" : read).match(/(?<![\d.,])(?:0\.\d+|\d{1,3}(?:,\d{3})+)(?![.,]?\d)/g) ?? []) stored = stored.replace(new RegExp(`(?<![\\d.])${n.replace(/[.,]/g, " ")}(?![\\d.])`), n);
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
/** `placed` is false for words cut out of a table's block, such as the title of the table after it: their box is the whole block's. */
interface Piece { placed: boolean; s: number; o: number; kind: Kind; label: string | null; text: string; table?: Table; notes: string; box: Area; target: string | null; doubt: string | null }
/** Points by which a tool's box may miss the words it holds. */
const NEAR = 3;
const within = ({ area: a }: Run, box: Area) => { const x = a.x + a.w / 2, y = a.y + a.h / 2; return x >= box.x - NEAR && x <= box.x + box.w + NEAR && y >= box.y - NEAR && y <= box.y + box.h + NEAR; };
/** The longest line, in characters, that can be a title, and the longest that can stand between a table's title and the table, such as its unit or conditions. */
const SHORT = 80, BETWEEN = 200;
const lines = (...parts: string[]) => parts.filter(Boolean).join("\n");
const around = (a: Area, b: Area): Area => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

/** The word check and the number check of a block. */
function check(block: Block, page: PdfPage): Checked {
  const box = page.fromPicture(block.box), { s, kind, aside } = block, runs = page.runs.filter((r) => r.str.trim() && within(r, box));
  const stored = runs.map((r) => r.str).join("\n"), html = kind === "margin" ? block.html : spelled(block.html, stored), nodes = parseFragment(html).childNodes;
  const doubt = kind === "figure" || kind === "contents" || kind === "margin" ? null : numberDoubt(unmarked(words(nodes, " ")), stored, kind === "table", kind !== "table" && block.html.includes("<img"));
  return { s, kind, aside, html, box, sideways: page.sideways, runs, doubt };
}
function piecesOf({ s, kind, html, box, runs, doubt }: Checked, page: PdfPage, before: number): Piece[] {
  const first = runs[0], last = runs.at(-1), nodes = parseFragment(html).childNodes;
  const piece: Piece = { placed: true, s, o: first?.o ?? before, kind: kind as Kind, label: null, text: "", notes: "", box, target: null, doubt };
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
    if (above?.table && !titleOf(text)) above.notes = lines(above.notes, text); else out.push({ ...piece, placed: false, kind: "caption", text, doubt: null });
  }
  if (out[0] && !out.some((p) => p.table)) out[0].doubt = doubt; return out;
}
/** Whether a line stands below `above`, and closer to it than to what comes below the line. */
const nearer = (above: Piece, { box: { y, h } }: Piece, below: Piece) => { const gap = y - above.box.y - above.box.h; return gap > -NEAR && gap < below.box.y - y - h; };
/** Joins each title to its table or figure. A table's title stands above it, perhaps with a drawing between them; a figure's below it, or else above. */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [], titled = (p: Piece, titles: Piece[]): Piece => ({ ...p, label: titleOf(titles[0].text)!.label, text: lines(...titles.map((t) => t.text), p.text), box: titles.filter((t) => t.placed).reduce((b, t) => around(b, t.box), p.box), doubt: [...titles.map((t) => t.doubt), p.doubt].filter(Boolean).join(" ") || null });
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i], above = out.at(-1), found = p.kind === "caption" || ((p.kind === "text" || p.kind === "heading") && p.text.length < SHORT) ? titleOf(p.text)?.of : undefined;
    const of = found === "figure" && p.kind !== "caption" ? undefined : found, bare = above && above.kind === of && !above.label && p.placed; // "Figure 3 shows..." is a sentence.
    if (of === "table" || (of && !bare)) {
      // A number alone on its line has its title on the next, which can look like a heading.
      let j = i + 1; while (of === "table" && pieces[j] && (pieces[j].kind === "figure" || ((pieces[j].kind === "text" || pieces[j].kind === "caption" || (pieces[j].kind === "heading" && j === i + 1 && !p.text.replace(TITLE, "").trim() && !(bare && nearer(above, p, pieces[j])))) && pieces[j].text.length < BETWEEN && !titleOf(pieces[j].text)))) j++;
      if (pieces[j]?.kind === of) { const [drawn, titles] = [true, false].map((f) => pieces.slice(i, j).filter((q) => (q.kind === "figure") === f)); out.push(...drawn, titled(pieces[j], titles)); i = j; continue; }
    }
    if (bare) out[out.length - 1] = titled(above, [p]);
    else if ((p.kind === "figure" || (p.kind === "caption" && !of)) && above?.kind === "figure" && !above.label) out[out.length - 1] = { ...above, text: lines(above.text, p.text), box: p.placed ? around(above.box, p.box) : above.box, doubt: lines(above.doubt ?? "", p.doubt ?? "") || null }; // Parts a), b) and c) of one figure, each with its own words.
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

/** Each contents entry at the heading it names, which may be written otherwise, such as in capitals or without its number; else at the first block from its place on. */
function entriesOf(contents: TocItem[], blocks: Checked[]): Entry[] {
  const taken = new Set<number>(), names = blocks.map((b) => b.kind === "heading" ? same(words(parseFragment(b.html).childNodes)) : "");
  return contents.map((t) => {
    const title = same(t.title), first = blocks.findIndex((b) => b.s >= t.s), on = names.flatMap((name, i) => name && blocks[i].s === t.s && !taken.has(i) ? [i] : []);
    const named = on.find((i) => names[i] === title) ?? on.find((i) => Math.min(names[i].length, title.length) > 2 && (names[i].includes(title) || title.includes(names[i])));
    if (named !== undefined) taken.add(named); const later = blocks.findIndex((b) => b.s === t.s && (b.runs[0]?.o ?? -1) >= t.o), block = named ?? (later < 0 ? first < 0 ? blocks.length : first : later);
    return { ...t, o: named === undefined ? t.o : blocks[named].runs[0]?.o ?? t.o, block };
  });
}

function passagesOf(items: Item[]): Passage[] {
  const out: Passage[] = []; let from = 0;
  const close = (to: number) => {
    const held = items.slice(from, to + 1); if (!held.some((i) => i.kind !== "heading" && i.kind !== "contents" && i.text)) return;
    const titles = held.filter((i) => i.label && (i.kind === "table" || i.kind === "figure")).map((i) => i.text.split("<table>")[0]); out.push({ from, to, titles: [...items[from].headings, ...titles].join("\n"), words: held.map((i) => unmarked(i.text)).join("\n") });
  };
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
  const [text, margin] = [false, true].map((m) => blocks.filter((b) => (b.kind === "margin") === m).map((b) => check(b, pages[b.s]))), byPage = Map.groupBy(text, (b) => b.s);
  const read = pages.map((page, s) => { let o = 0; return joined((byPage.get(s) ?? []).flatMap((b) => { const found = piecesOf(b, page, o); o = found.at(-1)?.o ?? o; return found; })); });
  const chapters = entriesOf(contents, text), paths = pathsOf(chapters);
  // The PDF's own page numbers, or else the only number in the page's header or footer.
  const margins = Map.groupBy(margin, (b) => b.s);
  const printed = pages.map((page, s) => page.label ?? margins.get(s)?.map((b) => b.runs.toSorted((x, y) => x.area.x - y.area.x).map((r) => r.str).join("").replace(/[^\p{L}\p{N}]/gu, "")).find((t) => /^\d{1,4}$/.test(t)) ?? null);
  const items: Item[] = []; let chapter: TocItem | undefined, heading = "", last: Piece | undefined, titled: Piece | undefined;
  for (const [s, pieces] of read.entries()) {
    const top = pieces.findIndex((p) => p.kind !== "text" || p.text.length >= SHORT); let goesOn = false; // `top` is below a line such as "(continued)".
    for (const [i, p] of pieces.entries()) {
      // A table without a title goes on with the one before when the page says so, when it follows straight after it, or at the top of the next page.
      if (!p.table && p.text.length < SHORT && CONTINUED.test(p.text)) { goesOn = true; continue; }
      if (p.kind === "caption" && titleOf(p.text)?.of === "table") titled = undefined; // The table it names was not read as one.
      if (p.table && p.label) titled = p; else if (p.table && titled && (goesOn || last?.table && last.label === titled.label && (i === top ? s - last.s < 2 : last.s === s))) { p.label = titled.label; p.text = lines(`${titled.text.split("\n")[0]} (continued)`, p.text); }
      if (p.table) goesOn = false; if (i >= top) last = p;
      const now = chapterAt(chapters, p); if (now !== chapter) { chapter = now; heading = ""; } if (p.kind === "heading") heading = p.text.replace(/\s+/g, " ");
      const path = (chapter && paths.get(chapter)) ?? [], headings = heading && !path.some((t) => same(t) === same(heading)) ? [...path, heading] : path;
      for (const text of parts(p)) items.push({ s, o: p.o, kind: p.kind, headings, label: p.label, text, target: p.target ?? targetId({ s, o: 0, e: 0, area: p.box }), printedPage: printed[s], refersTo: [], doubt: p.doubt });
    }
  }
  const labelled = new Map<string, Reference>(); for (const { label, target, s } of items) if (label && !labelled.has(labelKey(label))) labelled.set(labelKey(label), { label, target, page: s + 1 });
  for (const item of items) item.refersTo = mentions(item.text).flatMap((key) => labelled.get(key) ?? []).filter((r) => r.label !== item.label);
  const han = items.reduce((n, i) => n + (i.text.match(/\p{Script=Han}/gu)?.length ?? 0), 0), all = items.reduce((n, i) => n + i.text.length, 0);
  return { items, passages: passagesOf(items), chapters: chaptersOf(text, chapters), contents: chapters.map(({ block: _, ...t }) => t), language: han > all * 0.2 ? "zh" : "" };
}
