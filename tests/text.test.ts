// The Text view of a prepared PDF: its chapters, their places in the PDF, and how the reader keeps and serves them.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { cleanHtml } from "../src/server/import/clean.ts";
import { createApp } from "../src/server/app.ts";
import { openPdf } from "../src/server/pdf.ts";
import { Store } from "../src/server/store.ts";
import { build } from "../src/server/transcript/build.ts";
import { blocksOf } from "../src/server/transcript/marker.ts";
import { TranscriptQueue } from "../src/server/transcript/queue.ts";
import { Transcripts } from "../src/server/transcript/transcripts.ts";
import { chaptersWith, inChapter, inPdf } from "../src/shared/places.ts";
import { parseTarget } from "../src/shared/text.ts";
import type { TocItem } from "../src/shared/types.ts";
import { marked, pdf } from "./fixtures.ts";

type Lines = Parameters<typeof pdf>[0]; type Blocks = Parameters<typeof marked>[0];
const made = async (lines: Lines, blocks: Blocks, contents: Omit<TocItem, "o">[] = []) => { const file = await openPdf(pdf(lines)); try { const pages = []; for (let s = 0; s < file.pages; s++) pages.push(await file.page(s)); return build(blocksOf(marked(blocks), 0), pages, contents.map((c) => ({ ...c, o: 0 }))); } finally { await file.close(); } };
const line = (y: number, text: string, x = 60) => ({ x, y, text }), box = (y: number, h = 20): [number, number, number, number] => [50, y - 15, 500, y - 15 + h];
/** The words of some markup, without its pictures and formulas. */
const said = (html: string) => html.replace(/<math.*?<\/math>/gs, "#").replace(/<[^>]*>/g, "").replace(/\u200b/g, "");

test("a paragraph that a page, a figure and a margin broke is one again, and what stood between comes after it", async () => {
  const { chapters: [{ html }] } = await made([[], []], [
    [0, "Text", box(500), "<p>The profile of a tooth is cut by the hob and it is then hard-</p>"], [0, "Text", [520, 480, 580, 500], "<p>undercut<br/>tooth</p>"], [0, "FigureGroup", box(600, 100), "<p><img src='x'></p><p></p><p>Figure 1 A hob</p>"], [0, "PageFooter", box(750), ""],
    [1, "PageHeader", box(20), ""], [1, "Text", box(60), "<p>ened in a furnace.</p>"], [1, "Text", box(100), "<p>for this line starts another one.</p>"]]);
  assert.deepEqual(said(html).split("\n").filter(Boolean), ["The profile of a tooth is cut by the hob and it is then hardened in a furnace.", "undercuttooth", "Figure 1 A hob", "for this line starts another one."]);
  const chinese = (s: number): Blocks => [[0, "Text", box(700), "<p>滚刀的齿形误差会直接反映到被加工齿轮的齿面上因此在精加工之前应当仔细检查</p>"], [s, "Text", box(s ? 60 : 730), "<p>刀具的磨损情况。</p>"]], paragraphs = async (s: number) => { const book = await made([[], []], chinese(s)); assert.equal(book.language, "zh"); return book.chapters[0].html.match(/<p\b/g)!.length; };
  assert.deepEqual([await paragraphs(1), await paragraphs(0)], [1, 2], "a Chinese line goes on only over a page");
});

test("chapters start at the contents' headings, formulas are set, figures are cut from the page and doubt is marked", async () => {
  const { chapters, contents } = await made([[line(100, "FIRST PART"), line(130, "Load 6.9 mm")], [line(100, "Next words"), line(300, "2 Second Part"), line(330, "The end")]], [
    [0, "SectionHeader", box(100), "<h4>FIRST PART</h4>"], [0, "Text", box(130), "<p>Load 7.9 mm</p>"], [0, "Equation", box(200), '<p><math display="block">\\frac{a}{b} &lt; c</math></p>'], [0, "Equation", box(250), '<p><math display="block">\\frac{a</math></p>'], [0, "Diagram", box(400, 90), "<p><img src='x'></p>"],
    [1, "Text", box(100), "<p>Next words</p>"], [1, "SectionHeader", box(300), "<h1>2 Second Part</h1>"], [1, "Text", box(330), "<p>The end</p>"]], [{ title: "First part", depth: 0, s: 0 }, { title: "Second Part", depth: 0, s: 1 }]);
  assert.deepEqual(chapters.map((c) => said(c.html).split("\n").filter(Boolean)), [["FIRST PART", "Load 7.9 mm", "#", "Next words"], ["2 Second Part", "The end"]]); assert.deepEqual(contents.map((t) => [t.s, t.o]), [[0, 0], [1, 11]]);
  const [{ html, blocks }] = chapters; assert.match(html, /<h2 id="b-0">/); assert.match(html, /<mfrac><mi>a<\/mi><mi>b<\/mi><\/mfrac>/); assert.match(html, /Load 7\.9 mm<a id="b-m1" class="look"><\/a>/); assert.match(blocks[1].doubt!, /7\.9 is not/);
  assert.deepEqual([...html.matchAll(/<img src="([^"]*)"/g)].map((m) => m[1]), ["0@50,235,451,20", "0@50,385,451,90"], "also a formula that cannot be set"); assert.match(html, /<math [^>]*display="block"/);
  const list = await made([[line(100, "2 Load 6.9 mm"), line(200, "1. one")]], [[0, "SectionHeader", box(100), "<h2>2 Load 7.9 mm</h2>"], [0, "ListGroup", box(200), "<ol><li>1. one</li></ol>"], [0, "ListGroup", box(300), "<ol start='4'><li>four</li></ol>"], [0, "Text", box(400), "<input type='checkbox'/> Yes"]]);
  assert.equal(list.chapters[0].html.replace(/\n/g, ""), '<h4 id="b-0">2 Load 7.9 mm<a id="b-m0" class="look"></a></h4><ol id="b-1" style="list-style-type:none"><li>1. one</li></ol><ol id="b-2" start="4"><li>four</li></ol><p id="b-3">Yes</p>');
});

test("nothing that was read is lost without a sign, and a fault in one block stays in it", async () => {
  const parts = async (blocks: Blocks, lines: Lines[number] = []) => { const { chapters: [c] } = await made([lines], blocks); return c; }, one = async (kind: string, html: string, stored = "") => (await parts([[0, kind, box(100), html]], stored ? [line(100, stored)] : [])).html.replace(/<(?!\/?li|img|a |p class="fig)[^>]*>|\u200b|\n/g, "");
  assert.equal(await one("Text", "<p>Wear of <math>5% to 8\\%</math> and <math>0 <5, y> <i>3</i></math></p>", "Wear of 5% to 8% and 0 <5, y> 3"), "Wear of 5%to8% and 0&lt;5,y&gt;3");
  assert.equal(await one("ListGroup", "<ul><li>\u20135 \u00b0C</li><li>\u2013 Oil</li><li>\u2022 7 bolts</li><li>\u2013\u221e</li></ul>", "-5 C, 7 bolts"), "<li>\u20135 \u00b0C</li><li>Oil</li><li>7 bolts</li><li>\u2013\u221e</li>");
  assert.equal(await one("Text", "<p><math>x = <math>y</math></p>"), "x=y"); assert.match((await parts([[0, "Text", box(100), "<p>See <a href='https://x.test/a'>this</a></p>"]])).html, /<a data-out="https:\/\/x\.test\/a">this<\/a>/);
  assert.match((await parts([[0, "Text", box(100), "<p>The molecule that is shown here has a</p>"], [0, "ChemicalBlock", box(200), "<p><img src='x'></p>"], [0, "Text", box(300), "<p>bond that has a direction.</p>"]])).html, /has a<\/span> <span id="b-1">bond/);
  for (const [html, stored] of [["", "6.9 kN"], ['<p><math display="block">\\frac{a</math></p>', ""]]) assert.match((await parts([[0, "Text", box(100), "<p>The load on the shaft must never go beyond</p>"], [0, "Text", box(200), html], [0, "Text", box(300), "<p>in any case, or it breaks.</p>"]], stored ? [line(200, stored)] : [])).html, /beyond<\/span><\/p>[^]*<img[^]*<p><span id="b-2">in any/, "what was not read stays between");
  assert.equal(await one("Text", "<p><math>0<d<\\frac{1</math> mm</p>", "0 mm"), "0&lt;d&lt;\\frac{1 mm"); assert.equal(await one("ListGroup", '<ul style="list-style-type: none;"><li>\u2022 a<ul><li>\u2022 b</li></ul></li><li>\u2022 c</li></ul>'), "<li>\u2022 a <li>b</li></li><li>\u2022 c</li>");
  for (const kind of ["Text", "SectionHeader", "Equation"]) assert.match(await one(kind, "", "Load 6.9 mm"), /^<img src="0@50,85,451,20"[^>]*><a id="b-m0" class="look">$/, kind); assert.equal((await parts([[0, "Text", box(100), ""], [0, "Text", box(200), "<p>Next</p>"]], [line(100, "(Continued)")])).blocks.length, 1);
  const c = await parts([[0, "Text", box(100), '<p id="7">Use &lt;note id="501"&gt; and &lt;b id="1"&gt;</p>'], [0, "Text", box(200), "<p>Use the <title> tag</p>"], [0, "Table", box(300), "<table><tr><td>1</td>"], [0, "Text", box(400), "<p>Then <!-- this</p>"], [0, "Text", box(500), "<p>x<image src='http://x.test/a.png'></p>"], [0, "Text", box(600), "<p>The end</p>"]]);
  assert.deepEqual([...c.html.matchAll(/<\w+ id="b-(\d+)"/g)].map((m) => m[1]), ["0", "1", "2", "3", "4", "5"]); assert.match(c.html, /^<p><span id="b-0">Use &lt;note id="501"&gt; and &lt;b id="1"&gt;<a id="b-m0"/); assert.match(c.html, /<\/tbody><\/table>.*<p><span id="b-3">Then /); assert.doesNotMatch(c.html, /x\.test/); assert.match(c.html, /<p><span id="b-5">The end<\/span><\/p>\n$/);
  assert.equal(cleanHtml('<math><mtd rowspan="2" columnspan="3">x</mtd></math>', { image: () => null, link: () => null }).html.match(/span=/g)!.length, 2, "no attribute twice: the page could not read the chapter");
});

test("only a title over or under a figure is left out of its picture, never a part of the drawing", async () => {
  const title = "Figure 3 Bearing of the shaft with an oil seal and its housing at the left", cut = async (...lines: Lines[number]) => (await made([lines], [[0, "FigureGroup", [50, 150, 500, 500], `<p><img src='x'></p><p>${title}</p><p>Courtesy of A. Writer</p>`]])).chapters[0].html.match(/<img src="0@50,([\d,]*)"/)![1], whole = "150,451,350";
  const under = [line(475, "Figure 3 Bearing of the shaft with an oil seal and its housing", 60).text, "at the left"]; const wide = { ...line(475, under[0]), size: 13 }, inside = [line(250, "Bearing", 200), line(330, "housing", 300)];
  const [y, w, h] = (await cut(...inside, wide, line(488, under[1]))).split(",").map(Number); assert.deepEqual([y, w], [150, 451]); assert.ok(h > 300 && h < 320, `${h}`);
  const over = (await cut(line(160, "Courtesy of A. Writer"), ...inside)).split(",").map(Number); assert.ok(over[0] > 158 && over[0] < 170, `${over}`); assert.equal(over[0] + over[2], 500, "a short line over the drawing");
  const [, , sign] = (await cut(...inside, line(462, "(%)", 270), wide, line(488, under[1]))).split(",").map(Number); assert.equal(sign, h, "a sign over the title is the drawing's");
  assert.equal(await cut(...inside), whole, "words of the title inside the drawing"); assert.equal(await cut(...inside, line(488, "at the left"), line(488, "40 mm", 300)), whole, "a label beside the last line");
  assert.equal(await cut(...inside, ...["Figure 3 Bearing", "of the shaft with", "an oil seal and its", "housing at the left"].map((t, i) => line(451 + i * 12, t))), whole, "a title beside the drawing");
  assert.equal(await cut(...inside, { ...line(495, "Courtesy of A. Writer", 58), up: true }), whole, "words up the side"); assert.equal(await cut(...inside, line(490, "Courtesy of A. Writer", 400)), whole, "a short line at the right of the drawing's foot"); assert.equal(await cut(...inside, line(474, title.slice(0, 36), 400), line(488, title.slice(37), 400)), whole, "a title that reaches out of the box"); assert.equal(await cut(line(160, "Figure 3"), line(174, "Bearing"), line(174, "40 mm", 300)), whole, "the start of a title beside the drawing");
});

test("a place in the PDF leads to the same words in the Text view, and a screen of text back to the PDF", async () => {
  const filler = (n: number) => `Line ${n} tells how the ${["hob", "worm", "rack", "shaver"][n % 4]} meets the tooth at step ${n * 7}.`, page = (s: number) => Array.from({ length: 20 }, (_, i) => line(60 + i * 30, filler(s * 20 + i)));
  const { chapters } = await made([page(0), [], page(2)], [0, 2].flatMap((s) => Array.from({ length: 20 }, (_, i): Blocks[number] => [s, "Text", box(60 + i * 30), `<p>${filler(s * 20 + i).replace("tooth", "<b>tooth</b>").replace("hob", "h0b")}</p>`])), [{ title: "x", depth: 0, s: 0 }, { title: "y", depth: 0, s: 2 }]);
  assert.deepEqual([chaptersWith([0, 2], 1), chaptersWith([0, 2], 2), chaptersWith([0, 2, 2, 5], 2), chaptersWith([3], 0)], [[0], [0, 1], [0, 1, 2], [0]]);
  const stored = page(0).map((l) => l.text).join("\n"), text = said(chapters[0].html), o = stored.indexOf("tooth at step 21"), shown = inChapter(chapters[0], { s: 0, o, e: o + 16 }); assert.deepEqual([text.slice(shown.o, shown.e), shown.sure], ["tooth at step 21", 2]);
  const area = inChapter(chapters[0], parseTarget("0@50,76,300,18")!); assert.equal(text.slice(area.o, area.e).trim(), filler(1)); assert.ok(inChapter(chapters[0], { s: 2, o: 0 }).sure < 0); assert.equal(inChapter(chapters[1], { s: 1, o: 0 }).o, 0, "an empty page leads to what comes next");
  for (const [k, c] of chapters.entries()) for (let from = 0; from < c.length; from += 37) { const back = inChapter(c, inPdf(c, from, from + 90).from); assert.ok(back.sure > 0 && back.o >= from && back.o < from + 90, `chapter ${k} from ${from}: ${JSON.stringify(back)}`); }
});

test("where two chapters share a page, a part of it and a place on it lead to the chapter that has them", async () => {
  const { chapters } = await made([[line(100, "The first chapter ends here"), line(300, "Second"), line(400, "12 34"), line(500, "What was not read at all"), line(600, "The last words")]], [[0, "Text", box(100), "<p>The first chapter ends here</p>"], [0, "SectionHeader", box(300), "<h2>Second</h2>"], [0, "Table", box(400), "<table><tr><td>12</td><td>34</td></tr></table>"], [0, "Text", box(600), "<p>The last words</p>"]], [{ title: "First", depth: 0, s: 0 }, { title: "Second", depth: 0, s: 0 }]);
  const best = (to: Parameters<typeof inChapter>[1]) => chapters.map((c) => inChapter(c, to).sure).reduce((a, sure, i, all) => sure > all[a] ? i : a, 0); assert.equal(chapters.length, 2); assert.deepEqual([best({ s: 0, o: 3 }), best(parseTarget("0@60,390,200,10")!), best({ s: 0, o: 50 })], [0, 1, 1]);
});

test("a book that an older reader prepared gets its Text view by itself, without the tools, and the page can fetch it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reader-text-")), store = new Store(dir), transcripts = new Transcripts(dir), old = () => { const db = new DatabaseSync(join(dir, "transcripts/index.sqlite")); db.exec("DELETE FROM views; DELETE FROM chapters"); db.close(); };
  const ids: string[] = []; for (const words of ["Kept words", "Lost words"]) { const { id } = await store.add(pdf([[line(100, words)]]), "a.pdf"), blocks: Blocks = [[0, "Text", box(100), `<p>${words}</p>`]]; ids.push(id); transcripts.save(id, await made([[line(100, words)]], blocks)); if (words !== "Lost words") { mkdirSync(join(dir, "transcripts", id)); writeFileSync(join(dir, "transcripts", id, "0000.json"), marked(blocks)); } } old();
  const [id, lost] = ids, queue = new TranscriptQueue(store, transcripts), app = createApp({ store, transcripts, queue, clientDir: dir, relayOrigins: [] }), get = (path: string) => app.request(`/api/books/${path}`, { headers: { host: "127.0.0.1" } }); after(async () => { await queue.close(); store.close(); transcripts.close(); rmSync(dir, { recursive: true, force: true }); });
  for (let i = 0; i < 400 && !transcripts.view(id); i++) { assert.equal(queue.state(id)!.state, "ready"); queue.tick(new Date(2027, 0, 1, 12)); await new Promise((ok) => setTimeout(ok, 25)); }
  const { text } = await (await get(id)).json() as { text: { version: number; starts: number[] } }, chapter = await get(`${id}/chapters/0?v=${text.version}`); assert.deepEqual(text.starts, [0]); assert.equal(said((await chapter.json() as { html: string }).html).trim(), "Kept words"); assert.match(chapter.headers.get("cache-control")!, /immutable/); assert.equal((await get(`${id}/chapters/0?v=1`)).status, 404, "no chapter of another version");
  const part = await get(`${id}/parts/0@50,80,200,40`); assert.equal(part.headers.get("content-type"), "image/webp"); assert.equal(Buffer.from(await part.arrayBuffer()).toString("latin1", 8, 12), "WEBP"); for (const bad of ["0:0-4", "7@1,1,5,5", "x"]) assert.equal((await get(`${id}/parts/${bad}`)).status, 400);
  await queue.close(); assert.deepEqual([queue.state(lost), transcripts.view(lost)], [{ state: "ready", doubts: 0 }, null], "one that cannot be built again stays as it was");
});
