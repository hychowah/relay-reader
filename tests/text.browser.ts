import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { openPdf } from "../src/server/pdf.ts";
import { build } from "../src/server/transcript/build.ts";
import { blocksOf } from "../src/server/transcript/marker.ts";
import { marked, pdf } from "./fixtures.ts";
import { DESK, PHONE, start } from "./harness.ts";

// A PDF of four pages, 20 paragraphs each. Page 3 has a wide table, a figure and a number to check.
const words = (n: number) => `Paragraph ${n} says how the ${["hob", "worm", "rack", "shaver"][n % 4]} meets the tooth, and why step ${n * 7} must come before the next one.`, WIDE = [["Size", ...Array.from({ length: 14 }, (_, i) => `Column ${i + 1}`)], ["small", ...Array.from({ length: 14 }, (_, i) => `value${i + 1}`)]], TABLE = 58;
const lines = [0, 1, 2, 3].map((s) => Array.from({ length: 20 }, (_, i) => ({ x: 50, y: 60 + i * 34, text: s * 20 + i === TABLE ? WIDE[1].join(" ") : words(s * 20 + i) })));
const blocks = lines.flatMap((page, s) => page.map(({ y, text }, i): Parameters<typeof marked>[0][number] => { const box: [number, number, number, number] = [45, y - 14, 560, y + 10];
  return s * 20 + i === TABLE ? [s, "Table", box, `<table>${WIDE.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`] : s === 2 && i === 12 ? [s, "Diagram", box, "<p><img src='x'></p>"] : [s, "Text", box, `<p>${s === 2 && i === 14 ? text.replace("378", "373") : text}</p>`]; }));
let a: Awaited<ReturnType<typeof start>>, id = ""; const put = async (lines: Parameters<typeof pdf>[0], blocks: Parameters<typeof marked>[0], contents: Parameters<typeof build>[2], name: string) => { const bytes = pdf(lines), file = await openPdf(bytes), pages = []; for (let s = 0; s < file.pages; s++) pages.push(await file.page(s)); await file.close(); const { id } = await a.store.add(bytes, name); a.transcripts.save(id, build(blocksOf(marked(blocks), 0), pages, contents)); return id; }; after(() => a.stop());
before(async () => { a = await start(); id = await put(lines, blocks, [{ title: "One", depth: 0, s: 0, o: 0 }, { title: "Two", depth: 0, s: 3, o: 0 }], "gears.pdf"); });

/** Opens the book as text at a paragraph. */
async function text(n: number, options = PHONE): Promise<Page> {
  const s = Math.floor(n / 20), o = lines[s].slice(0, n % 20).reduce((sum, l) => sum + l.text.length + 1, 0); a.store.setProgress(id, { s, o, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(options); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ pdfAs: "text" }))); await p.reload(); await p.click(".open"); await seen(p, n === TABLE ? "small" : `Paragraph ${n} `); return p;
}
/** Waits until some words stand on the screen. */
const seen = (p: Page, words: string) => p.waitForFunction((words) => { const f = document.querySelector(".flow")?.getBoundingClientRect(); if (!f) return false; const t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT); while (t.nextNode()) { const at = (t.currentNode as Text).data.indexOf(words); if (at < 0) continue; const r = document.createRange(); r.setStart(t.currentNode, at); r.setEnd(t.currentNode, at + 1); const b = r.getBoundingClientRect(); return b.left >= f.left - 1 && b.right <= f.right + 1 && b.top >= f.top - 1 && b.top < f.bottom; } return false; }, words);
/** A finger that moves sideways, as the browser itself takes it. */
async function finger(p: Page, x: number, y: number, dx: number) { const c = await p.context().newCDPSession(p), send = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) => c.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [{ x: at, y }] }); await send("touchStart", x); for (let i = 1; i <= 8; i++) { await send("touchMove", x + dx * i / 8); await p.waitForTimeout(16); } await send("touchEnd"); await p.waitForTimeout(450); }

test("a prepared PDF is read as a page or as text, at the same place, and the device keeps the choice", async () => {
  a.store.setProgress(id, { s: 1, o: lines[1].slice(0, 9).reduce((sum, l) => sum + l.text.length + 1, 0), at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(DESK); await p.click(".open"); await p.waitForSelector(".textLayer span"); await p.click("[aria-label='Page view']"); await p.click(".panel >> text=/^Text$/"); await seen(p, "Paragraph 29 ");
  await p.click("[aria-label='Close']"); for (let i = 0; i < 2; i++) { await p.keyboard.press("PageDown"); await p.waitForTimeout(350); } const page = await p.locator(".where span").last().innerText(), kept = a.store.book(id).progress!; assert.equal(page, `Page ${kept.s + 1} of 4`); const { quote } = a.store.book(id);
  await p.reload(); await seen(p, quote.slice(0, 14)); await p.click("[aria-label='Text and theme']"); for (let i = 0; i < 3; i++) { await p.click(".panel >> text=/^Page$/"); await p.waitForSelector(".textLayer span"); await p.waitForTimeout(400); assert.equal(await p.locator(".where span").last().innerText(), page); await p.click(".panel >> text=/^Text$/"); await seen(p, quote.slice(0, 14)); } assert.deepEqual([a.store.book(id).progress!.s, a.store.book(id).progress!.o], [kept.s, kept.o], "looking at the other view reads nothing");
});

test("words found on the page stand on the screen as text too, and a bookmark belongs to one screen", async () => {
  const p = await text(5); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ pdfAs: "page" }))); await p.reload(); await p.waitForSelector(".textLayer span"); const press = (label: string) => p.locator(`[aria-label='${label}']`).first().evaluate((e: HTMLElement) => e.click());
  await p.keyboard.press("Control+f"); await p.fill(".panel input", "step 238 must"); await p.click(".panel li button:has(mark)"); await p.waitForSelector(".lamp"); await p.waitForTimeout(400); await press("Page view"); await p.click(".panel >> text=/^Text$/"); await seen(p, "Paragraph 34 "); await press("Close");
  const marked = async () => await p.locator("[aria-label='Remove bookmark']").count() > 0;
  for (let i = 0; i < 4; i++) { await p.keyboard.press("PageDown"); await p.waitForTimeout(400); await press("Add bookmark"); await p.waitForTimeout(150); assert.ok(await marked()); await p.keyboard.press("PageUp"); await p.waitForTimeout(400); assert.ok(!await marked(), `the screen before ${i} has none`); await p.keyboard.press("PageDown"); await p.waitForTimeout(400); await press("Remove bookmark"); await p.waitForTimeout(150); }
});
test("the way back from a jump leads to where the user stood, in both views", async () => {
  const p = await text(26), press = (label: string) => p.locator(`[aria-label='${label}']`).first().evaluate((e: HTMLElement) => e.click()), as = async (how: string, label: string) => { await press(label); await p.click(`.panel >> text=/^${how}$/`); await p.waitForTimeout(500); await press("Close"); };
  await p.keyboard.press("PageDown"); await p.waitForTimeout(400); const [, n] = await p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(); return [...document.querySelectorAll(".bk p")].find((e) => { const r = e.getClientRects()[0]; return r.left >= f.left - 1 && r.right <= f.right + 1 && e.textContent!.startsWith("Paragraph"); })!.textContent!; }).then((t) => t.split(" ")); assert.ok(+n > 30 && +n < 40, n); await as("Page", "Text and theme"); await p.waitForSelector(".textLayer span");
  await press("Contents, bookmarks and search"); await p.click(".toc button:has-text('Two')"); await p.click("text=/^Back to p/"); await p.waitForTimeout(500); await as("Text", "Page view"); await seen(p, `Paragraph ${n} `);
});
test("no mark is cut in two by the end of a page", async () => {
  const ys = Array.from({ length: 40 }, (_, i) => 40 + i * 18), eq = await put([ys.map((y, i) => ({ x: 60, y, text: `E = ${i + 100}.5` }))], ys.map((y, i): Parameters<typeof marked>[0][number] => i % 2 ? [0, "Text", [50, y - 12, 400, y + 5], `<p>Then ${i + 100}.5 is as said, and so on over a line or two of the phone's screen.</p>`] : [0, "Equation", [50, y - 12, 400, y + 5], `<p><math display="block">E = ${i + 100}.7</math></p>`]), [], "marks.pdf");
  const p = await a.open(PHONE); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ pdfAs: "text" }))); await p.reload(); await p.click(".book:has-text('marks') .open"); await p.waitForSelector(".look"); await p.waitForTimeout(500); assert.equal(await p.locator(".look").count(), 20);
  for (let height = 600; height < 700; height += 12) { await p.setViewportSize({ width: 390, height }); await p.waitForTimeout(120); assert.equal(await p.evaluate(() => [...document.querySelectorAll(".look")].filter((e) => e.getClientRects().length !== 1).length), 0, `${height}`); } await p.close(); await a.store.remove(eq);
});

test("a table wider than the phone moves under the finger, and at its end the swipe turns the page", async () => {
  const p = await text(TABLE), pan = p.locator(".pan"), box = (await pan.boundingBox())!, at = () => pan.evaluate((e) => [Math.round(e.scrollLeft), Math.round(e.scrollWidth - e.clientWidth)]), first = () => p.evaluate(() => Math.round(document.querySelector(".flow")!.scrollLeft)); assert.ok(box.x >= 0 && box.x + box.width <= 390); const page = await first(), y = box.y + box.height / 2;
  await finger(p, 330, y, -200); assert.equal(await first(), page, "the page stays"); assert.ok((await at())[0] > 100); for (let i = 0; i < 12 && (await at())[0] < (await at())[1]; i++) await finger(p, 340, y, -280); assert.deepEqual((await at())[0], (await at())[1]); assert.equal(await first(), page);
  await finger(p, 330, y, -200); assert.notEqual(await first(), page, "the swipe at the end turns the page"); if (await first()) { await p.keyboard.press("PageDown"); await p.waitForTimeout(400); } await seen(p, "Paragraph 60 "); // No blank pages for what the table hides.
});

test("a figure and a number to check show the printed page, and lead to it", async () => {
  const p = await text(51), reach = async (css: string) => { while (!await p.locator(css).first().evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })) { await p.keyboard.press("PageDown"); await p.waitForTimeout(300); } }; await reach("[data-part]"); await p.locator("[data-part]").tap(); await p.waitForFunction(() => document.querySelector<HTMLImageElement>(".part img")?.naturalWidth); assert.match(await p.locator(".part header").innerText(), /Page 3/); await p.locator(".part [aria-label='Close']").tap();
  await reach("span > .look"); await p.locator("span > .look").tap(); assert.match(await p.locator(".part [role=note]").innerText(), /373 is not in the PDF's own text here/); await p.tap("text=Open the page"); await p.waitForSelector(".pdfv .lamp"); assert.equal(await p.locator(".where span").last().innerText(), "Page 3 of 4");
});

test("a search hit is lit in the text, also in the hidden part of a wide table, and a bookmark is the PDF's own", async () => {
  const p = await text(5, DESK); const find = async (q: string) => { await p.keyboard.press("Control+f"); await p.fill(".panel input", q); await p.click(`.panel li button:has(mark:text-is("${q}"))`); await p.waitForTimeout(900); return (await p.locator(".lamp i").first().boundingBox())!; };
  for (const q of ["step 441 must", "value13"]) { const lamp = await find(q), host = (await p.locator(".flow").boundingBox())!; assert.ok(lamp.x >= host.x - 4 && lamp.x + lamp.width <= host.x + host.width + 4 && lamp.width > 20, `${q} ${JSON.stringify(lamp)}`); const lit = await p.evaluate(({ x, y }) => document.caretPositionFromPoint(x, y)?.offsetNode.textContent, { x: lamp.x + 8, y: lamp.y + lamp.height / 2 }); assert.ok(lit!.includes(q), lit!); }
  await p.click("[aria-label='Add bookmark']"); await p.waitForTimeout(300); const mark = a.store.marks(id).find((m) => m.kind === "bookmark")!; assert.ok(mark.s === 2 || mark.s === 1); assert.ok(await p.locator("[aria-label='Remove bookmark']").first().isVisible());
});
test("turning before the text has come reads nothing", async () => {
  const p = await text(65); const kept = { ...a.store.book(id).progress! }; let send = () => {}; const held = new Promise<void>((ok) => { send = ok; }); await p.route("**/chapters/**", async (r) => { await held; await r.continue().catch(() => {}); });
  const asked = p.waitForRequest("**/chapters/**"); await p.reload(); await asked; await p.keyboard.press("PageDown"); await p.waitForTimeout(200); send(); await seen(p, "Paragraph 65 "); await p.waitForTimeout(400); assert.deepEqual([a.store.book(id).progress!.s, a.store.book(id).progress!.o], [kept.s, kept.o]);
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
