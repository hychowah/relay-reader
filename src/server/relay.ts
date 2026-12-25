// Relay protocol v2: what Relay's agent can do with the library. It reads books, highlights and notes and never
// changes them. Moving the reader to a passage is Relay's `app_present`, answered in `client/relay.ts`.
import type { Context, Hono } from "hono";
import { parseTarget, targetId } from "../shared/text.ts";
import { openPdf } from "./pdf.ts";
import { StoreError, type Store } from "./store.ts";

export const APP_ID = "reader";
const READ_CHARS = 12_000;
/** What Relay takes as an image: pixels on the longest side, and bytes. */
const PICTURE = { side: 2048, bytes: 2 * 1024 * 1024 };
/** Points of the page left around a pictured part, so its number and caption are seen with it. */
const AROUND = 24;
const instructions = [
  "Reader holds the user's books and PDFs. The current view context says which book is open (bookId), the page, the chapter, and any selected text with its target;",
  "'this page', 'this passage' or 'here' mean that. Use book.read with that bookId to see the text around it before you explain it.",
  "To find something, search the open book first (book.search with its bookId), then the whole library (without bookId), and only then the web; say which one an answer came from.",
  "Search matches words, not meaning: try a few likely wordings, names or the book's own terms.",
  "Every passage has a target such as '12:3400-3520'. To take the user there call app_present with viewId 'reader', state {bookId} and targetIds [target]; the reader turns to the page and lights the passage up.",
  "A boxed figure or a table has a target such as '12@86,51,213,43' and may hold no words: see it with book.picture, and present that target to light it.",
  "Choose a target that covers just the sentence that matters: every search hit has one, and book.passage gives one for words you quote.",
  "Add an explanation (plain text, at most 600 characters) to show a short note beside the passage; the user can save it as their own note.",
  "To walk through an argument, present its passages one after another, each with an explanation. The user's own page is kept, and a button takes them back to it.",
  "When the user turns a page or taps, they have taken over: stop presenting. Do not tell what happens after the user's page in a novel unless they ask.",
  "Present viewId 'library' or 'notebook' for those screens. You cannot change highlights or notes.",
].join(" ");

const str = (description: string) => ({ type: "string", description }), int = (description: string) => ({ type: "integer", minimum: 0, description });
const op = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({ name, description, inputSchema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false } });
const bookId = str("The book, from the current view context or library.list.");
export const operations = [
  op("library.list", "List books with author, format, pages, reading state and the user's page. The most recently read come first.", { query: str("Only books whose title or author holds these words.") }),
  op("book.contents", "The contents of a book, with the page and the place each chapter starts.", { bookId }, ["bookId"]),
  op("book.read", `Read a book's text, at most ${READ_CHARS} characters. Start from a page, or from a place such as '12:3400' (section:offset). Continue with next.`, { bookId, page: int("Page to start from."), from: str("Place to start from, instead of a page."), chars: int("How many characters; 4000 when left out.") }, ["bookId"]),
  op("book.search", "Find words in one book, or in the whole library when bookId is left out. Each hit has a target to present.", { query: str("Words as they stand in the text."), bookId }, ["query"]),
  op("book.passage", "Get the target of a passage from its exact words, so it can be presented.", { bookId, words: str("The passage's own words, up to a few sentences."), near: str("A place such as '12:3400' close to it, when the words occur more than once.") }, ["bookId", "words"]),
  op("book.picture", "See a PDF page as it is printed, or the part of it that a target names, with a little of the page around it. Use it for a figure, and to check an equation or a table before you use its values.", { bookId, page: int("The page; the user's own page when page and target are left out."), target: str("A target such as '12@86,51,213,43' or '12:3400-3520', instead of a page.") }, ["bookId"]),
  op("notes.list", "The user's highlights and notes in one book, or in all books when bookId is left out.", { bookId }),
];

function check(operation: string, input: unknown): Record<string, string | number> {
  const found = operations.find((o) => o.name === operation); if (!found) throw new StoreError(400, `Unknown operation. Use one of ${operations.map((o) => o.name).join(", ")}.`);
  const a = (input ?? {}) as Record<string, unknown>; if (typeof a !== "object" || Array.isArray(a)) throw new StoreError(400, "Arguments must be an object.");
  const props = found.inputSchema.properties as Record<string, { type: string }>;
  for (const [k, v] of Object.entries(a)) { if (!props[k]) throw new StoreError(400, `Unknown argument '${k}'.`); if (props[k].type === "string" ? typeof v !== "string" : !Number.isInteger(v) || (v as number) < 0) throw new StoreError(400, `'${k}' must be ${props[k].type === "string" ? "text" : "a whole number"}.`); }
  for (const k of (found.inputSchema as { required?: string[] }).required ?? []) if (a[k] === undefined || a[k] === "") throw new StoreError(400, `'${k}' is required.`);
  return a as Record<string, string | number>;
}
const place = (s: string) => { const m = /^(\d{1,6}):(\d{1,9})(-\d+)?$/.exec(s); if (!m) throw new StoreError(400, "A place looks like '12:3400'."); return { s: +m[1], o: +m[2] }; };
const where = (p: { s: number; o: number }) => `${p.s}:${p.o}`;

interface Result { data: unknown; image?: { mimeType: "image/png"; base64: string } }
async function picture(store: Store, id: string, a: Record<string, string | number>): Promise<Result> {
  const book = store.book(id), { path, format } = store.original(id); if (format !== "pdf") throw new StoreError(400, "Only a PDF has pictures of its pages. Use book.read for this book.");
  const target = a.target ? parseTarget(a.target as string) : null; if (a.target && !target) throw new StoreError(400, `'${a.target}' is not a target. Use one that an operation returned.`);
  const { s } = store.pageStart(id, target ? target.s + 1 : (a.page as number) || book.page), box = target?.area, pdf = await openPdf(path);
  try {
    const page = await pdf.page(s), area = box ? { x: box.x - AROUND, y: box.y - AROUND, w: box.w + 2 * AROUND, h: box.h + 2 * AROUND } : undefined; let { side } = PICTURE, png = await page.draw({ area, side, type: "png" });
    while (png.length > PICTURE.bytes) png = await page.draw({ area, side: side = Math.floor(side * 0.8), type: "png" }); // A photograph packs badly.
    return { data: { title: book.title, page: s + 1, shows: box ? "the part of the page the target names" : "the whole page" }, image: { mimeType: "image/png", base64: Buffer.from(png).toString("base64") } };
  } finally { await pdf.close(); }
}

async function call(store: Store, operation: string, input: unknown): Promise<Result> {
  const a = check(operation, input), id = a.bookId as string;
  return operation === "book.picture" ? picture(store, id, a) : { data: read(store, operation, id, a) };
}
function read(store: Store, operation: string, id: string, a: Record<string, string | number>): unknown {
  switch (operation) {
    case "library.list": { const q = String(a.query ?? "").toLowerCase(); return { books: store.list().filter((b) => !q || `${b.title} ${b.author}`.toLowerCase().includes(q)).sort((x, y) => (y.readAt ?? 0) - (x.readAt ?? 0)).slice(0, 200).map((b) => ({ bookId: b.id, title: b.title, author: b.author, format: b.format, pages: b.pages, state: b.state, page: b.page, highlights: b.marks, collections: b.collections })) }; }
    case "book.contents": return { title: store.book(id).title, pages: store.book(id).pages, contents: store.toc(id).slice(0, 600).map((t) => ({ title: t.title, depth: t.depth, page: t.page, place: where(t) })) };
    case "book.read": {
      const from = a.from ? place(a.from as string) : a.page ? store.pageStart(id, a.page as number) : store.book(id).progress ?? { s: 0, o: 0 };
      const r = store.text(id, from, Math.min(READ_CHARS, (a.chars as number) || 4000));
      return { title: store.book(id).title, passages: r.parts.map((p) => ({ target: targetId(p), page: p.page, chapter: p.chapter, text: p.text })), next: r.next ? where(r.next) : null };
    }
    case "book.search": {
      const show = (r: ReturnType<Store["search"]>) => ({ total: r.total, hits: r.hits.map((h) => ({ target: targetId(h), page: h.page, chapter: h.chapter, text: `${h.before}${h.match}${h.after}` })) });
      if (id) return { bookId: id, title: store.book(id).title, ...show(store.search(id, a.query as string, 40)) };
      return { books: store.searchAll(a.query as string, 5).slice(0, 20).map((r) => ({ bookId: r.book.id, title: r.book.title, ...show(r) })) };
    }
    case "book.passage": {
      const { hits, total } = store.search(id, a.words as string, 200); if (!total) throw new StoreError(404, "Those words are not in this book as written. Copy them from book.read or book.search.");
      const near = a.near ? place(a.near as string) : null; const hit = near ? hits.toSorted((x, y) => Math.abs(x.s - near.s) - Math.abs(y.s - near.s) || Math.abs(x.o - near.o) - Math.abs(y.o - near.o))[0] : hits[0];
      return { target: targetId(hit), page: hit.page, chapter: hit.chapter, text: hit.match, matches: total, presentation: { viewId: "reader", state: { bookId: id }, targetIds: [targetId(hit)] } };
    }
    default: return { books: store.notebook(id || undefined).map((g) => ({ bookId: g.book.id, title: g.book.title, highlights: g.marks.slice(0, 500).map((m) => ({ target: targetId(m), page: m.page, chapter: m.chapter, color: m.color, text: m.area && !m.quote ? "(a figure)" : m.quote, note: m.note })) })) };
  }
}

export function relayRoutes(app: Hono, store: Store, view: (c: Context) => Response | Promise<Response>) {
  app.get("/_relay/manifest", (c) => c.json({ version: 2, id: APP_ID, name: "Reader", description: "The user's books and PDFs: read, search, explain and open passages, highlights and notes.", instructions, view: { path: "/_relay/view" }, icon: { path: "/icon.png" } }));
  app.get("/_relay/operations", (c) => c.json({ operations }));
  app.get("/_relay/view", view);
  app.post("/_relay/call", async (c) => {
    const body = await c.req.json() as { operation?: unknown; arguments?: unknown }; let line: unknown;
    try { line = { type: "result", result: await call(store, String(body.operation), body.arguments) }; }
    catch (error) { if (!(error instanceof StoreError)) console.error(error); line = { type: "error", message: error instanceof StoreError ? error.message : "The reader failed to do this." }; }
    return c.body(JSON.stringify(line) + "\n", 200, { "Content-Type": "application/x-ndjson" });
  });
}
