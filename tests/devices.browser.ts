import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { epub } from "./fixtures.ts";
import { DESK, PHONE, start } from "./harness.ts";

let a: Awaited<ReturnType<typeof start>>, id = "", zh = ""; const LINE = "孫子曰：兵者，國之大事，死生之地，存亡之道，不可不察也。";
before(async () => { a = await start(); id = (await a.store.add(epub(), "pond.epub")).id; zh = (await a.store.add(epub({ title: "孫子兵法", language: "zh-Hant", chapters: [{ title: "始計第一", paragraphs: Array.from({ length: 60 }, (_, i) => `第${i + 1}段。${LINE.repeat(2)}`) }, { title: "作戰第二", paragraphs: [LINE] }] }), "sunzi.epub")).id; }); after(() => a.stop());

test("a note made on the computer shows on the phone, and the newer page is offered, not forced", async () => {
  const [d, m] = [await a.open(DESK), await a.open(PHONE)]; for (const p of [d, m]) { await p.click(".book:has-text('The Pond') .open"); await p.waitForSelector(".bk p"); } await d.waitForTimeout(300);
  const start = await m.locator(".where").innerText(); for (let i = 0; i < 3; i++) { await d.keyboard.press("ArrowRight"); await d.waitForTimeout(150); }
  await m.waitForSelector(".notice:has-text('You read to page')"); assert.equal(await m.locator(".where").innerText(), start, "the phone did not jump by itself"); await m.click("text=Go there");
  await d.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(), x = [...document.querySelectorAll(".bk p")].find((x) => x.getBoundingClientRect().left >= f.left && x.getBoundingClientRect().top > f.top)!, r = document.createRange(); r.setStart(x.firstChild!, 0); r.setEnd(x.firstChild!, 12); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
  await d.click(".selbar [aria-label='Highlight orange']"); await m.waitForFunction(() => CSS.highlights.has("hl-orange"));
});

test("a Chinese book reads downwards from the right, and a highlight keeps its words in both layouts and scripts", async () => {
  const p = await a.open(DESK); await p.click(".book:has-text('孫子') .open"); await p.waitForSelector(".bk p"); await p.click("[aria-label='Text and theme']"); await p.click(".panel >> text=直排"); await p.click(".panel [aria-label=Close]"); await p.waitForTimeout(400);
  const at = () => p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(); return [...document.querySelectorAll(".bk p")].flatMap((x) => { const b = x.getBoundingClientRect(); return b.right <= f.right + 2 && b.left >= f.left - 2 && b.top >= f.top - 2 && b.bottom <= f.bottom + 2 ? [{ t: x.textContent!.split("。")[0], x: b.left }] : []; }); });
  const pitch = await p.evaluate(() => { const t = [...document.querySelectorAll(".bk p")][0].firstChild!, r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 14); return r.getBoundingClientRect().height / 10 / parseFloat(getComputedStyle(t.parentElement!).fontSize); }); assert.ok(pitch > 0.95, `characters stand apart: ${pitch}`);
  const first = await at(); assert.ok(first.length > 2 && first[0].x > first[1].x, "the second paragraph stands left of the first"); await p.keyboard.press("ArrowLeft"); await p.waitForTimeout(350); const second = await at(); assert.ok(second.length && !first.some((x) => x.t === second[0].t), "the left arrow turns forward");
  await p.keyboard.press("ArrowRight"); await p.waitForTimeout(350); assert.deepEqual((await at()).map((x) => x.t), first.map((x) => x.t), "and the right arrow back to the same page");
  await p.evaluate(() => { const t = document.querySelector(".bk p")!.firstChild!, r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 10); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); }); await p.click(".selbar [aria-label='Highlight yellow']"); await p.waitForTimeout(300); const m = a.store.marks(zh)[0]; assert.equal(m.quote, a.store.quote(zh, m.s, m.o, m.e)); await p.evaluate(() => getSelection()!.removeAllRanges());
  const lit = () => p.evaluate(() => [...CSS.highlights.get("hl-yellow")!].map((r) => r.toString()).join()); await p.click("[aria-label='Text and theme']"); await p.click(".panel >> text=简"); await p.waitForFunction(() => document.querySelector(".bk")!.textContent!.includes("国之大事")); assert.equal([...await lit()].length, 6);
  await p.click(".panel >> text=Across"); await p.waitForTimeout(300); assert.equal([...await lit()].length, 6); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/zh.png` });
});
test("a phone's handle held at the end of the page turns it, across and downwards", async () => {
  const p = await a.open(PHONE); await p.click(".book:has-text('孫子') .open"); await p.waitForSelector(".bk p");
  for (const way of ["Across", "直排"]) {
    a.store.setProgress(zh, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); await p.reload(); await p.waitForSelector(".bk p"); await p.click("[aria-label=Dismiss]"); await p.touchscreen.tap(195, 420); await p.click(".thumb >> text=Text"); await p.click(`.panel >> text=${way}`); await p.click(".panel [aria-label=Close]"); await p.waitForTimeout(300); assert.equal(a.store.book(zh).progress!.o, 0);
    // The phone's handles send no pointer events, only changes of the selection; so does a selection set by script.
    await p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(), t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT); let first: [Node, number] | null = null, last: [Node, number] | null = null; while (t.nextNode()) for (let i = 0, n = t.currentNode as Text; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); if (b.width < 2 || b.height < 2 || b.left < f.left - 1 || b.right > f.right + 1 || b.top < f.top - 1 || b.bottom > f.bottom + 1) continue; first ??= [n, i]; last = [n, i + 1]; } getSelection()!.setBaseAndExtent(...first!, ...last!); });
    await p.waitForTimeout(1200); assert.ok(a.store.book(zh).progress!.o > 0, `${way}: the page turned`); assert.ok(await p.evaluate(() => getSelection()!.toString().startsWith("始計第一") || getSelection()!.toString().startsWith("第1段")), "the selection is kept");
  }
  await p.close();
});
test("on a phone, opening the bars does not move the text", async () => {
  const p = await a.open(PHONE); await p.click(".book:has-text('The Pond') .open"); await p.waitForSelector(".bk p"); await p.waitForTimeout(400); const seen = () => p.evaluate(() => { const b = document.querySelector(".flow")!.getBoundingClientRect(); return [b.top, b.height, document.querySelector(".bk")!.getBoundingClientRect().left]; });
  const before = await seen(); await p.touchscreen.tap(195, 420); await p.waitForSelector(".reader.bars"); await p.waitForTimeout(250); assert.deepEqual(await seen(), before); assert.ok(await p.locator(".thumb button:has-text('Notes')").isVisible() && await p.locator(".strip").isVisible()); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/bars.png` });
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
