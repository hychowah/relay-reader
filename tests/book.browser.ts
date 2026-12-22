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
  await p.waitForSelector(".seldock button:has-text('Copy')");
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
  await select(p, "A heron stood"); await p.click(".seldock button:has-text('Note')"); await p.fill("textarea", "Seen from the phone"); await p.waitForSelector("text=Kept on this device"); await p.click("text=Done"); await p.waitForSelector(".notice:has-text('No connection')");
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
