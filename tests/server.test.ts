import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createApp } from "../src/server/app.ts";
import { openPdf } from "../src/server/pdf.ts";
import { Store } from "../src/server/store.ts";
import { TranscriptQueue } from "../src/server/transcript/queue.ts";
import { Transcripts } from "../src/server/transcript/transcripts.ts";
import type { BookDetail, Hit, Mark, Progress } from "../src/shared/types.ts";
import { epub, paperPage, pdf } from "./fixtures.ts";

const dir = mkdtempSync(join(tmpdir(), "reader-test-")); const store = new Store(dir), transcripts = new Transcripts(dir);
after(() => { store.close(); transcripts.close(); rmSync(dir, { recursive: true, force: true }); });
const parent = "http://127.0.0.1:3250"; const app = createApp({ store, transcripts, queue: new TranscriptQueue(store, transcripts), clientDir: dir, relayOrigins: [parent] });
const H = { host: "127.0.0.1:3267", origin: "http://127.0.0.1:3267" };
const send = async (path: string, method = "GET", body?: unknown, headers: Record<string, string> = H) => app.request(path, { method, headers, body: body === undefined ? undefined : body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body) });
const get = async <T>(path: string) => { const r = await send(path); assert.equal(r.status, 200, `${path}: ${await r.clone().text()}`); return await r.json() as T; };
const add = async (bytes: Uint8Array, name: string) => await (await send(`/api/books?name=${name}`, "POST", bytes)).json() as { id: string; duplicate: boolean; error?: string };
const relay = async (operation: string, args: unknown) => { const r = await send("/_relay/call", "POST", { operation, arguments: args }, { host: H.host }); return JSON.parse((await r.text()).trim()) as { type: string; message?: string; result: { data: any; image?: { mimeType: string; base64: string } } }; };
const book = await add(epub(), "pond.epub");
const mark = (over: Partial<Mark>) => ({ bookId: book.id, kind: "highlight", color: "blue", s: 0, o: 8, e: 30, quote: "The pond was still", note: "", noteRev: 0, area: null, ...over });

test("an EPUB becomes chapters, contents and clean text, and is added once", async () => {
  assert.equal((await add(epub(), "again.epub")).duplicate, true);
  const b = await get<BookDetail>(`/api/books/${book.id}`);
  assert.deepEqual([b.title, b.author, b.lengths.length, b.toc.map((t) => t.title)], ["The Pond", "A. Writer", 3, ["Morning", "Noon", "Evening"]]);
  const { html } = await get<{ html: string }>(`/api/books/${book.id}/sections/0`);
  const deep = store.search(book.id, "the deep part of the pond").hits[0];
  assert.ok(html.includes(`data-to="1:${deep.o}"`), "a link knows the place it goes to");
  assert.ok(b.css.includes("text-indent:1em") && !/position|color|url|4px/.test(b.css), b.css);
});

test("scripts, handlers and outside addresses do not get through", async () => {
  const x = await add(epub({ title: "Bad", chapters: [{ title: "X", paragraphs: [`<script>alert(1)</script><img src="http://x.test/t.png" onerror="alert(1)"/><a href="javascript:alert(1)" onclick="x()">go</a><iframe src="http://x.test"></iframe><svg onload="x()"><script>1</script></svg><span style="background:url(http://x.test)">safe &lt;b&gt;</span>`] }] }), "bad.epub");
  const { html } = await get<{ html: string }>(`/api/books/${x.id}/sections/0`);
  assert.ok(!/script|onerror|onclick|onload|x\.test|iframe/.test(html), html); assert.ok(html.includes("safe &lt;b&gt;"));
});

test("a protected or unknown file is refused with a reason", async () => {
  const locked = epub({ extra: { "META-INF/encryption.xml": `<encryption xmlns:e="http://www.w3.org/2001/04/xmlenc#"><e:EncryptedData><e:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc"/></e:EncryptedData></encryption>` } });
  assert.match((await add(locked, "locked.epub")).error!, /copy-protected/);
  assert.match((await add(new Uint8Array([1, 2, 3]), "x.doc")).error!, /not supported/);
});

test("the latest page read wins, whichever device sends last", async () => {
  const put = (o: number, at: number, device: string) => send(`/api/books/${book.id}/progress`, "PUT", { s: 1, o, at, device, deviceName: device }).then((r) => r.json() as Promise<Progress>);
  const now = Date.now(); await put(500, now - 1000, "pixel"); assert.equal((await put(100, now - 5000, "pc")).o, 500); assert.equal((await put(700, now + 9e9, "pc")).o, 700);
  assert.ok((await put(900, Date.now() + 5, "pixel")).o === 900, "a fast clock does not lock the page");
});

test("a note changed on two devices keeps both texts, and a deleted one stays deleted", async () => {
  const put = async (body: unknown) => (await (await send("/api/marks/mark-0001", "PUT", body)).json() as { mark: Mark | null }).mark;
  const first = (await put(mark({ note: "from the phone" })))!; assert.equal(first.noteRev, 1);
  await put(mark({ note: "phone, longer", noteRev: 1 })); const both = (await put(mark({ note: "from the computer", noteRev: 1 })))!;
  assert.equal(both.note, "phone, longer\n\nfrom the computer");
  assert.match(await (await send(`/api/export.md?book=${book.id}`)).text(), /# The Pond[\s\S]*> The pond was still[\s\S]*from the computer/);
  await send("/api/marks/mark-0001", "DELETE"); assert.equal(await put(mark({ note: "late" })), null);
});

test("search crosses line ends and split words in a PDF", async () => {
  const p = await add(pdf([paperPage(1), [{ x: 54, y: 100, text: "the differ-" }, { x: 54, y: 113, text: "ence matters" }]]), "paper.pdf");
  const b = await get<BookDetail>(`/api/books/${p.id}`); assert.deepEqual([b.title, b.pages, b.cover], ["A Study of Pond Depth in Summer", 2, true]);
  const { hits } = await get<{ hits: Hit[] }>(`/api/books/${p.id}/search?q=Difference%20matters`); assert.equal(hits[0]?.page, 2);
});

test("Relay's agent finds, reads and names passages, and gets clear errors", async () => {
  const found = await relay("book.search", { bookId: book.id, query: "heron" }); assert.equal(found.result.data.total, 2);
  const quote = await relay("book.passage", { bookId: book.id, words: "kept its cold all summer" }); const t = quote.result.data.target as string;
  const read = await relay("book.read", { bookId: book.id, from: t, chars: 24 }); assert.equal(read.result.data.passages[0].text, "kept its cold all summer");
  assert.equal((await relay("book.search", { query: "heron" })).result.data.books[0].title, "The Pond");
  assert.match((await relay("book.read", { bookId: "nope" })).message!, /not in the library/); assert.match((await relay("book.delete", {})).message!, /Unknown operation/);
});

test("the agent sees a page as it is printed, turned upright, and a part of it larger", async () => {
  const table = Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 14, y: 700, up: true, text: `Row ${i} of a wide table that is printed sideways` })), bytes = pdf([paperPage(1), table]), p = await add(bytes, "sideways.pdf");
  const size = async (args: object) => { const { image, data } = (await relay("book.picture", { bookId: p.id, ...args })).result, i = await loadImage(Buffer.from(image!.base64, "base64")); return [data.page, i.width, i.height]; };
  assert.deepEqual(await size({ page: 1 }), [1, 1583, 2048]); assert.deepEqual(await size({ page: 2 }), [2, 2048, 1583]); assert.deepEqual(await size({ target: "0@100,200,152,52" }), [1, 800, 400]);
  assert.match((await relay("book.picture", { bookId: book.id })).message!, /Only a PDF/); assert.match((await relay("book.picture", { bookId: p.id, target: "9@1,1,5,5" })).message!, /pages 1 to 2/);
  // Ink on the upright picture, where row 3 is, leads back to row 3 on the page.
  const file = await openPdf(bytes); try {
    const page = await file.page(1), row = page.runs[3].area, picture = await loadImage(Buffer.from((await page.draw({ side: 792, type: "png" })).data)), c = createCanvas(792, 612).getContext("2d"); c.drawImage(picture, 0, 0);
    const box = { x: 92, y: row.x, w: Math.round(row.h), h: Math.round(row.w) }, ink = c.getImageData(box.x, box.y, box.w, box.h).data.filter((v, i) => i % 4 === 0 && v < 128).length; assert.ok(ink > 100, `ink ${ink}`);
    const back = page.fromPicture({ x: box.x / 792, y: box.y / 612, w: box.w / 792, h: box.h / 612 }); for (const k of ["x", "y", "w", "h"] as const) assert.ok(Math.abs(back[k] - row[k]) < 1, `${k}: ${back[k]} for ${row[k]}`);
  } finally { await file.close(); }
});

test("other sites cannot change anything or frame the page", async () => {
  assert.equal((await send(`/api/books/${book.id}`, "DELETE", undefined, { host: H.host, origin: "http://evil.test" })).status, 403);
  assert.equal((await send("/_relay/call", "POST", {}, H)).status, 403); assert.equal((await send("/api/books", "GET", undefined, { host: "evil.test" })).status, 421);
  assert.equal((await send("/_relay/view?token=x&parentOrigin=http://evil.test")).status, 403);
  assert.equal((await send(`/api/books/${book.id}/files/..%2Fcontent.json`)).status, 404);
});

test("the page's files travel compressed; live events and books already packed do not", async () => {
  const code = "export const pond = 1;\n".repeat(200); mkdirSync(join(dir, "assets"), { recursive: true }); writeFileSync(join(dir, "assets/page.js"), code);
  const ask = (path: string) => send(path, "GET", undefined, { ...H, "accept-encoding": "gzip" });
  const packed = await ask("/assets/page.js"); assert.equal(packed.headers.get("content-encoding"), "gzip"); assert.equal(gunzipSync(await packed.arrayBuffer()).toString(), code);
  assert.equal(await (await send("/assets/page.js")).text(), code);
  for (const path of ["/api/events", `/api/books/${book.id}/original`]) { const r = await ask(path); assert.equal(r.status, 200); assert.equal(r.headers.get("content-encoding"), null, path); await r.body!.cancel(); }
});

test("a PDF is sent in the parts that are asked for", async () => {
  const bytes = pdf([paperPage(3)]), { id } = await add(bytes, "parts.pdf"), ask = (range: string) => send(`/api/books/${id}/original`, "GET", undefined, { ...H, range }); assert.equal((await send(`/api/books/${id}/original`)).headers.get("accept-ranges"), "bytes");
  for (const [range, from, to] of [["bytes=5-20", 5, 20], ["bytes=100-", 100, bytes.length - 1], [`bytes=100-${bytes.length + 50}`, 100, bytes.length - 1]] as const) { const r = await ask(range); assert.equal(r.status, 206); assert.equal(r.headers.get("content-range"), `bytes ${from}-${to}/${bytes.length}`); assert.deepEqual(new Uint8Array(await r.arrayBuffer()), bytes.slice(from, to + 1)); }
  assert.equal((await ask(`bytes=${bytes.length}-`)).status, 416);
});
