// The library on disk: `reader.sqlite` for everything that changes, and one folder per book for the original file,
// the cleaned sections and the pictures.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chapterAt, fold, pager, pageSize, phrase, type Pager } from "../shared/text.ts";
import { DEFAULT_PREFS, type BookDetail, type BookSummary, type Format, type Hit, type Mark, type MarkInput, type Position, type Prefs, type Progress, type ServerEvent, type TocItem } from "../shared/types.ts";
import { importBook } from "./import/index.ts";

export class StoreError extends Error { readonly status: 400 | 404 | 409; constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; } }

interface Row { id: string; title: string; author: string; language: string; format: Format; file: string; added_at: number; cover: string | null; toc: string; css: string; vertical: number; lengths: string; page_size: number | null; finished: number; collections: string }
interface Content { html: string[]; texts: string[] }
const KEEP_OPEN = 12;

export class Store {
  readonly #db: DatabaseSync; readonly #content = new Map<string, Content & { folded: string[] }>(); readonly #listeners = new Set<(e: ServerEvent) => void>(); readonly #adding = new Map<string, Promise<{ id: string; duplicate: boolean }>>();
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(join(dir, "books"), { recursive: true });
    this.#db = new DatabaseSync(join(dir, "reader.sqlite"));
    this.#db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, language TEXT NOT NULL, format TEXT NOT NULL, file TEXT NOT NULL, added_at INTEGER NOT NULL, cover TEXT, toc TEXT NOT NULL, css TEXT NOT NULL, vertical INTEGER NOT NULL, lengths TEXT NOT NULL, page_size INTEGER, finished INTEGER NOT NULL DEFAULT 0, collections TEXT NOT NULL DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS progress (book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE, s INTEGER NOT NULL, o INTEGER NOT NULL, device TEXT NOT NULL, device_name TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS marks (id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, kind TEXT NOT NULL, s INTEGER NOT NULL, o INTEGER NOT NULL, e INTEGER NOT NULL, color TEXT NOT NULL, quote TEXT NOT NULL, note TEXT NOT NULL, note_rev INTEGER NOT NULL, area TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS marks_book ON marks(book_id);
      CREATE TABLE IF NOT EXISTS prefs (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);`);
  }
  close() { this.#db.close(); }
  subscribe(listener: (e: ServerEvent) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  tell(event: ServerEvent) { for (const l of this.#listeners) l(event); }

  // Books
  async add(bytes: Uint8Array, name: string): Promise<{ id: string; duplicate: boolean }> {
    const id = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
    if (this.#db.prepare("SELECT 1 FROM books WHERE id = ?").get(id)) return { id, duplicate: true };
    const running = this.#adding.get(id); if (running) return { ...(await running), duplicate: true };
    const work = this.#import(id, bytes, name).finally(() => this.#adding.delete(id)); this.#adding.set(id, work); return work;
  }
  async #import(id: string, bytes: Uint8Array, name: string) {
    const { format, book } = await importBook(bytes, name);
    const dir = this.#dir(id), making = `${dir}.new`; await rm(making, { recursive: true, force: true }); await mkdir(join(making, "files"), { recursive: true });
    const file = `original.${format}`; await writeFile(join(making, file), bytes); await writeFile(join(making, "content.json"), JSON.stringify({ html: book.html, texts: book.texts }));
    for (const [n, data] of book.files) await writeFile(join(making, "files", n), data);
    await rm(dir, { recursive: true, force: true }); await rename(making, dir);
    const size = format === "pdf" ? null : pageSize(book.texts.join("").slice(0, 20000));
    this.#db.prepare("INSERT INTO books (id,title,author,language,format,file,added_at,cover,toc,css,vertical,lengths,page_size) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, book.title.slice(0, 300), book.author.slice(0, 300), book.language, format, file, Date.now(), book.cover, JSON.stringify(book.toc), book.css, book.vertical ? 1 : 0, JSON.stringify(book.texts.map((t) => t.length)), size);
    this.tell({ type: "library" }); return { id, duplicate: false };
  }
  #dir(id: string) { return join(this.dir, "books", id); }
  #row(id: string): Row { const row = this.#db.prepare("SELECT * FROM books WHERE id = ?").get(id) as Row | undefined; if (!row) throw new StoreError(404, "This book is not in the library."); return row; }
  #pager(row: Row): Pager { return pager(JSON.parse(row.lengths), row.page_size); }
  #progress(id: string): Progress | null { const p = this.#db.prepare("SELECT s, o, device, device_name AS deviceName, at FROM progress WHERE book_id = ?").get(id); return p ? { ...p } as unknown as Progress : null; }
  #summary(row: Row): BookSummary {
    const pages = this.#pager(row), p = this.#progress(row.id), at = p ?? { s: 0, o: 0 };
    const marks = (this.#db.prepare("SELECT count(*) AS n FROM marks WHERE book_id = ? AND deleted = 0 AND kind = 'highlight'").get(row.id) as { n: number }).n;
    return { id: row.id, title: row.title, author: row.author, language: row.language, format: row.format, addedAt: row.added_at, cover: !!row.cover, pages: pages.pages, page: pages.pageOf(at), fraction: pages.fractionOf(at), finished: !!row.finished, state: row.finished ? "done" : p ? "reading" : "new", collections: JSON.parse(row.collections), readAt: p?.at ?? null, device: p?.deviceName ?? null, marks };
  }
  list(): BookSummary[] { return (this.#db.prepare("SELECT * FROM books").all() as unknown as Row[]).map((r) => this.#summary(r)); }
  has(id: string): boolean { return !!this.#db.prepare("SELECT 1 FROM books WHERE id = ?").get(id); }
  /** How many characters each section has. */
  lengths(id: string): number[] { return JSON.parse(this.#row(id).lengths); }
  book(id: string): BookDetail {
    const row = this.#row(id), progress = this.#progress(id); const text = progress ? this.#load(id).texts[progress.s] ?? "" : "";
    return { ...this.#summary(row), lengths: JSON.parse(row.lengths), toc: JSON.parse(row.toc), css: row.css, vertical: !!row.vertical, progress, quote: progress ? text.slice(progress.o, progress.o + 220).replace(/\s+/g, " ").trim() : "" };
  }
  update(id: string, change: { title?: string; author?: string; finished?: boolean; collections?: string[] }) {
    const row = this.#row(id);
    this.#db.prepare("UPDATE books SET title = ?, author = ?, finished = ?, collections = ? WHERE id = ?").run(change.title?.trim().slice(0, 300) || row.title, change.author?.trim().slice(0, 300) ?? row.author, change.finished === undefined ? row.finished : change.finished ? 1 : 0, change.collections ? JSON.stringify([...new Set(change.collections.map((c) => c.trim().slice(0, 80)).filter(Boolean))]) : row.collections, id);
    this.tell({ type: "library" }); return this.#summary(this.#row(id));
  }
  async remove(id: string) { this.#row(id); this.#db.prepare("DELETE FROM books WHERE id = ?").run(id); this.#content.delete(id); await rm(this.#dir(id), { recursive: true, force: true }); this.tell({ type: "library" }); }
  original(id: string) { const row = this.#row(id); return { path: join(this.#dir(id), row.file), format: row.format, name: `${row.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim() || "book"}.${row.format}` }; }
  picture(id: string, name: string) { this.#row(id); if (!/^[\w-][\w.-]*$/.test(name)) throw new StoreError(404, "No such picture."); return join(this.#dir(id), "files", name); }
  cover(id: string) { const row = this.#row(id); if (!row.cover) throw new StoreError(404, "This book has no cover."); return this.picture(id, row.cover); }
  #load(id: string) {
    let c = this.#content.get(id);
    if (c) this.#content.delete(id);
    else { const raw = JSON.parse(readFileSync(join(this.#dir(id), "content.json"), "utf8")) as Content; c = { ...raw, folded: raw.texts.map(fold) }; }
    this.#content.set(id, c); if (this.#content.size > KEEP_OPEN) this.#content.delete(this.#content.keys().next().value!); return c;
  }
  section(id: string, s: number) { this.#row(id); const html = this.#load(id).html[s]; if (html === undefined) throw new StoreError(404, "This book has no such chapter."); return html; }

  // Text, for search and the agent
  text(id: string, from: Position, chars: number) {
    const row = this.#row(id), { texts } = this.#load(id), pages = this.#pager(row), toc = JSON.parse(row.toc) as TocItem[];
    if (!texts[from.s]) { if (from.s >= texts.length || from.s < 0) throw new StoreError(400, "That place is not in this book."); }
    const parts: { s: number; o: number; e: number; page: number; chapter: string; text: string }[] = []; let { s, o } = from, left = chars;
    while (s < texts.length && left > 0) { const piece = texts[s].slice(o, o + left); if (piece.trim()) parts.push({ s, o, e: o + piece.length, page: pages.pageOf({ s, o }), chapter: chapterAt(toc, { s, o })?.title ?? "", text: piece }); left -= piece.length; o += piece.length; if (o >= texts[s].length) { s++; o = 0; } }
    return { parts, next: s < texts.length ? { s, o } : null };
  }
  search(id: string, query: string, limit = 60): { hits: Hit[]; total: number } {
    const re = phrase(query); if (!re) return { hits: [], total: 0 };
    const row = this.#row(id), { texts, folded } = this.#load(id), pages = this.#pager(row), toc = JSON.parse(row.toc) as TocItem[], hits: Hit[] = []; let total = 0;
    folded.forEach((t, s) => { for (const m of t.matchAll(re)) { if (++total > limit) continue; const o = m.index, e = o + m[0].length, one = (x: string) => x.replace(/\s+/g, " "); hits.push({ s, o, e, before: one(texts[s].slice(Math.max(0, o - 60), o)), match: one(texts[s].slice(o, e)), after: one(texts[s].slice(e, e + 80)), page: pages.pageOf({ s, o }), chapter: chapterAt(toc, { s, o })?.title ?? "" }); } });
    return { hits, total };
  }
  searchAll(query: string, perBook = 3) { return this.list().flatMap((b) => { const r = this.search(b.id, query, perBook); return r.total ? [{ book: b, ...r }] : []; }).sort((a, b) => b.total - a.total); }
  toc(id: string) { const row = this.#row(id), pages = this.#pager(row); return (JSON.parse(row.toc) as TocItem[]).map((t) => ({ ...t, page: pages.pageOf(t) })); }
  /** Where a page of the book starts. */
  pageStart(id: string, page: number): Position { const row = this.#row(id), pages = this.#pager(row); if (page < 1 || page > pages.pages) throw new StoreError(400, `This book has pages 1 to ${pages.pages}.`); return row.page_size === null ? { s: page - 1, o: 0 } : pages.at(((page - 1) * row.page_size) / Math.max(1, (JSON.parse(row.lengths) as number[]).reduce((a, b) => a + b, 0))); }
  quote(id: string, s: number, o: number, e: number) { this.#row(id); const t = this.#load(id).texts[s]; if (!t || o < 0 || e > t.length || o >= e) throw new StoreError(400, "That passage is not in this book."); return t.slice(o, e); }

  // Reading place: the latest page read on any device wins.
  setProgress(id: string, p: Progress) {
    const row = this.#row(id), lengths = JSON.parse(row.lengths) as number[]; if (p.s >= lengths.length) throw new StoreError(400, "That place is not in this book.");
    const at = Math.min(p.at, Date.now()); // A device with a fast clock must not win for ever.
    const r = this.#db.prepare(`INSERT INTO progress (book_id,s,o,device,device_name,at) VALUES (?,?,?,?,?,?) ON CONFLICT(book_id) DO UPDATE SET s=excluded.s,o=excluded.o,device=excluded.device,device_name=excluded.device_name,at=excluded.at WHERE excluded.at >= progress.at`).run(id, p.s, Math.min(p.o, lengths[p.s]), p.device, p.deviceName, at);
    const progress = this.#progress(id)!; if (r.changes) this.tell({ type: "progress", bookId: id, progress }); return progress;
  }

  // Highlights, notes and bookmarks
  #mark(r: Record<string, unknown>): Mark { return { id: r.id, bookId: r.book_id, kind: r.kind, s: r.s, o: r.o, e: r.e, color: r.color, quote: r.quote, note: r.note, noteRev: r.note_rev, area: r.area ? JSON.parse(r.area as string) : null, createdAt: r.created_at, updatedAt: r.updated_at } as Mark; }
  marks(id?: string): Mark[] { if (id) this.#row(id); return (id ? this.#db.prepare("SELECT * FROM marks WHERE deleted = 0 AND book_id = ? ORDER BY s, o").all(id) : this.#db.prepare("SELECT * FROM marks WHERE deleted = 0 ORDER BY book_id, s, o").all()).map((r) => this.#mark(r)); }
  /** Saves a mark. `noteRev` is the version the device started from; if another device changed the note since, both texts are kept. */
  putMark(id: string, m: MarkInput): Mark | null {
    const row = this.#row(m.bookId), lengths = JSON.parse(row.lengths) as number[]; if (m.s >= lengths.length || m.e > Math.max(lengths[m.s], m.area ? m.e : 0)) throw new StoreError(400, "That passage is not in this book.");
    const old = this.#db.prepare("SELECT * FROM marks WHERE id = ?").get(id); const now = Date.now();
    if (old?.deleted) return null; // Deleted on another device.
    if (old && old.book_id !== m.bookId) throw new StoreError(409, "This mark belongs to another book.");
    let note = m.note, rev = (old?.note_rev as number) ?? 0; const before = (old?.note as string) ?? "";
    if (note !== before) { if (old && m.noteRev < rev && before && !note.includes(before)) note = before.includes(note) ? before : `${before}\n\n${note}`; rev++; }
    this.#db.prepare(`INSERT INTO marks (id,book_id,kind,s,o,e,color,quote,note,note_rev,area,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET color=excluded.color,note=excluded.note,note_rev=excluded.note_rev,updated_at=excluded.updated_at`)
      .run(id, m.bookId, m.kind, m.s, m.o, m.e, m.color, m.quote, note, rev, m.area ? JSON.stringify(m.area) : null, now, now);
    this.tell({ type: "marks", bookId: m.bookId }); return this.#mark(this.#db.prepare("SELECT * FROM marks WHERE id = ?").get(id)!);
  }
  removeMark(id: string) { const old = this.#db.prepare("SELECT book_id FROM marks WHERE id = ?").get(id); if (!old) return; this.#db.prepare("UPDATE marks SET deleted = 1, note = '', quote = '', updated_at = ? WHERE id = ?").run(Date.now(), id); this.tell({ type: "marks", bookId: old.book_id as string }); }
  notebook(bookId?: string) {
    const books = new Map(this.list().map((b) => [b.id, b])); const groups = new Map<string, { book: BookSummary; marks: (Mark & { page: number; chapter: string })[] }>();
    for (const m of this.marks(bookId)) { if (m.kind !== "highlight") continue; const book = books.get(m.bookId)!; const row = this.#row(m.bookId); const g = groups.get(m.bookId) ?? { book, marks: [] }; g.marks.push({ ...m, page: this.#pager(row).pageOf(m), chapter: chapterAt(JSON.parse(row.toc), m)?.title ?? "" }); groups.set(m.bookId, g); }
    return [...groups.values()].sort((a, b) => Math.max(...b.marks.map((m) => m.updatedAt)) - Math.max(...a.marks.map((m) => m.updatedAt)));
  }
  markdown(bookId?: string) { return this.notebook(bookId).map(({ book, marks }) => { let chapter = ""; return `# ${book.title}\n${book.author ? `\n${book.author}\n` : ""}${marks.map((m) => { const head = m.chapter !== chapter ? `\n## ${chapter = m.chapter}\n` : ""; return `${head}\n> ${m.area && !m.quote ? "Figure" : m.quote.replace(/\s*\n\s*/g, " ")}\n>\n> p. ${m.page}\n${m.note ? `\n${m.note}\n` : ""}`; }).join("")}`; }).join("\n"); }

  prefs(): Prefs { const r = this.#db.prepare("SELECT value FROM prefs WHERE id = 1").get(); return { ...DEFAULT_PREFS, ...(r ? JSON.parse(r.value as string) : {}) }; }
  setPrefs(change: Partial<Prefs>) { const prefs = { ...this.prefs(), ...change }; this.#db.prepare("INSERT INTO prefs (id, value) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value").run(JSON.stringify(prefs)); this.tell({ type: "prefs", prefs }); return prefs; }
}
