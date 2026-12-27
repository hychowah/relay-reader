// HTTP routes: the page, the library API and the Relay protocol. A request must name this host by address, localhost
// or a configured name (no DNS rebinding), and changes must come from the reader's own page.
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { streamSSE } from "hono/streaming";
import { parseTarget } from "../shared/text.ts";
import { COLORS, type Area, type Doubt, type MarkInput, type Prefs, type Progress } from "../shared/types.ts";
import { ImportError } from "./import/index.ts";
import { openPdf } from "./pdf.ts";
import { relayRoutes } from "./relay.ts";
import { StoreError, type Store } from "./store.ts";
import type { TranscriptQueue } from "./transcript/queue.ts";
import type { Transcripts } from "./transcript/transcripts.ts";

export interface AppOptions { store: Store; transcripts: Transcripts; queue: TranscriptQueue; clientDir: string; relayOrigins: string[]; hosts?: string[]; maxBytes?: number }
const TYPES: Record<string, string> = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm", ".pdf": "application/pdf", ".epub": "application/epub+zip", ".txt": "text/plain; charset=utf-8" };
const ipHost = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\]|localhost)$/i;

const body = async (c: Context) => { const b: unknown = await c.req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b as Record<string, unknown> : bad("Expected a JSON object."); };
function bad(message: string): never { throw new StoreError(400, message); };
const num = (v: unknown, name: string) => Number.isSafeInteger(v) && (v as number) >= 0 ? v as number : bad(`'${name}' must be a whole number.`);
const text = (v: unknown, name: string, max: number) => typeof v === "string" && v.length <= max ? v : bad(`'${name}' must be text of at most ${max} characters.`);
function area(v: unknown): Area | null { if (v == null) return null; const a = v as Area; return [a.x, a.y, a.w, a.h].every((n) => Number.isFinite(n)) ? { x: a.x, y: a.y, w: a.w, h: a.h } : bad("'area' is not a box."); }
function markInput(b: Record<string, unknown>): MarkInput {
  const o = num(b.o, "o"), e = num(b.e, "e"); if (e < o) bad("The passage ends before it starts.");
  return { bookId: text(b.bookId, "bookId", 40), kind: b.kind === "bookmark" ? "bookmark" : "highlight", color: COLORS.find((c) => c === b.color) ?? "yellow", s: num(b.s, "s"), o, e, quote: text(b.quote, "quote", 20_000), note: text(b.note, "note", 50_000), noteRev: num(b.noteRev, "noteRev"), area: area(b.area) };
}
function prefs(b: Record<string, unknown>): Partial<Prefs> {
  const one = <T extends string>(k: string, ...of: T[]) => { const v = of.find((x) => x === b[k]); return v ? { [k]: v } : {}; };
  return { ...one("theme", "paper", "sepia", "dusk", "black"), ...one("font", "charter", "palatino", "sans"), ...one("chineseFont", "song", "hei", "kai") };
}

export function createApp({ store, transcripts, queue, clientDir, relayOrigins, hosts = [], maxBytes = 500 * 1024 * 1024 }: AppOptions) {
  const app = new Hono(); const known = new Set(hosts.map((h) => h.toLowerCase()));
  const sameOrigin = (c: Context, origin: string) => { try { return new URL(origin).host === c.req.header("host"); } catch { return false; } };
  app.use("*", compress()); // A phone away from home reads over a slow link.
  app.use("*", async (c, next) => {
    const host = (c.req.header("host") ?? "").toLowerCase().replace(/:\d+$/, "");
    if (!ipHost.test(host) && !known.has(host)) return c.json({ error: "Unknown host name. Add it to READER_HOSTS." }, 421);
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      // Relay's service calls without an Origin; a web page always sends one.
      if (c.req.path.startsWith("/_relay/") ? origin !== undefined : !origin || !sameOrigin(c, origin)) return c.json({ error: "Changes must come from the reader's own page." }, 403);
    }
    await next(); c.header("X-Content-Type-Options", "nosniff"); c.header("Referrer-Policy", "no-referrer");
  });
  app.onError((error, c) => {
    if (error instanceof StoreError) return c.json({ error: error.message }, error.status);
    if (error instanceof ImportError) return c.json({ error: error.message }, 422);
    if (error instanceof SyntaxError) return c.json({ error: "The request is not valid JSON." }, 400);
    console.error(error); return c.json({ error: "The reader could not do this." }, 500);
  });
  const file = async (c: Context, path: string, headers: Record<string, string> = {}) => {
    const info = await stat(path).catch(() => null); if (!info?.isFile()) return c.json({ error: "Not found." }, 404);
    const part = headers["Accept-Ranges"] ? /^bytes=(\d+)-(\d*)$/.exec(c.req.header("range") ?? "") : null;
    if (part) {
      const start = Number(part[1]), end = Math.min(part[2] ? Number(part[2]) : Infinity, info.size - 1); if (start > end) return c.body(null, 416, { "Content-Range": `bytes */${info.size}` });
      return c.body(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, 206, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${info.size}`, ...headers });
    }
    return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream, 200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Content-Length": String(info.size), ...headers });
  };
  const page = async (c: Context, parent?: string) => {
    c.header("Content-Security-Policy", ["default-src 'self'", `script-src 'self' 'wasm-unsafe-eval'${parent ? ` ${parent}` : ""}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", `frame-ancestors ${parent ?? "'self'"}`].join("; "));
    c.header("Cache-Control", "no-cache"); return c.html(await readFile(join(clientDir, "index.html"), "utf8"));
  };
  app.get("/", (c) => page(c));
  relayRoutes(app, store, transcripts, (c) => { const parent = c.req.query("parentOrigin"); return parent && relayOrigins.includes(parent) && c.req.query("token") ? page(c, parent) : c.json({ error: "This Relay address is not configured. Add it to RELAY_ALLOWED_ORIGINS." }, 403); });

  app.get("/api/books", (c) => c.json({ books: store.list().map((b) => ({ ...b, transcript: queue.state(b.id) ?? undefined })) }));
  app.post("/api/books", bodyLimit({ maxSize: maxBytes, onError: (c) => c.json({ error: `This file is larger than ${Math.round(maxBytes / 1048576)} MB.` }, 413) }), async (c) => { const name = (c.req.query("name") ?? "book").split(/[\\/]/).at(-1)!.slice(0, 200); return c.json(await store.add(new Uint8Array(await c.req.arrayBuffer()), name)); });
  app.get("/api/books/:id", (c) => { const book = store.book(c.req.param("id")); return c.json({ ...book, ...transcripts.view(book.id) }); });
  app.patch("/api/books/:id", async (c) => { const b = await body(c); return c.json(store.update(c.req.param("id"), { ...(b.title !== undefined ? { title: text(b.title, "title", 300) } : {}), ...(b.author !== undefined ? { author: text(b.author, "author", 300) } : {}), ...(typeof b.finished === "boolean" ? { finished: b.finished } : {}), ...(Array.isArray(b.collections) ? { collections: b.collections.slice(0, 50).map((x: unknown) => text(x, "collections", 80)) } : {}) })); });
  app.delete("/api/books/:id", async (c) => { const { id } = store.book(c.req.param("id")); await store.remove(id); await queue.remove(id); return c.json({ ok: true }); });
  app.post("/api/books/:id/transcript", (c) => { queue.request(c.req.param("id")); return c.json({ ok: true }); });
  app.get("/api/books/:id/doubts", (c) => { const { id } = store.book(c.req.param("id")); return c.json({ doubts: transcripts.doubts(id).map((i): Doubt => ({ target: i.target, page: i.page, name: i.label ?? i.headings.at(-1) ?? `Page ${i.page}`, doubt: i.doubt! })) }); });
  // A book's content never changes under its id, so the page may keep it.
  const keep = { "Cache-Control": "private, max-age=31536000, immutable" };
  app.get("/api/books/:id/sections/:s", (c) => c.json({ html: store.section(c.req.param("id"), Number(c.req.param("s"))) }, 200, keep));
  app.get("/api/books/:id/chapters/:n", (c) => { const { id } = store.book(c.req.param("id")), found = transcripts.chapter(id, Number(c.req.param("n")), Number(c.req.query("v"))); return found ? c.json(found, 200, keep) : c.json({ error: "This book was prepared again. Open it again." }, 404); });
  // Part of a PDF's page, drawn when it is asked for.
  app.get("/api/books/:id/parts/:target", async (c) => {
    const { path, format } = store.original(c.req.param("id")), target = parseTarget(c.req.param("target")); if (format !== "pdf" || !target?.area || target.s >= store.lengths(c.req.param("id")).length) bad("This is no part of a PDF.");
    const pdf = await openPdf(path); try { const { data } = await (await pdf.page(target.s)).draw({ area: target.area, side: c.req.query("large") !== undefined ? 2000 : 1000, type: "webp" }); return c.body(data as Uint8Array<ArrayBuffer>, 200, { "Content-Type": "image/webp", ...keep }); } finally { await pdf.close(); }
  });
  const picture = { ...keep, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" };
  app.get("/api/books/:id/files/:name", (c) => file(c, store.picture(c.req.param("id"), c.req.param("name")), picture));
  app.get("/api/books/:id/cover", (c) => file(c, store.cover(c.req.param("id")), picture));
  app.get("/api/books/:id/original", (c) => { const o = store.original(c.req.param("id")); return file(c, o.path, c.req.query("download") !== undefined ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(o.name)}` } : o.format === "pdf" ? { ...keep, "Accept-Ranges": "bytes" } : keep); });
  app.put("/api/books/:id/progress", async (c) => { const b = await body(c); return c.json(store.setProgress(c.req.param("id"), { s: num(b.s, "s"), o: num(b.o, "o"), at: num(b.at, "at"), device: text(b.device, "device", 60), deviceName: text(b.deviceName, "deviceName", 60) } satisfies Progress)); });
  app.get("/api/books/:id/marks", (c) => c.json({ marks: store.marks(c.req.param("id")) }));
  app.get("/api/books/:id/passage", (c) => { const [s, o, e] = ["s", "o", "e"].map((k) => num(Number(c.req.query(k)), k)); return c.json({ text: store.quote(c.req.param("id"), s, o, e) }); });
  app.get("/api/books/:id/search", (c) => c.json(store.search(c.req.param("id"), (c.req.query("q") ?? "").slice(0, 200))));
  app.get("/api/search", (c) => c.json({ results: store.searchAll((c.req.query("q") ?? "").slice(0, 200)).slice(0, 30) }));
  app.put("/api/marks/:id", async (c) => { const id = c.req.param("id"); if (!/^[\w-]{8,64}$/.test(id)) bad("Bad mark id."); return c.json({ mark: store.putMark(id, markInput(await body(c))) }); });
  app.delete("/api/marks/:id", (c) => { store.removeMark(c.req.param("id")); return c.json({ ok: true }); });
  app.get("/api/notebook", (c) => c.json({ books: store.notebook() }));
  app.get("/api/export.md", (c) => c.body(store.markdown(c.req.query("book") || undefined), 200, { "Content-Type": "text/markdown; charset=utf-8", ...(c.req.query("download") !== undefined ? { "Content-Disposition": 'attachment; filename="notes.md"' } : {}) }));
  app.get("/api/prefs", (c) => c.json(store.prefs()));
  app.put("/api/prefs", async (c) => c.json(store.setPrefs(prefs(await body(c)))));
  app.get("/api/events", (c) => streamSSE(c, async (stream) => {
    const stop = store.subscribe((e) => { void stream.writeSSE({ data: JSON.stringify(e) }); }); const ping = setInterval(() => void stream.writeSSE({ event: "ping", data: "" }), 25_000).unref();
    await stream.writeSSE({ event: "ping", data: "" }); await new Promise<void>((done) => stream.onAbort(() => { stop(); clearInterval(ping); done(); }));
  }));
  app.get("/*", async (c) => { const path = c.req.path.slice(1); if (!/^[\w-][\w./-]*$/.test(path) || path.split("/").includes("..") || path.startsWith("api/")) return c.json({ error: "Not found." }, 404); return file(c, join(clientDir, path), { "Cache-Control": path.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache" }); });
  return app;
}
