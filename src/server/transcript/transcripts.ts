// The transcripts of PDF books, on disk beside the library: `transcripts/index.sqlite`. A transcript is a second, better
// text of a book, read from pictures of its pages, for Relay's agent. The text the PDF stores still owns every place in
// the book, so nothing the user marked depends on a transcript, and deleting the folder only takes the better text away.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { targetId } from "../../shared/text.ts";
import type { Target } from "../../shared/types.ts";
import { labelKey, mentions, unmarked, type Item, type Transcript } from "./build.ts";

/** An item as the agent gets it. `page` counts the PDF's pages from 1; `printedPage` is the number printed on it. */
export interface Shown extends Pick<Item, "kind" | "headings" | "label" | "text" | "target" | "doubt"> { page: number; printedPage: string | null }
export interface Found { bookId: string; items: Shown[] }
/** Where a table, figure or equation stands that some items point to. */
export interface Reference { label: string; target: string; page: number }

/** Words as the index holds them: every Chinese character is one. */
const spaced = (text: string) => text.normalize("NFKC").replace(/\p{Script=Han}/gu, " $& ");
/** A question for the index: any of its words, and for Chinese any two characters that stand together. */
function anyOf(question: string): string {
  const terms = [...question.normalize("NFKC").matchAll(/(\p{Script=Han}+)|[^\s\p{Script=Han}"]+/gu)].flatMap(([word, han]) => !han ? (/[\p{L}\p{N}]/u.test(word) ? [word] : []) : han.length === 1 ? [han] : [...han].slice(1).map((c, i) => `${[...han][i]} ${c}`));
  return [...new Set(terms)].map((t) => `"${t}"`).join(" OR ");
}

export class Transcripts {
  readonly #db: DatabaseSync;
  constructor(dataDir: string) {
    const dir = join(dataDir, "transcripts"); mkdirSync(dir, { recursive: true }); this.#db = new DatabaseSync(join(dir, "index.sqlite"));
    this.#db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000;
      CREATE TABLE IF NOT EXISTS items (book_id TEXT NOT NULL, n INTEGER NOT NULL, s INTEGER NOT NULL, o INTEGER NOT NULL, kind TEXT NOT NULL, headings TEXT NOT NULL, label TEXT, key TEXT, text TEXT NOT NULL, target TEXT NOT NULL, doubt TEXT, printed TEXT, PRIMARY KEY (book_id, n)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS passages (id INTEGER PRIMARY KEY, book_id TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(text, content='', contentless_delete=1, tokenize='porter unicode61 remove_diacritics 2');`);
  }
  close() { this.#db.close(); }
  /** The books that have a transcript. */
  books(): Set<string> { return new Set(this.#db.prepare("SELECT DISTINCT book_id AS id FROM items").all().map((r) => r.id as string)); }

  /** How many places of a book's transcript need a look, or null for a book without one. */
  doubtful(bookId: string): number | null { const { items, places } = this.#db.prepare("SELECT count(*) AS items, count(DISTINCT CASE WHEN doubt IS NOT NULL THEN target END) AS places FROM items WHERE book_id = ?").get(bookId) as { items: number; places: number }; return items ? places : null; }

  /** Puts a book's transcript in place of the one before it, all at once. */
  save(bookId: string, { items, passages, printed }: Transcript) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#clear(bookId);
      const item = this.#db.prepare("INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"), passage = this.#db.prepare("INSERT INTO passages (book_id, first, last) VALUES (?,?,?)"), words = this.#db.prepare("INSERT INTO words (rowid, text) VALUES (?,?)");
      items.forEach((i, n) => item.run(bookId, n, i.s, i.o, i.kind, JSON.stringify(i.headings), i.label, i.label && labelKey(i.label), i.text, i.target, i.doubt, printed[i.s]));
      for (const { from, to } of passages) { const { lastInsertRowid } = passage.run(bookId, from, to); words.run(lastInsertRowid, spaced([...items[from].headings, ...items.slice(from, to + 1).map((i) => unmarked(i.text))].join("\n"))); }
      this.#db.exec("COMMIT");
    } catch (error) { this.#db.exec("ROLLBACK"); throw error; }
  }
  remove(bookId: string) { this.#db.exec("BEGIN IMMEDIATE"); try { this.#clear(bookId); this.#db.exec("COMMIT"); } catch (error) { this.#db.exec("ROLLBACK"); throw error; } }
  #clear(bookId: string) { this.#db.prepare("DELETE FROM words WHERE rowid IN (SELECT id FROM passages WHERE book_id = ?)").run(bookId); for (const t of ["passages", "items"]) this.#db.prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(bookId); }

  #items(bookId: string, from: number, to: number): Shown[] {
    return this.#db.prepare("SELECT * FROM items WHERE book_id = ? AND n BETWEEN ? AND ? ORDER BY n").all(bookId, from, to).map((r) => ({ page: r.s as number + 1, printedPage: r.printed, kind: r.kind, headings: JSON.parse(r.headings as string), label: r.label, text: r.text, target: r.target, doubt: r.doubt }) as Shown);
  }
  /** The passages that answer a question best, from one book or from all. Async, because ranking may come to need more than the words. */
  async search(question: string, bookId: string | undefined, limit: number): Promise<Found[]> {
    const words = anyOf(question); if (!words) return [];
    const rows = this.#db.prepare(`SELECT p.book_id AS id, p.first, p.last FROM words JOIN passages p ON p.id = words.rowid WHERE words MATCH ? AND (? IS NULL OR p.book_id = ?) ORDER BY bm25(words) LIMIT ?`).all(words, bookId ?? null, bookId ?? null, limit) as { id: string; first: number; last: number }[];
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
  /** The tables, figures and equations that some items name and that are not among them. */
  references(bookId: string, items: Shown[]): Reference[] {
    const here = new Set(items.map((i) => i.target)), find = this.#db.prepare("SELECT label, target, s FROM items WHERE book_id = ? AND key = ? ORDER BY n LIMIT 1");
    return [...new Set(items.flatMap((i) => mentions(i.text)))].flatMap((key) => { const r = find.get(bookId, key); return r && !here.has(r.target as string) ? [{ label: r.label as string, target: r.target as string, page: r.s as number + 1 }] : []; }).slice(0, 12);
  }
  /** The items whose numbers need a look at the page. */
  doubts(bookId: string): Shown[] { return this.#db.prepare("SELECT min(n) AS n FROM items WHERE book_id = ? AND doubt IS NOT NULL GROUP BY target ORDER BY n").all(bookId).flatMap((r) => this.#items(bookId, r.n as number, r.n as number)); }
}
