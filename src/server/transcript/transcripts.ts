// The transcripts of PDF books, on disk beside the library: `transcripts/index.sqlite`. A transcript is a second, better
// text of a book, read from pictures of its pages, for Relay's agent and for the Text view. The text the PDF stores still owns every place in
// the book, so nothing the user marked depends on a transcript, and deleting the folder only takes the better text away.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { targetId } from "../../shared/text.ts";
import type { Chapter } from "../../shared/places.ts";
import type { Target, TextView, TocItem } from "../../shared/types.ts";
import { BUILT, type Item, type Transcript } from "./build.ts";

/** An item as it is given back. `page` counts the PDF's pages from 1. */
export interface Shown extends Omit<Item, "s" | "o"> { page: number }
export interface Found { bookId: string; items: Shown[] }

/** Words as the index holds them: every Chinese character is one. */
const spaced = (text: string) => text.normalize("NFKC").replace(/\p{Script=Han}/gu, " $& ");
/** How much more a word counts in a heading or a title than in the text. More did better only on the questions that chose it. */
const TITLES = 4;
/** A question for the index: any of its words, and for Chinese any two characters that stand together. */
function anyOf(question: string): string {
  const terms = [...question.normalize("NFKC").matchAll(/(\p{Script=Han}+)|[^\s\p{Script=Han}"]+/gu)].flatMap(([word, han]) => !han ? (/[\p{L}\p{N}]/u.test(word) ? [word] : []) : han.length === 1 ? [han] : [...han].slice(1).map((c, i) => `${[...han][i]} ${c}`));
  return [...new Set(terms)].map((t) => `"${t}"`).join(" OR ");
}

export class Transcripts {
  readonly #db: DatabaseSync;
  constructor(dataDir: string) {
    const dir = join(dataDir, "transcripts"); mkdirSync(dir, { recursive: true }); this.#db = new DatabaseSync(join(dir, "index.sqlite"));
    // The words keep their own copy of the text: an index without one goes on counting what was deleted, and ranks worse each time a book is prepared again.
    this.#db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000;
      CREATE TABLE IF NOT EXISTS items (book_id TEXT NOT NULL, n INTEGER NOT NULL, s INTEGER NOT NULL, o INTEGER NOT NULL, kind TEXT NOT NULL, headings TEXT NOT NULL, label TEXT, text TEXT NOT NULL, target TEXT NOT NULL, printed TEXT, refers TEXT NOT NULL, doubt TEXT, PRIMARY KEY (book_id, n)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS passages (id INTEGER PRIMARY KEY, book_id TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS views (book_id TEXT PRIMARY KEY, built INTEGER NOT NULL, view TEXT NOT NULL, contents TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS chapters (book_id TEXT NOT NULL, n INTEGER NOT NULL, chapter TEXT NOT NULL, PRIMARY KEY (book_id, n));
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(titles, text, tokenize='porter unicode61 remove_diacritics 2');`);
  }
  close() { this.#db.close(); }
  /** The books that have a transcript. */
  books(): Set<string> { return new Set(this.#db.prepare("SELECT DISTINCT book_id AS id FROM items").all().map((r) => r.id as string)); }

  /** The books that an older build.ts made. */
  outdated(): string[] { return this.#db.prepare("SELECT DISTINCT book_id AS id FROM items WHERE book_id NOT IN (SELECT book_id FROM views WHERE built = ?)").all(BUILT).map((r) => r.id as string); }

  /** How many places of a book's transcript need a look, or null for a book without one. */
  doubtful(bookId: string): number | null { const { items, places } = this.#db.prepare("SELECT count(*) AS items, count(DISTINCT CASE WHEN doubt IS NOT NULL THEN target END) AS places FROM items WHERE book_id = ?").get(bookId) as { items: number; places: number }; return items ? places : null; }

  /** Puts a book's transcript in place of the one before it, all at once. */
  save(bookId: string, { items, passages, chapters, contents, language }: Transcript) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#clear(bookId);
      const item = this.#db.prepare("INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"), passage = this.#db.prepare("INSERT INTO passages (book_id, first, last) VALUES (?,?,?)"), words = this.#db.prepare("INSERT INTO words (rowid, titles, text) VALUES (?,?,?)");
      items.forEach((i, n) => item.run(bookId, n, i.s, i.o, i.kind, JSON.stringify(i.headings), i.label, i.text, i.target, i.printedPage, JSON.stringify(i.refersTo), i.doubt));
      for (const p of passages) { const { lastInsertRowid } = passage.run(bookId, p.from, p.to); words.run(lastInsertRowid, spaced(p.titles), spaced(p.words)); }
      const view: TextView = { version: Date.now(), starts: chapters.map((c) => c.runs[0]?.[1] ?? 0), language }, chapter = this.#db.prepare("INSERT INTO chapters VALUES (?,?,?)");
      this.#db.prepare("INSERT INTO views VALUES (?,?,?,?)").run(bookId, BUILT, JSON.stringify(view), JSON.stringify(contents)); chapters.forEach((c, n) => chapter.run(bookId, n, JSON.stringify(c)));
      this.#db.exec("COMMIT");
    } catch (error) { this.#db.exec("ROLLBACK"); throw error; }
  }
  /** The Text view of a book and its contents, or null for a book without one. */
  view(bookId: string): { text: TextView; toc: TocItem[] } | null { const r = this.#db.prepare("SELECT view, contents FROM views WHERE book_id = ?").get(bookId) as { view: string; contents: string } | undefined, text = r && JSON.parse(r.view) as TextView; return text?.starts.length ? { text, toc: JSON.parse(r!.contents) } : null; }
  /** Null when the book has no such chapter, or was made again since `version`. */
  chapter(bookId: string, n: number, version: number): Chapter | null { const r = this.view(bookId)?.text.version === version && this.#db.prepare("SELECT chapter FROM chapters WHERE book_id = ? AND n = ?").get(bookId, n); return r ? JSON.parse(r.chapter as string) : null; }
  remove(bookId: string) { this.#db.exec("BEGIN IMMEDIATE"); try { this.#clear(bookId); this.#db.exec("COMMIT"); } catch (error) { this.#db.exec("ROLLBACK"); throw error; } }
  #clear(bookId: string) { this.#db.prepare("DELETE FROM words WHERE rowid IN (SELECT id FROM passages WHERE book_id = ?)").run(bookId); for (const t of ["passages", "items", "views", "chapters"]) this.#db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(bookId); }

  #items(bookId: string, from: number, to: number): Shown[] {
    return this.#db.prepare("SELECT * FROM items WHERE book_id = ? AND n BETWEEN ? AND ? ORDER BY n").all(bookId, from, to).map((r) => ({ page: r.s as number + 1, printedPage: r.printed, kind: r.kind, headings: JSON.parse(r.headings as string), label: r.label, text: r.text, target: r.target, refersTo: JSON.parse(r.refers as string), doubt: r.doubt }) as Shown);
  }
  /** The passages of some books that answer a question best. */
  search(question: string, bookIds: string[], limit: number): Found[] {
    const words = anyOf(question); if (!words) return [];
    const rows = this.#db.prepare(`SELECT p.book_id AS id, p.first, p.last FROM words JOIN passages p ON p.id = words.rowid WHERE words MATCH ? AND p.book_id IN (SELECT value FROM json_each(?)) ORDER BY bm25(words, ${TITLES}, 1) LIMIT ?`).all(words, JSON.stringify(bookIds), limit) as { id: string; first: number; last: number }[];
    return rows.map((r) => ({ bookId: r.id, items: this.#items(r.id, r.first, r.last) }));
  }
  /** The transcript from a place on, or from the `next` of the call before, for about `chars` characters and at least one item. `next` counts items, because the parts of a long table share one target. */
  text(bookId: string, from: Target | number, chars: number): { items: Shown[]; next: number | null } {
    const first = typeof from === "number" ? from : this.#db.prepare("SELECT min(n) AS n FROM items WHERE book_id = ? AND target = ?").get(bookId, targetId(from))?.n
      // Not an item's own target: the item that holds the place, or the next one.
      ?? (from.o ? this.#db.prepare("SELECT n FROM items WHERE book_id = ? AND s = ? AND o <= ? ORDER BY o DESC, n LIMIT 1").get(bookId, from.s, from.o)?.n : undefined) ?? this.#db.prepare("SELECT min(n) AS n FROM items WHERE book_id = ? AND s >= ?").get(bookId, from.s)?.n;
    if (typeof first !== "number") return { items: [], next: null };
    const items: Shown[] = []; let left = chars; for (const item of this.#items(bookId, first, first + 400)) { if (items.length && item.text.length > left) return { items, next: first + items.length }; items.push(item); left -= item.text.length; }
    return { items, next: this.#items(bookId, first + items.length, first + items.length).length ? first + items.length : null };
  }
  /** The items whose numbers need a look at the page. */
  doubts(bookId: string): Shown[] { return this.#db.prepare("SELECT min(n) AS n FROM items WHERE book_id = ? AND doubt IS NOT NULL GROUP BY target ORDER BY n").all(bookId).flatMap((r) => this.#items(bookId, r.n as number, r.n as number)); }
}
