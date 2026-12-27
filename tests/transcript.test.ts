// From what a tool read on the page pictures to what Relay's agent finds.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createApp } from "../src/server/app.ts";
import { openPdf } from "../src/server/pdf.ts";
import { Store } from "../src/server/store.ts";
import { build } from "../src/server/transcript/build.ts";
import { blocksOf } from "../src/server/transcript/marker.ts";
import { TranscriptQueue } from "../src/server/transcript/queue.ts";
import { Transcripts } from "../src/server/transcript/transcripts.ts";
import { epub, marked, pdf } from "./fixtures.ts";

type Lines = Parameters<typeof pdf>[0]; type Blocks = Parameters<typeof marked>[0];
const transcript = async (lines: Lines, blocks: Blocks) => { const file = await openPdf(pdf(lines)); try { const pages = []; for (let s = 0; s < file.pages; s++) pages.push(await file.page(s)); return build(blocksOf(marked(blocks), 0), pages, []); } finally { await file.close(); } };
const table = (rows: string[][]) => `<table>${rows.map((r, i) => `<tr>${r.map((c) => i ? `<td>${c}</td>` : `<th>${c}</th>`).join("")}</tr>`).join("")}</table>`;

const dir = mkdtempSync(join(tmpdir(), "reader-transcript-")), store = new Store(dir), transcripts = new Transcripts(dir); after(() => { store.close(); transcripts.close(); rmSync(dir, { recursive: true, force: true }); });
const app = createApp({ store, transcripts, queue: new TranscriptQueue(store, transcripts), clientDir: dir, relayOrigins: [] });
const relay = async (operation: string, args: unknown) => JSON.parse(await (await app.request("/_relay/call", { method: "POST", headers: { host: "127.0.0.1" }, body: JSON.stringify({ operation, arguments: args }) })).text()) as { message?: string; result: { data: any } };

test("a number that was misread, or not read, is doubtful; stored cells that run together are not", async () => {
  const line = (y: number, text: string) => ({ x: 60, y, text }), t = (y: number, html: string): Blocks[number] => [0, "Table", [50, y - 20, 300, y + 10], html];
  const { items } = await transcript([[line(100, "100 4 6.9"), line(200, "80120 2. 5"), line(300, "Wear limit"), line(400, "t = 0.262 d"), line(500, "ratio 2.5"), line(600, "Limit 6.9 mm"), line(700, "0.03 0.002"), line(740, "t = 0 6 n / 20 000"), line(780, "4 6")]], [t(100, table([["d", "m", "bb"], ["100", "4", "7.9"]])), t(200, table([["a", "b", "c"], ["80", "120", "2.5"]])), t(300, table([["m", "limit"], ["2", "0.2"], ["8", "0.4"]])), t(400, "<p>t = d</p>"), t(500, "<p>ratio 2-5</p>"), [0, "Text", [50, 580, 300, 610], '<p>Limit 9 mm <img src="x"/></p>'], t(700, table([["Limit", '<img src="x"/>'], ["0.03", ""]])), [0, "Text", [50, 725, 300, 745], "<p>t = 0.6 n / 20,000</p>"], t(780, table([["4.6"]]))]);
  assert.deepEqual(items.map((i) => i.doubt), ["7.9 is not in the PDF's own text here. 6.9 is in the PDF's own text here but was not read.", null, "The PDF holds this mostly as a picture, so its numbers could not be checked.",
    "0.262 is in the PDF's own text here but was not read.", "2, 5 are not in the PDF's own text here. 2.5 is in the PDF's own text here but was not read.", "9 is not in the PDF's own text here.", "0.002 is in the PDF's own text here but was not read.", null, "4.6 is not in the PDF's own text here. 4, 6 are in the PDF's own text here but were not read."]);
});

test("a space or a line end in the stored text hides no misread number", async () => {
  const doubts = async (...cases: [stored: string[], read: string][]) => (await transcript(cases.map(([stored]) => stored.map((text, i) => ({ x: 60, y: 100 + i * 14, text }))), cases.map(([, read], s) => [s, "Text", [50, 80, 400, 140], `<p>${read}</p>`]))).items.map((i) => i.doubt !== null);
  assert.deepEqual(await doubts([["20 000 psi"], "20.000 psi"], [["1 200 rpm"], "1.200 rpm"], [["10 6 cycles"], "10.6 cycles"], [["4 6 mm"], "4.6 mm"], [["ratio 2.", "5 of it"], "ratio 2-5 of it"]), [true, true, true, true, true]);
  assert.deepEqual(await doubts([["ratio 2.", "5 mm"], "ratio 2.5 mm"], [["in 1909.", "14 teeth"], "in 1909. 14 teeth"]), [false, false]);
  const { items: [cell] } = await transcript([[{ x: 60, y: 100, text: "4 6 a b" }]], [[0, "Table", [50, 80, 400, 140], "<table><tr><td><math display=\"block\">a</math> 0.4 <math display=\"block\">b</math></td></tr></table>"]]); assert.notEqual(cell.doubt, null, "words between two formulas are no formula");
  const { items: [row] } = await transcript([[{ x: 60, y: 100, text: "1." }, { x: 160, y: 100, text: "25 mm" }]], [[0, "Table", [50, 80, 400, 140], table([["1.25 mm"]])]]); assert.notEqual(row.doubt, null, "two cells are not one number");
});

test("a rare Chinese character that was read as a common one is put right, and nothing else is changed", async () => {
  const file = await openPdf(pdf([[]])), page = await file.page(0); await file.close(); const runs = ["剃齿刀磨损严重", "珩齿", "切削用量减小", "大齿轮硬度高小齿轮硬度低"].map((str, i) => ({ o: i * 10, e: i * 10 + str.length, str, area: { x: 60, y: 60 + i * 18, w: 90, h: 12 }, turn: 0 }));
  const { items } = build(blocksOf(marked([[0, "Table", [50, 50, 300, 130], table([["原因", "加工"], ["削齿刀磨损严重", "琢齿"], ["切削用量减小", "上偏差"], ["小齿轮硬度高小齿轮硬度低", ""]])]]), 0), [{ ...page, runs }], []);
  assert.equal(items[0].text, "<table><tr><th>原因<th>加工<tr><td>剃齿刀磨损严重<td>珩齿<tr><td>切削用量减小<td>上偏差<tr><td>大齿轮硬度高小齿轮硬度低<td></table>", "削 stays where the PDF has it too, and of two 小 only the wrong one changes");
});

test("each title joins its own table or figure, and a table that goes on keeps its title", async () => {
  const { items } = await transcript([[], [{ x: 420, y: 48, text: "(continued)" }]], [
    [0, "TableGroup", [50, 50, 500, 200], `<p>TABLE 5.2 (CONTINUED)<br/>Terms</p>${table([["Term"], ["Lead"]])}<p>Table 5.3 Teeth</p>`], [0, "Table", [50, 210, 500, 300], table([["Teeth"], ["17"]])],
    [0, "Diagram", [50, 310, 200, 400], `<p><img src="x" alt="A gear with 40 teeth > 30, drawn by a model"/></p>`], [0, "Caption", [50, 405, 200, 420], "<p>Figure 5.1 Undercut</p>"], [0, "Text", [50, 430, 500, 460], "<p>Figure 5.1 shows the undercut of a small pinion.</p>"], [0, "Text", [50, 430, 500, 460], "<p>Figure 5.1 shows the undercut, read twice.</p>"],
    [0, "Caption", [50, 470, 500, 480], "<p>Table 5.4 Keyways</p>"], [0, "Diagram", [50, 481, 500, 490], '<p><img src="y"/></p>'], [0, "TableGroup", [50, 491, 500, 498], table([["Slot"], ["9"]])], [0, "TableGroup", [50, 500, 500, 700], `<p>表 1-5 磨损量</p><p>单位: mm</p>${table([["模数"], ["2"]])}`], [1, "Text", [400, 40, 500, 50], ""], [1, "SectionHeader", [50, 50, 300, 58], "<h2>2. 大模数</h2>"], [1, "Table", [50, 60, 500, 300], table([["模数"], ["8"]])],
    [1, "Text", [50, 310, 500, 340], "<p>Other limits follow in the two tables below.</p>"], [1, "Table", [50, 350, 500, 400], table([["d"], ["3"]])], [1, "Table", [50, 410, 500, 460], table([["d"], ["4"]])],
  ]);
  assert.deepEqual(items.map((i) => [i.kind, i.label]), [["table", "Table 5.2"], ["table", "Table 5.3"], ["figure", "Figure 5.1"], ["text", null], ["figure", null], ["table", "Table 5.4"], ["table", "表 1-5"], ["heading", null], ["table", "表 1-5"], ["text", null], ["table", null], ["table", null]]);
  assert.match(items[6].text, /^表 1-5 磨损量\n单位: mm\n<table>/); assert.match(items[8].text, /^表 1-5 磨损量 \(continued\)\n<table>/); assert.equal(items[2].text, "Figure 5.1 Undercut"); assert.deepEqual([items[1].target, items[2].target], ["0@50,210,451,90", "0@50,310,150,110"], "a title that was cut from the table before does not add that table to its own");
  assert.doesNotMatch(JSON.stringify(items), /drawn by a model/, "words a tool made up about a picture are not the book's");
});

test("a long table is cut between whole rows, and each part has the title, the head and the notes", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => i % 2 ? `<tr><td>half ${i}</td></tr>` : `<tr><td rowspan="2">size ${i}</td><td>whole ${i}</td></tr>`).join("");
  const book = await transcript([[]], [[0, "TableGroup", [50, 50, 500, 700], `<p>Table 3.1 Sizes</p><table><tr><th>Size</th><th>Part</th></tr>${rows}</table><p>Note: all in mm.</p>`]]);
  const { items, passages } = book; assert.ok(items.length > 2 && passages.length === items.length); for (const { text, label } of items) { assert.equal(label, "Table 3.1"); assert.match(text, /^Table 3\.1 Sizes\n<table><tr><th>Size<th>Part<tr><td rowspan=2>[\s\S]*<td>half \d+<\/table>\nNote: all in mm\.$/); }
  assert.equal(items.flatMap((i) => i.text.match(/whole \d+/g)!).length, 150, "no row is lost or said twice");
  const { id } = await store.add(pdf([[{ x: 60, y: 100, text: "Table 3.1 Sizes" }]]), "sizes.pdf"); transcripts.save(id, { ...book, items: [...items, { ...items[0], kind: "text", label: null, target: "0:0-15", text: "After the table" }], passages });
  const read: string[] = []; for (let from: string | null = "0:0"; from && read.length < 100;) { const page: { passages: { text: string }[]; next: string | null } = (await relay("book.read", { bookId: id, from, chars: 2000 })).result.data; read.push(...page.passages.map((p) => p.text)); from = page.next; } assert.deepEqual(read, [...items.map((i) => i.text), "After the table"], "reading on passes through the parts and the end of the table"); transcripts.remove(id); await store.remove(id);
});

test("a table's title weighs more than the same words in the text, also when its number stands on a line of its own", async () => {
  const other = "Oil, heat and noise are not asked for. ", part = (n: number, words: string): Blocks => [[0, "SectionHeader", [50, n * 60, 500, n * 60 + 10], `<h2>Part ${n}</h2>`], [0, "Text", [50, n * 60 + 15, 500, n * 60 + 50], `<p>${words}</p>`]];
  const book = await transcript([[], []], [...part(1, "The lead angle of a worm sets its friction. ".repeat(4) + other.repeat(40)), ...[2, 3, 4, 5, 6].flatMap((n) => part(n, other.repeat(40))),
    [1, "Caption", [50, 50, 100, 60], "<p>TABLE 3.28</p>"], [1, "SectionHeader", [50, 65, 500, 80], "<h4>Limits on Worm Lead Angle</h4>"], [1, "Table", [50, 90, 500, 700], table([["Threads", "Degrees"], ["4", "12 to 24"], ...Array.from({ length: 32 }, (_, n) => [`row ${n}`, other])])]]);
  const { label, text, headings } = book.items.at(-1)!; assert.equal(label, "Table 3.28"); assert.match(text, /^TABLE 3\.28\nLimits on Worm Lead Angle\n<table>/); assert.deepEqual(headings, ["Part 6"], "a title is no section");
  const below = await transcript([[]], [[0, "Table", [50, 50, 500, 100], table([["a"], ["1"]])], [0, "Caption", [50, 105, 200, 115], "<p>Table 5.4</p>"], [0, "SectionHeader", [50, 130, 500, 140], "<h2>Next section</h2>"], [0, "Table", [50, 150, 500, 200], table([["b"], ["2"]])]]); assert.deepEqual(below.items.map((i) => [i.kind, i.label]), [["table", "Table 5.4"], ["heading", null], ["table", null]], "a number below its table does not take the next heading");
  const above = await transcript([[]], [[0, "Table", [50, 50, 500, 100], table([["a"], ["1"]])], [0, "Caption", [50, 125, 200, 135], "<p>Table 5.4</p>"], [0, "SectionHeader", [50, 140, 500, 150], "<h4>Sizes</h4>"], [0, "Table", [50, 155, 500, 200], table([["b"], ["2"]])]]); assert.deepEqual(above.items.map((i) => i.label), [null, "Table 5.4"], "one that stands closer to the title below it does");
  transcripts.save("worms", book); const [best] = transcripts.search("worm lead angle", ["worms"], 1); transcripts.remove("worms"); assert.equal(best.items.at(-1)!.label, "Table 3.28");
});

test("a passage keeps an equation with the words before and after it", async () => {
  const words = (n: number, w: string) => `<p>${Array(n).fill(w).join(" ")}</p>`, box = (n: number): [number, number, number, number] => [50, n * 100, 500, n * 100 + 90];
  const { items, passages } = await transcript([[]], [[0, "Text", box(1), words(200, "before")], [0, "Text", box(2), words(40, "The shaving time is")], [0, "Equation", box(3), '<math display="block">t = 0.262 d \\quad (10.19)</math>'], [0, "Text", box(4), words(20, "where d is the diameter")], [0, "Text", box(5), words(300, "after")]]);
  assert.equal(items[2].label, "(10.19)"); assert.ok(passages.some(({ from, to }) => from <= 1 && to >= 3), JSON.stringify(passages));
});

test("the agent asks the books, reads on, and gets a place to show for every item", async () => {
  const novel = await store.add(epub(), "pond.epub"); assert.match((await relay("library.ask", { query: "undercut" })).message!, /No book is prepared/);
  const bytes = pdf([[{ x: 60, y: 100, text: "Undercutting weakens the tooth, see Table 5.3." }, { x: 300, y: 760, text: "- 27 -" }], [{ x: 60, y: 100, text: "Hob wear" }], [{ x: 60, y: 60, text: "Table 5.3 Teeth 17 20" }]]), { id } = await store.add(bytes, "gears.pdf"), file = await openPdf(bytes), pages = [await file.page(0), await file.page(1), await file.page(2)]; await file.close();
  transcripts.save(id, build(blocksOf(marked([[0, "Text", [50, 85, 400, 105], "<p>Undercutting weakens the tooth, see Table 5.3.</p>"], [0, "PageFooter", [50, 750, 400, 770], ""], [1, "SectionHeader", [50, 40, 400, 60], "<h2>滚刀磨损</h2>"], [1, "Text", [50, 85, 400, 105], "<p>精滚刀的极限磨损量为 0.2 mm。</p>"], [2, "TableGroup", [50, 40, 400, 200], `<p>Table 5.3 Teeth</p>${table([["Teeth", "Angle"], ["17", "20"]])}`]]), 0), pages, [{ title: "Design", depth: 0, s: 0, o: 0 }, { title: "Undercut", depth: 1, s: 0, o: 0 }]));
  const { passages: [first] } = (await relay("library.ask", { query: "how do I avoid an undercut tooth?" })).result.data; assert.deepEqual([first.bookId, first.chapter, first.items[0].page, first.items[0].printedPage, first.items[0].target], [id, "Design > Undercut", 1, "27", "0:0-46"]); assert.deepEqual(first.items[0].refersTo, [{ label: "Table 5.3", target: "2@50,40,350,160", page: 3 }]);
  assert.equal((await relay("library.ask", { query: "滚刀磨损到多少", limit: 1 })).result.data.passages[0].chapter, "Design > Undercut > 滚刀磨损");
  const read = (await relay("book.read", { bookId: id, from: "2@50,40,350,160" })).result.data; assert.match(read.passages[0].text, /<tr><td>17<td>20/); assert.equal(read.next, null);
  assert.deepEqual((await relay("library.list", {})).result.data.books.map((b: any) => [b.bookId === id, b.prepared]).sort(), [[false, false], [true, true]]); assert.match((await relay("library.ask", { query: "pond", bookId: novel.id })).message!, /This book is not prepared/);
  transcripts.save("a book that is gone", { chapters: [], contents: [], language: "", items: [{ ...transcripts.text(id, 0, 1).items[0], s: 0, o: 0 }], passages: [{ from: 0, to: 0, titles: "undercut", words: "undercut" }] });
  assert.deepEqual((await relay("library.ask", { query: "undercut", limit: 1 })).result.data.passages.map((p: any) => p.bookId), [id], "a book that is gone takes no place"); transcripts.remove("a book that is gone");
  const gone = await app.request(`/api/books/${encodeURIComponent("../books")}`, { method: "DELETE", headers: { host: "127.0.0.1", origin: "http://127.0.0.1" } }); assert.equal(gone.status, 404); assert.ok(existsSync(join(dir, "books")), "a name that is no book deletes nothing");
  await app.request(`/api/books/${id}`, { method: "DELETE", headers: { host: "127.0.0.1", origin: "http://127.0.0.1" } }); assert.equal(transcripts.books().size, 0, "a deleted book leaves no transcript");
});

// Stands in for Marker: notes each start, then reads the pages. When it waits it has started a server in a process group of its own, as Marker does, and never ends it. Files beside it make it wait (`hang`), or name the numbers of pages at which it fails (`fail`) or reads nothing (`blank`).
const FAKE = `#!${process.execPath}
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"; import { spawn } from "node:child_process";
const { openPdf } = await import(${JSON.stringify(join(import.meta.dirname, "../src/server/pdf.ts"))}), tools = process.env.HF_HOME.slice(0, -3), pdf = await openPdf("pages.pdf"), { w, h } = await pdf.page(0), named = (file) => existsSync(tools + file) && readFileSync(tools + file, "utf8").split(" ").includes(String(pdf.pages));
appendFileSync(tools + "/starts", pdf.pages + " "); if (named("/fail")) process.exit(3);
if (pdf.pages < 40 && existsSync(tools + "/hang")) { writeFileSync(tools + "/server", String(spawn("sleep", ["60"], { detached: true }).pid)); while (existsSync(tools + "/hang")) await new Promise((ok) => setTimeout(ok, 25)); }
mkdirSync("out/pages", { recursive: true }); const pages = [...Array(pdf.pages).keys()];
writeFileSync("out/pages/pages.json", JSON.stringify({ page_info: Object.fromEntries(pages.map((p) => [p, { bbox: [0, 0, w, h] }])), blocks: named("/blank") ? [] : pages.map((p) => ({ id: "/page/" + p + "/Text/0", block_type: "Text", html: "<p>Read by the tool, number " + p + ".</p>", bbox: [0, 0, w, h] })) })); process.exit(0);
`;
const standIn = () => { const tools = mkdtempSync(join(tmpdir(), "reader-tools-")), at = (name: string) => join(tools, name); after(() => rmSync(tools, { recursive: true, force: true })); mkdirSync(at("marker/bin"), { recursive: true }); writeFileSync(at("marker/bin/package.json"), '{"type":"module"}'); writeFileSync(at("marker/bin/marker_single"), FAKE, { mode: 0o755 }); return { tools, at, starts: () => existsSync(at("starts")) ? readFileSync(at("starts"), "utf8").trim() : "" }; };
/** A PDF with enough text to be prepared. */
const long = (pages: number) => pdf(Array.from({ length: pages }, (_, n) => [{ x: 40, y: 80, text: `The page ${n} has enough words of its own for the numbers that are read to be checked against, as a book has.` }]));
const until = async (ready: () => unknown) => { for (let i = 0; i < 400; i++) { if (ready()) return; await new Promise((ok) => setTimeout(ok, 25)); } assert.fail(`never: ${ready}`); };
const alive = (pid: number) => { try { process.kill(pid, 0); return !/^State:\s*Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8")); } catch { return false; } };

test("preparing a book goes on where it stopped, says why it failed, and leaves nothing running", async () => {
  const { tools, at, starts } = standIn(), { id } = await store.add(long(45), "long.pdf"), scan = await store.add(pdf([[], []]), "scan.pdf");
  let queue = new TranscriptQueue(store, transcripts, tools); assert.deepEqual(queue.state(id), { state: "none" }); assert.throws(() => queue.request(scan.id), /scan without text/); assert.equal(new TranscriptQueue(store, transcripts).state(id), null, "without the tools there is nothing to offer");
  writeFileSync(at("hang"), ""); queue.request(id); await until(() => existsSync(at("server"))); assert.deepEqual(queue.state(id), { state: "working", pages: 40 }); await queue.close(); await until(() => !alive(+readFileSync(at("server"), "utf8"))); rmSync(at("hang"));
  writeFileSync(at("fail"), "5"); queue = new TranscriptQueue(store, transcripts, tools); await until(() => queue.state(id)!.state === "failed"); assert.match(queue.state(id)!.reason!, /Pages 41 to 45/); assert.equal(starts(), "40 5 5 5", "one more try, and no page that was read is read again"); rmSync(at("fail"));
  queue.request(id); await until(() => queue.state(id)!.state === "ready"); assert.equal(starts(), "40 5 5 5 5"); const { items } = transcripts.text(id, { s: 44, o: 0, e: 0 }, 100); assert.match(items[0].text, /number 4\./); assert.equal(items[0].page, 45);
  const node = process.execPath; await queue.remove(id); process.execPath = at("no-node"); try { queue.request(id); await until(() => queue.state(id)!.state === "failed"); assert.match(queue.state(id)!.reason!, /could not start/); } finally { process.execPath = node; }
  await queue.close(); writeFileSync(join(dir, "transcripts/queue.json"), JSON.stringify([{ id: "a book that is gone" }, { id }])); queue = new TranscriptQueue(store, transcripts, tools); await until(() => queue.state(id)!.state === "ready");
  await queue.remove(id); assert.equal(existsSync(join(dir, "transcripts", id)), false); assert.deepEqual(queue.state(id), { state: "none" }); await queue.close();
});

/** A library of its own with PDFs of these many pages, and a queue whose clock the test sets. */
async function nights(...pages: number[]) {
  const dir = mkdtempSync(join(tmpdir(), "reader-night-")), store = new Store(dir), transcripts = new Transcripts(dir), { tools, at, starts } = standIn(), open = () => new TranscriptQueue(store, transcripts, tools), ids: string[] = []; for (const n of pages) ids.push((await store.add(long(n), `${n}.pdf`)).id);
  const night = { store, transcripts, at, starts, ids, open, queue: open(), tick: (day: number, h: number, m = 0) => night.queue.tick(new Date(2027, 0, day, h, m)), is: (id: string) => night.queue.state(id)?.state };
  after(async () => { await night.queue.close(); store.close(); transcripts.close(); rmSync(dir, { recursive: true, force: true }); }); return night;
}

test("at night the PDFs nobody asked for are prepared one after the other, also one that is added later", async () => {
  const n = await nights(2, 3), [first, second] = n.ids, scan = await n.store.add(pdf([[], []]), "scan.pdf"); await n.store.add(epub(), "pond.epub");
  n.tick(1, 1, 59); assert.equal(n.is(first), "none"); n.tick(1, 2); assert.deepEqual([n.is(first), n.is(second)], ["working", "none"]); await until(() => n.is(second) === "ready"); assert.equal(n.is(first), "ready");
  const { id } = await n.store.add(long(4), "later.pdf"); n.tick(1, 6, 59); await until(() => n.is(id) === "ready"); n.tick(1, 6, 59); assert.deepEqual([n.starts(), n.is(scan.id)], ["2 3 4", "none"], "with nothing left to prepare, nothing starts");
});

test("at 7 the night's book stops, no restart by day goes on with it, and the next night does", async () => {
  const n = await nights(45), [id] = n.ids; writeFileSync(n.at("hang"), ""); n.tick(1, 6, 59); await until(() => existsSync(n.at("server"))); n.tick(1, 7); await until(() => n.is(id) === "none"); await until(() => !alive(+readFileSync(n.at("server"), "utf8"))); rmSync(n.at("hang"));
  await n.queue.close(); n.queue = n.open(); n.tick(1, 12); assert.equal(n.is(id), "none"); n.tick(2, 2); await until(() => n.is(id) === "ready"); assert.equal(n.starts(), "40 5 5", "no page that was read is read again");
});

test("a book the user asked for is not stopped at 7, also when the night had begun it", async () => {
  const n = await nights(2, 3), [night, day] = n.ids; for (const [id, begin] of [[night, () => n.tick(1, 6)], [day, () => {}]] as const) { rmSync(n.at("server"), { force: true }); writeFileSync(n.at("hang"), ""); begin(); n.queue.request(id); await until(() => existsSync(n.at("server"))); n.tick(1, 7); rmSync(n.at("hang")); await until(() => n.is(id) === "ready"); assert.equal(alive(+readFileSync(n.at("server"), "utf8")), false, "Marker ended and its server did not"); }
  assert.equal(n.starts(), "2 3");
});

test("a book that fails at night holds up no other, and no later night tries it again", async () => {
  const n = await nights(3, 2, 4), [broken, good, blank] = n.ids; writeFileSync(n.at("fail"), "3"); writeFileSync(n.at("blank"), "4"); n.tick(1, 2); await until(() => n.is(blank) === "failed"); assert.equal(n.is(good), "ready");
  n.tick(1, 7); n.tick(2, 2); assert.deepEqual([broken, blank].map((id) => n.queue.state(id)), [{ state: "failed", reason: "Pages 1 to 3 could not be read." }, { state: "failed", reason: "Nothing could be read from this book." }]); assert.equal(n.starts(), "3 3 2 4");
});

test("two books that fail in a row end the night, and get one more try after the others", async () => {
  const n = await nights(2, 3, 4), [one, two, other] = n.ids; writeFileSync(n.at("fail"), "2 3"); n.tick(1, 2); await until(() => n.is(two) === "failed"); n.tick(1, 3); assert.deepEqual([n.is(one), n.is(other), n.starts()], ["failed", "none", "2 2 3 3"]);
  n.tick(1, 7); await n.queue.close(); n.queue = n.open(); n.tick(2, 2); await until(() => n.starts() === "2 2 3 3 4 2 2 3 3" && n.is(two) === "failed"); assert.deepEqual([n.is(one), n.is(other)], ["failed", "ready"]);
  n.tick(2, 7); n.tick(3, 2); assert.deepEqual([n.is(one), n.is(two)], ["failed", "failed"], "they are not tried a third time");
});

test("a book deleted while the night reads it is not taken up again", async () => {
  const n = await nights(2), [id] = n.ids, app = createApp({ store: n.store, transcripts: n.transcripts, queue: n.queue, clientDir: dir, relayOrigins: [] }); writeFileSync(n.at("hang"), ""); n.tick(1, 2); await until(() => existsSync(n.at("server")));
  assert.equal((await app.request(`/api/books/${id}`, { method: "DELETE", headers: { host: "127.0.0.1", origin: "http://127.0.0.1" } })).status, 200); assert.throws(() => n.queue.state(id), /not in the library/, "work on it would still have a state"); assert.equal(existsSync(join(n.store.dir, "transcripts", id)), false);
});

test("a book that failed when the user asked for it is not tried again by itself, also when the night had failed on it", async () => {
  const n = await nights(2, 3), [asked, other] = n.ids; writeFileSync(n.at("fail"), "2 3"); n.tick(1, 2); await until(() => n.is(other) === "failed"); n.queue.request(asked); await until(() => n.starts() === "2 2 3 3 2 2" && n.is(asked) === "failed");
  n.tick(1, 7); n.tick(2, 2); assert.equal(n.is(other), "working"); await until(() => n.is(other) === "failed"); assert.equal(n.is(asked), "failed", "its turn would be now");
});
