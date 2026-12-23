import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Page } from "playwright-core";
import { epub } from "./fixtures.ts";
import { DESK, PHONE, start } from "./harness.ts";

let a: Awaited<ReturnType<typeof start>>, id = ""; before(async () => { a = await start(); id = (await a.store.add(epub(), "pond.epub")).id; }); after(() => a.stop());
const openBook = async (p: Page) => { await p.click(".book .open"); await p.waitForSelector(".bk p"); await p.waitForTimeout(250); };
/** Selects words in the page. Callers wait for the toolbar when needed. */
const select = async (p: Page, words: string) => { await p.evaluate((w) => { const t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT); while (t.nextNode()) { const i = (t.currentNode as Text).data.indexOf(w); if (i >= 0) { const r = document.createRange(); r.setStart(t.currentNode, i); r.setEnd(t.currentNode, i + w.length); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); return; } } throw new Error("not on this page: " + w); }, words); };
/** Selects from the start of one line of the page shown to the end of another; `back` moves the start last. Gives the line that moved last. */
const selectLines = (p: Page, from: number, to: number, back = false) => p.evaluate(([from, to, back]) => {
  const f = document.querySelector(".flow")!.getBoundingClientRect(), t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT), lines: { top: number; bottom: number; first: [Node, number]; last: [Node, number] }[] = [];
  while (t.nextNode()) for (let i = 0, n = t.currentNode as Text; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); if (b.width < 2 || b.left < f.left - 1 || b.right > f.right + 1) continue; const l = lines.at(-1); if (l && Math.abs(l.top - b.top) < 4) l.last = [n, i + 1]; else lines.push({ top: b.top, bottom: b.bottom, first: [n, i], last: [n, i + 1] }); }
  const a = lines.at(from as number)!, b = lines.at(to as number)!; if (back) getSelection()!.setBaseAndExtent(...b.last, ...a.first); else getSelection()!.setBaseAndExtent(...a.first, ...b.last); const moved = back ? a : b; return { top: moved.top, bottom: moved.bottom };
}, [from, to, back] as const);
const lit = (p: Page, name: string) => p.evaluate((n) => { const h = CSS.highlights.get(n); return h ? [...h].map((r) => { const b = (r as Range).getBoundingClientRect(), f = document.querySelector(".flow")!.getBoundingClientRect(); return { text: r.toString(), seen: b.left >= f.left - 1 && b.right <= f.right + 1 && b.top >= f.top - 1 && b.bottom <= f.bottom + 1 }; }) : []; }, name);

test("touch selection keeps the reader tools and cancels only the selection menu", async () => {
  const p = await a.open(PHONE); await openBook(p);
  const menuAllowed = (pointerType: string) => p.locator(".bk i").evaluate((el, pointerType) =>
    el.dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType })), pointerType);
  assert.equal(await menuAllowed("touch"), true);
  await select(p, "still");
  assert.equal(await menuAllowed("touch"), false);
  assert.equal(await menuAllowed(""), false); // Some phones omit the pointer type.
  assert.equal(await menuAllowed("mouse"), true);
  assert.equal(await p.evaluate(() => getSelection()?.toString()), "still");
  await p.waitForSelector(".selbar button:has-text('Copy')");
});

test("on a phone the selection tools are one row, and keep clear of the end that moved last", async () => {
  const p = await a.open({ ...PHONE, viewport: { width: 360, height: 640 } }); await openBook(p);
  for (const [from, to, back] of [[-3, -1, false], [0, 1, false], [0, -1, true], [0, -1, false]] as const) {
    const line = await selectLines(p, from, to, back); await p.waitForTimeout(320); const bar = (await p.locator(".selbar").boundingBox())!;
    assert.ok(bar.height <= 64 && bar.width <= 360, `one row: ${bar.width}x${bar.height}`); assert.ok(bar.y >= line.bottom || bar.y + bar.height <= line.top, `lines ${from} to ${to}${back ? ", backwards" : ""}: tools at ${bar.y}, line at ${line.top}`);
  }
});

test("a selection carried over pages ends where the user taps, and is saved as one highlight", async () => {
  const p = await a.open(PHONE); await openBook(p); await selectLines(p, -1, -1); const next = p.locator(".selbar button:has-text('Next page')"), before = a.store.marks(id).length, turned: number[] = [];
  for (let i = 0; i < 2; i++) { await next.click(); await p.waitForTimeout(400); turned.push(a.store.book(id).progress!.o); assert.ok((await p.locator(".selbar").boundingBox())!.height <= 48, "the new page is not covered"); }
  const target = await p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(), t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT); while (t.nextNode()) { const n = t.currentNode as Text, i = n.data.indexOf("chapter runs"); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 3); const b = r.getBoundingClientRect(); if (b.left >= f.left && b.right <= f.right) return { x: b.left + b.width / 2, y: b.top + b.height / 2, text: n.data.slice(0, i + 7) }; } throw new Error("not on this page"); });
  await p.touchscreen.tap(target.x, target.y); await p.waitForTimeout(100); await p.click(".selbar [aria-label='Highlight orange']"); await p.waitForTimeout(400);
  const marks = a.store.marks(id), m = marks.find((x) => x.color === "orange")!; assert.equal(marks.length, before + 1); assert.ok(m.o < turned[0] && turned[0] < turned[1] && turned[1] < m.e, `it covers the whole page between: ${[m.o, ...turned, m.e]}`);
  assert.ok(m.quote.endsWith(target.text), `the whole word is taken: ${m.quote.slice(-40)}`); assert.equal(m.quote, a.store.quote(id, m.s, m.o, m.e).trim()); a.store.removeMark(m.id);
  await selectLines(p, 0, 0); await next.click(); await p.click(".selbar >> text=Cancel"); await p.waitForTimeout(300); assert.equal(await p.locator(".selbar").count(), 0); assert.equal(await p.evaluate(() => CSS.highlights.has("carried")), false);
});

test("a selection goes no further than its chapter", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(); await openBook(p); await p.click("[aria-label=Dismiss]"); await p.waitForTimeout(200); await selectLines(p, 0, 0); const next = p.locator(".selbar >> text=Next page");
  await next.click(); for (let i = 0; i < 20 && await next.count(); i++) { await next.click(); await p.waitForTimeout(250); }
  assert.equal(await p.locator(".selbar").count(), 1, "on the chapter's last page only the way on is missing"); await p.keyboard.press("ArrowRight"); await p.waitForSelector("text=By noon"); await p.waitForTimeout(100); assert.equal(await p.locator(".selbar").count(), 0, "another chapter ends it");
});

test("a highlight stays on its words, and the page on its place, through every size and layout", async () => {
  const p = await a.open(); await openBook(p); await p.click("[aria-label^='Contents']"); await p.click(".toc button:has-text('Noon')"); await p.waitForTimeout(300);
  await p.click("[aria-label='Contents, bookmarks and search']"); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(250);
  const words = await p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(); return [...document.querySelectorAll(".bk p")].find((x) => { const r = x.getBoundingClientRect(); return r.left >= f.left && r.top > f.top + 20; })!.textContent!.slice(0, 16); });
  await select(p, words); await p.click(".selbar [aria-label='Highlight blue']"); assert.equal((await lit(p, "hl-blue"))[0].text, words);
  await p.waitForTimeout(300); const place = a.store.marks(id).find((m) => m.color === "blue")!;
  await p.evaluate(() => getSelection()!.removeAllRanges()); await p.click("[aria-label='Text and theme']");
  for (const step of ["css=[aria-label='Size 5']", "text=Sans", "text=Wide", "[aria-label='Size 1']", "text=Scroll", "text=Turn pages", "text=Open", "[aria-label='Size 3']", "text=Charter", "text=Normal >> nth=0", "text=Normal >> nth=1"]) { await p.click(`.panel >> ${step}`); await p.waitForTimeout(220); assert.equal((await lit(p, "hl-blue"))[0].text, words, step); }
  for (const size of [{ width: 390, height: 800 }, { width: 800, height: 600 }, DESK.viewport!]) { await p.setViewportSize(size); await p.waitForTimeout(200); }
  const start0 = a.store.book(id).progress!; await p.click(".panel [aria-label=Close]"); await p.waitForTimeout(300); assert.deepEqual(a.store.book(id).progress, start0, "changing the look is not reading"); const h = await lit(p, "hl-blue"); assert.deepEqual(h, [{ text: words, seen: true }], "still on the page being read");
  assert.equal(a.store.quote(id, place.s, place.o, place.e), words, "the server and the page count text the same way");
});

test("a link inside the book offers the way back, and the reading page is kept until you read on", async () => {
  const p = await a.open(); a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); await p.reload(); await openBook(p).catch(() => p.waitForSelector(".bk p")); await p.click("text=see the deep part"); await p.waitForSelector("text=You were on page 1");
  assert.ok(await p.locator("#b-deep").isVisible()); await p.waitForTimeout(200); assert.equal(a.store.book(id).progress!.s, 0); await p.click("text=Back to p. 1"); await p.waitForSelector("text=The pond was"); assert.equal(await p.locator(".away").count(), 0);
});

test("without a connection the book stays readable and the note is sent later", async () => {
  const p = await a.open(PHONE); await p.waitForSelector(".book"); await openBook(p); await p.waitForTimeout(1800); await p.context().setOffline(true);
  await p.touchscreen.tap(370, 300); await p.waitForTimeout(250); await p.touchscreen.tap(20, 300); await p.waitForTimeout(250);
  await select(p, "A heron stood"); await p.click(".selbar button:has-text('Note')"); await p.fill("textarea", "Seen from the phone"); await p.waitForSelector("text=Kept on this device"); await p.click("text=Done"); await p.waitForSelector(".notice:has-text('No connection')");
  assert.equal(a.store.marks(id).filter((m) => m.note).length, 0); await p.context().setOffline(false); for (let i = 0; i < 60 && !a.store.marks(id).some((m) => m.note === "Seen from the phone"); i++) await p.waitForTimeout(150);
  assert.ok(a.store.marks(id).some((m) => m.note === "Seen from the phone")); a.problems.length = 0; // Failed requests are expected here.
});

test("books can be added, searched, edited and deleted without the browser's own dialogs", async () => {
  const p = await a.open(); await p.click(".top >> text=Add books"); await p.setInputFiles("input[type=file]", [{ name: "two.epub", mimeType: "", buffer: Buffer.from(epub({ title: "Second Book" })) }, { name: "x.doc", mimeType: "", buffer: Buffer.from("nope") }]);
  await p.waitForSelector(".ups .ok"); await p.waitForSelector(".ups .bad:has-text('not supported')"); await p.fill("[aria-label=Search]", "shallows"); await p.waitForSelector("text=Inside your books"); await p.fill("[aria-label=Search]", "");
  await p.click("[aria-label='Actions for Second Book']"); await p.click("text=Edit title"); await p.fill("text=Title >> input", "Renamed"); await p.keyboard.press("Enter"); await p.waitForSelector(".bt:text('Renamed')");
  await p.click("[aria-label='Actions for Renamed']"); await p.click("text=Delete from server"); await p.click(".prompt >> text=/^Delete$/"); await p.waitForSelector(".bt:text('Renamed')", { state: "detached" }); assert.equal(a.store.list().length, 1);
  a.problems.splice(0, a.problems.length, ...a.problems.filter((x) => !x.includes("422")));
});
test("pictures inside a chapter load", async () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="; const zip = unzipSync(epub({ title: "Pictures" })), part = Object.keys(zip).find((n) => /\.xhtml$/.test(n) && strFromU8(zip[n]).includes("The pond was"))!;
  zip["O/dot.png"] = Buffer.from(png, "base64"); zip[part] = strToU8(strFromU8(zip[part]).replace(/<p/, '<p><img src="../dot.png" alt="dot"/></p><p')); const b = await a.store.add(zipSync({ mimetype: [zip.mimetype, { level: 0 }], ...Object.fromEntries(Object.entries(zip).filter(([n]) => n !== "mimetype")) }), "pictures.epub");
  const p = await a.open(); await p.click(".book:has-text('Pictures') .open"); await p.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>(".bk img"); return !!i && i.complete && i.naturalWidth === 1; }); await p.click("[aria-label='Add bookmark']"); await p.waitForTimeout(300); assert.match(a.store.marks(b.id)[0].quote, /pond/i);
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
