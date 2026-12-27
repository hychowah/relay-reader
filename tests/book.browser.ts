import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Page } from "playwright-core";
import { epub } from "./fixtures.ts";
import { DESK, PHONE, shown, start } from "./harness.ts";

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
  await p.close(); // The last selection rests at the page's end, which would turn the page during the next test.
});

/** Where a character of the page shown is, counted from the page's first, or its last with -1. */
const charAt = (p: Page, at: number) => p.evaluate((at) => { const f = document.querySelector(".flow")!.getBoundingClientRect(), t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT), seen: { x: number; right: number; y: number }[] = []; while (t.nextNode()) for (let i = 0, n = t.currentNode as Text; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); if (b.width > 2 && b.left >= f.left - 1 && b.right <= f.right + 1) seen.push({ x: b.left + 1, right: b.right, y: b.top + b.height / 2 }); } return seen.at(at)!; }, at);
for (const [name, device, past] of [["computer", DESK, 0], ["phone, and dragged below the page", PHONE, 70]] as const) test(`a selection held at the end of the page turns it and goes on, and is saved as one highlight: ${name}`, async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(device); await openBook(p); await p.click("[aria-label=Dismiss]"); await p.waitForTimeout(200); const read = () => a.store.book(id).progress!.o;
  const from = await charAt(p, -300), end = await charAt(p, -1), before = a.store.marks(id).length; await p.mouse.move(from.x, from.y); await p.mouse.down();
  await p.mouse.move(end.right - 120, end.y, { steps: 4 }); await p.waitForTimeout(1000); assert.equal(read(), 0, "resting before the page's end does not turn it");
  await p.mouse.move(end.right + 8, end.y + past, { steps: 4 }); await p.waitForTimeout(1100); const second = read(); assert.ok(second > 0, "the page turned"); await p.mouse.move(end.right + 6, end.y + past); await p.waitForTimeout(1000); assert.equal(read(), second, "it turns once, not on and on");
  const to = await charAt(p, 200); await p.mouse.move(to.x, to.y, { steps: 6 }); await p.mouse.up(); await p.click(".selbar [aria-label='Highlight orange']"); await p.waitForTimeout(400);
  const marks = a.store.marks(id), m = marks.find((x) => x.color === "orange")!; assert.equal(marks.length, before + 1); assert.ok(m.o < second - 250 && m.e > second + 150 && m.e < second + 250, `from the first page into the second: ${[m.o, second, m.e]}`); const words = (s: string) => s.replace(/\s/g, ""); assert.equal(words(m.quote), words(a.store.quote(id, m.s, m.o, m.e))); a.store.removeMark(m.id); await p.close();
});

test("a finished selection, and one on the chapter's last page, does not turn the page", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(); await openBook(p); await p.click("[aria-label=Dismiss]"); await p.waitForTimeout(200); const page = () => p.evaluate(() => [document.querySelector(".bk h2")!.textContent, document.querySelector(".flow")!.scrollLeft]);
  const drag = async () => { const from = await charAt(p, -100), end = await charAt(p, -1); await p.mouse.move(from.x, from.y); await p.mouse.down(); await p.mouse.move(end.right + 8, end.y, { steps: 4 }); }; const first = await page();
  await drag(); await p.mouse.up(); await p.waitForTimeout(1000); assert.deepEqual(await page(), first, "the button was let go"); await p.keyboard.press("Escape");
  const onLast = () => p.evaluate(() => { const f = document.querySelector(".flow")!; return f.scrollLeft + f.clientWidth * 1.5 > f.scrollWidth; }); for (let i = 0; i < 20 && !await onLast(); i++) { await p.keyboard.press("ArrowRight"); await p.waitForTimeout(200); }
  const last = await page(); assert.notDeepEqual(last, first); await drag(); await p.waitForTimeout(1000); assert.deepEqual(await page(), last, "a highlight cannot go into the next chapter"); await p.mouse.up();
});

test("the first page turned while a bar shows goes on from the last word, and stays there when the bar goes", async () => {
  const swipe = (p: Page) => p.evaluate(() => { const el = document.querySelector(".flow")!, send = (type: string, x: number) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: 400 }); el.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === "touchend" ? [] : [t], changedTouches: [t] })); }; send("touchstart", 300); send("touchend", 100); });
  for (const [way, device, bar, turn] of [
    ["key", DESK, ".notice", (p: Page) => p.keyboard.press("ArrowRight")], ["tap", PHONE, ".notice", (p: Page) => p.touchscreen.tap(370, 400)], ["swipe", PHONE, ".notice", swipe], ["hold", PHONE, ".notice", (p: Page) => selectLines(p, -1, -1)], ["way back", PHONE, ".away", (p: Page) => p.touchscreen.tap(370, 400)],
  ] as const) {
    a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(device); await openBook(p); if (bar === ".away") await p.click("text=see the deep part"); await p.waitForSelector(bar); await p.waitForTimeout(300); const before = await shown(p);
    await turn(p); await p.waitForSelector(bar, { state: "detached" }); await p.waitForTimeout(300); const now = await shown(p); assert.ok(now.first > before.last && now.first <= before.last + 3, `${way}: ${before.last}, then ${now.first}`);
    const saved = a.store.book(id).progress!; assert.ok(saved.o > before.last && saved.o <= now.first, `${way}: saved ${saved.o}, shown from ${now.first}`);
    const height = () => p.evaluate(() => document.querySelector(".flow")!.clientHeight), kept = await height(); if (way === "key") for (const key of ["ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight"]) { await p.keyboard.press(key); await p.waitForTimeout(120); assert.equal(await height(), kept, "the page keeps its size, also where that is no whole number"); } await p.close();
  }
});

test("two quick turns while a bar shows move two pages", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(PHONE); await openBook(p); await p.waitForSelector(".notice"); const one = await shown(p);
  // The second comes when the bar is gone but the browser has not yet told of the new size.
  await p.evaluate(async () => { for (let i = 0; i < 2; i++) { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); for (let k = 0; k < 50; k++) await Promise.resolve(); } });
  await p.waitForTimeout(300); const three = await shown(p), saved = a.store.book(id).progress!.o; await p.keyboard.press("ArrowLeft"); await p.waitForTimeout(300); const two = await shown(p);
  for (const [x, y] of [[one, two], [two, three]]) assert.ok(y.first > x.last && y.first <= x.last + 3, `${x.last}, then ${y.first}`); assert.ok(Math.abs(saved - three.first) <= 1, `saved ${saved}, shown from ${three.first}`); await p.close();
});

test("the decode turn, picked on a phone, uncovers the next page from the right and leaves its text alone", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(PHONE); await openBook(p);
  await p.touchscreen.tap(195, 400); await p.click(".thumb >> text=Text"); await Promise.all([p.waitForSelector(".decode", { state: "attached" }), p.click("text=Decode")]); await p.reload(); await p.waitForSelector(".bk p"); await p.waitForTimeout(250); const before = await shown(p), text = () => p.evaluate(() => document.querySelector(".bk")!.textContent), words = await text();
  await p.keyboard.press("ArrowRight"); const half = await p.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>(".decode")!, clock = c.getAnimations()[0]; clock.pause(); clock.currentTime = Number(clock.effect!.getComputedTiming().endTime) / 2; await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const covered = (x: number, y: number) => c.getContext("2d")!.getImageData(x, y, 1, 1).data[3] > 0; // Squares have two shades on the paper, give or take a rounding. Smooth letters have many.
    const middle = c.getContext("2d")!.getImageData(c.width * 0.45, c.height * 0.45, c.width * 0.1, c.height * 0.1).data, reds = [...middle].filter((v, i) => i % 4 === 0 && v < 240), two = reds.filter((v) => Math.abs(v - 0x19) < 8 || Math.abs(v - 0x94) < 8);
    return { left: covered(0, 0), squares: two.length > 0.9 * reds.length && two.length > 0, right: covered(c.width - 1, c.height - 1) };
  });
  assert.deepEqual(half, { left: true, squares: true, right: false }); assert.equal(await text(), words); const now = await shown(p); assert.ok(now.first > before.last && now.first <= before.last + 3, `${before.last}, then ${now.first}`);
  await p.evaluate(() => document.querySelector(".decode")!.getAnimations()[0].finish()); await p.waitForSelector(".decode", { state: "detached" }); await p.close();
});

test("the decode wave starts where the next page comes from: the right, the left when turning back, and the other way round in text that runs down", async () => {
  const book = (await a.store.add(epub({ title: "池塘", language: "zh-TW", chapters: [{ title: "一", paragraphs: Array.from({ length: 60 }, () => "池塘在黎明時分十分安靜，蒼鷺站在淺水中。".repeat(6)) }] }), "zh.epub")).id;
  for (const [vertical, forward, back] of [[false, "right", "left"], [true, "left", "right"]] as const) {
    const p = await a.open(); await p.evaluate(([book, vertical]) => localStorage.setItem("reader.look", JSON.stringify({ turn: "decode", vertical: { [book as string]: vertical } })), [book, vertical]); await p.reload(); await p.click(".book:has-text('池塘') .open"); await p.waitForSelector(".bk p"); await p.waitForTimeout(250);
    assert.equal(await p.locator(".bk.vertical").count(), vertical ? 1 : 0); const uncovered = (key: string) => p.evaluate(async (key) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); const c = document.querySelector<HTMLCanvasElement>(".decode")!, clock = c.getAnimations()[0]; clock.pause(); clock.currentTime = Number(clock.effect!.getComputedTiming().endTime) / 2; await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const clear = (x: number) => [0, c.height - 1].every((y) => c.getContext("2d")!.getImageData(x, y, 1, 1).data[3] === 0), sides = [clear(0) && "left", clear(c.width - 1) && "right"].filter(Boolean).join(); clock.finish(); return sides;
    }, key);
    assert.equal(await uncovered("PageDown"), forward); assert.equal(await uncovered("PageUp"), back); await p.close();
  }
  await a.store.remove(book);
});

test("a decode turn starts from the page as it was, with its highlights and its hyphenated words", async () => {
  const words = "Nobody understood the extraordinary circumstances surrounding the disappearance. ", book = (await a.store.add(epub({ title: "Hyphens", chapters: [{ title: "One", paragraphs: Array.from({ length: 40 }, () => words.repeat(4)) }] }), "hyphens.epub")).id;
  const p = await a.open(); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ turn: "decode" }))); await p.reload(); await p.click(".book:has-text('Hyphens') .open"); await p.waitForSelector(".bk p"); await select(p, "understood the extraordinary"); await p.click("[aria-label='Highlight yellow']"); await p.waitForFunction(() => CSS.highlights.has("hl-yellow")); await p.waitForTimeout(250);
  assert.ok(await p.evaluate(() => { const n = document.querySelector(".bk p")!.firstChild as Text, r = document.createRange(); return [...n.data].some((c, i) => { r.setStart(n, i); r.setEnd(n, i + 1); return c.trim() && r.getClientRects().length > 1; }); }), "the browser hyphenates a word");
  /** The page in blocks of about a letter, so that only a letter or a colour out of place shows. */
  const blocks = async () => { const image = await loadImage(await p.locator(".flow").screenshot()), c = createCanvas(Math.round(image.width / 10), Math.round(image.height / 10)), pen = c.getContext("2d"); pen.imageSmoothingQuality = "high"; pen.drawImage(image, 0, 0, c.width, c.height); return pen.getImageData(0, 0, c.width, c.height).data; };
  const before = await blocks(); await p.evaluate(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); const clock = document.querySelector(".decode")!.getAnimations()[0]; clock.pause(); clock.currentTime = 0; await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); });
  const after = await blocks(), most = before.reduce((m, v, i) => Math.max(m, Math.abs(v - after[i])), 0); assert.ok(most < 40, `a block differs by ${most}`); await p.close(); await a.store.remove(book);
});

test("the page turns and its place is saved whatever goes wrong in the decode turn", async () => {
  // A browser lets no page read back a canvas on which such a picture was drawn.
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><foreignObject width="100" height="60"><p xmlns="http://www.w3.org/1999/xhtml">x</p></foreignObject></svg>', book = (await a.store.add(epub({ title: "Faulty", chapters: [{ title: "One", paragraphs: ['<img src="../p.svg" alt=""/>', ...Array.from({ length: 60 }, (_, i) => `Line ${i} of the pond, where the water stood still. `.repeat(4))] }], extra: { "O/p.svg": picture } }), "faulty.epub")).id;
  const p = await a.open(); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ turn: "decode" }))); await p.reload(); await p.click(".book:has-text('Faulty') .open"); await p.waitForFunction(() => document.querySelector<HTMLImageElement>(".bk img")?.naturalWidth); await p.waitForTimeout(250); let before = await shown(p);
  for (const fault of ["a picture that cannot be read", "an error at the start", "an error on the way"]) {
    const covers = await p.evaluate(async (fault) => {
      const canvas = HTMLCanvasElement.prototype, pen = CanvasRenderingContext2D.prototype, { getContext } = canvas, { drawImage } = pen, fail = () => { throw new Error("test"); };
      if (fault === "an error at the start") canvas.getContext = fail; document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); const covered = document.querySelectorAll(".decode").length; if (fault === "an error on the way") pen.drawImage = fail;
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); canvas.getContext = getContext; pen.drawImage = drawImage; return [covered, document.querySelectorAll(".decode").length];
    }, fault);
    assert.deepEqual(covers, [fault === "an error on the way" ? 1 : 0, 0], `${fault}: no cover stays`); await p.waitForTimeout(700); const now = await shown(p), saved = a.store.book(book).progress?.o ?? 0;
    assert.ok(now.first > before.last && now.first <= before.last + 3, `${fault}: ${before.last}, then ${now.first}`); assert.ok(Math.abs(saved - now.first) <= 1, `${fault}: saved ${saved}, shown from ${now.first}`); before = now;
  }
  await p.close(); await a.store.remove(book);
});

test("a second decode turn takes over from the first, and with less motion there is none", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ turn: "decode" }))); await p.reload(); await openBook(p); const step = () => p.evaluate(() => document.querySelector(".flow")!.scrollLeft);
  const turn = (n: number) => p.evaluate(async (n) => { for (let i = 0; i < n; i++) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); await Promise.resolve(); return document.querySelectorAll(".decode").length; }, n);
  assert.equal(await turn(1), 1); const one = await step(); await p.keyboard.press("ArrowLeft"); assert.equal(await turn(2), 1); assert.equal(await step(), one * 2);
  await p.emulateMedia({ reducedMotion: "reduce" }); await p.keyboard.press("ArrowLeft"); assert.equal(await p.locator(".decode").count(), 0); assert.equal(await step(), one); await p.close();
});

test("a decode turn runs into the next chapter, and ends when a link or a new window size moves the page", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(); await p.evaluate(() => localStorage.setItem("reader.look", JSON.stringify({ turn: "decode" }))); await p.reload(); await openBook(p); await p.click('[aria-label="Dismiss"]');
  /** Turns the page and holds the effect, so it cannot end by itself. */
  const hold = async (key: string) => { await p.keyboard.press(key); await p.waitForFunction(() => { const clock = document.querySelector(".decode")?.getAnimations()[0]; if (clock?.playState !== "running") return false; clock.pause(); return true; }); };
  await hold("ArrowRight"); await hold("ArrowLeft");
  await p.evaluate(() => { const w = window as unknown as { bar: boolean }; new MutationObserver((_, o) => { if (!document.querySelector(".decode")) { w.bar = !!document.querySelector(".away"); o.disconnect(); } }).observe(document.querySelector(".flow")!, { childList: true }); });
  await p.click("text=see the deep part"); await p.waitForSelector(".away"); assert.equal(await p.locator(".decode").count(), 0); assert.equal(await p.evaluate(() => (window as unknown as { bar: boolean }).bar), false, "it ends with the jump, before the way-back bar takes room");
  await p.keyboard.press("ArrowLeft"); await p.waitForSelector(".away", { state: "detached" }); const chapter = () => p.textContent(".bk h2");
  for (let i = 0; i < 6 && await chapter() !== "Evening"; i++) await hold("ArrowRight"); assert.equal(await chapter(), "Evening"); assert.equal(await p.locator(".decode").count(), 1);
  await p.setViewportSize({ width: 1100, height: 700 }); await p.waitForSelector(".decode", { state: "detached" }); await p.close();
});

test("no page cuts the text at its edge, however far into a chapter, where the width is no whole number", async () => {
  const long = await a.store.add(epub({ title: "Long", chapters: [{ title: "One", paragraphs: Array.from({ length: 90 }, (_, i) => `Line ${i} of the pond, where the water stood still. `.repeat(8)) }] }), "long.epub");
  for (const [name, device] of [["phone", PHONE], ["computer, two columns", DESK]] as const) for (const part of [0.43, 0.57]) {
    const p = await a.open(device); await p.addStyleTag({ content: `.flow { max-width: ${device === PHONE ? 340 + part : 1000 + part}px !important; }` }); await p.click(".book:has-text('Long') .open"); await p.waitForSelector(".bk p"); await p.waitForTimeout(250);
    for (let i = 0; i < 12; i++) { await p.keyboard.press("ArrowRight"); await p.waitForTimeout(40); } await p.waitForTimeout(250);
    const { page, off } = await p.evaluate(() => { const el = document.querySelector(".flow")!, f = el.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(document.querySelector(".bk")!); const left = Math.min(...[...r.getClientRects()].map((b) => b.left).filter((x) => x > f.left - 30 && x < f.right)); return { page: Math.round(el.scrollLeft / el.clientWidth), off: left - f.left }; });
    assert.ok(page >= 10, `${name}: far into the chapter, ${page}`); assert.ok(Math.abs(off) < 1, `${name}, ${part}: the text stands ${off}px off its place`); await p.close();
  }
  await a.store.remove(long.id);
});

test("a last spread of one column starts on the left and leaves the right side empty, however it is reached", async () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i} of the pond, where the water stood still. `.repeat(4)), half = (await a.store.add(epub({ title: "Half", chapters: [{ title: "One", paragraphs: [...lines(17), '<span id="end">The last words.</span>'] }, { title: "Two", paragraphs: ['<a href="c0.xhtml#end">Back to the end</a>'] }] }), "half.epub")).id;
  const p = await a.open(); a.store.setProgress(half, { s: 0, o: a.store.book(half).lengths[0] - 30, at: Date.now(), device: "t", deviceName: "t" }); await p.click(".book:has-text('Half') .open"); await p.waitForSelector(".bk p"); await p.click("[aria-label=Dismiss]"); await p.waitForTimeout(300);
  const edges = () => p.evaluate(() => { const f = document.querySelector(".flow")!.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(document.querySelector(".bk")!); const seen = [...r.getClientRects()].filter((b) => b.width > 2 && b.right > f.left + 2 && b.left < f.right - 2); return [Math.round(Math.min(...seen.map((b) => b.left)) - f.left), Math.max(...seen.map((b) => b.right)) < f.left + f.width / 2]; });
  const press = async (key: string) => { await p.keyboard.press(key); await p.waitForTimeout(300); }; const last = await shown(p); await press("ArrowLeft"); const before = await shown(p); assert.ok(last.first > before.last && last.first <= before.last + 3, `saved place: ${before.last}, then ${last.first}`);
  for (const [way, go] of [["turning on", () => press("ArrowRight")], ["turning back", async () => { await press("ArrowRight"); await press("ArrowLeft"); }], ["another window size and back", async () => { await p.setViewportSize({ width: 1000, height: 700 }); await p.waitForTimeout(200); await p.setViewportSize(DESK.viewport!); await p.waitForTimeout(300); }], ["a link", async () => { await press("ArrowRight"); await p.click("text=Back to the end"); await p.waitForSelector(".away"); await p.waitForTimeout(300); }]] as const) {
    await go(); assert.deepEqual(await edges(), [0, true], `${way}: from the left edge, and nothing on the right`); if (way !== "a link") assert.equal((await shown(p)).first, last.first, way); // The way-back bar makes the page shorter.
  }
  await p.close(); await a.store.remove(half);
});

test("wide tables keep their highlights and the book's styles when they get boxes and lose them, and add no blank pages", async () => {
  const table = `</p><div class="t"><table><tr>${Array.from({ length: 7 }, (_, i) => `<td>cellword${i + 1}</td>`).join("")}</tr></table></div><p>`, wide = (await a.store.add(epub({ title: "Wide", chapters: [{ title: "One", paragraphs: [...Array.from({ length: 60 }, (_, i) => `Line ${i} of the pond, where the water stood still. `.repeat(3)), table.slice(0, -3) + table.slice(4), "The last words."] }, { title: "Two", paragraphs: ["Next chapter."] }], extra: { "O/s.css": ".t > table { font-style: italic }" } }), "wide.epub")).id;
  const o = a.store.search(wide, "cellword2").hits[0]; a.store.putMark("wide-mark-1", { bookId: wide, kind: "highlight", color: "pink", s: o.s, o: o.o, e: o.e, quote: "cellword2", note: "", noteRev: 0, area: null });
  const p = await a.open({ viewport: { width: 940, height: 500 } }); a.store.setProgress(wide, { s: 0, o: o.o, at: Date.now(), device: "t", deviceName: "t" }); await p.click(".book:has-text('Wide') .open"); await p.waitForSelector(".bk td"); await p.waitForTimeout(400); assert.equal(await p.locator(".pan").count(), 0); assert.equal((await lit(p, "hl-pink"))[0].text, "cellword2");
  for (const size of [{ width: 1280, height: 420 }, { width: 1280, height: 1000 }]) { await p.setViewportSize(size); await p.waitForTimeout(400); assert.equal(await p.locator(".pan").count(), 2); assert.equal((await lit(p, "hl-pink"))[0].text, "cellword2"); }
  const size = p.viewportSize()!; await p.setViewportSize({ width: 940, height: 500 }); await p.waitForTimeout(400); assert.deepEqual([await p.locator(".pan").count(), await p.locator(".bk table").first().evaluate((t) => getComputedStyle(t).fontStyle), (await lit(p, "hl-pink"))[0].text], [0, "italic", "cellword2"]); await p.setViewportSize(size); await p.waitForTimeout(400);
  await p.keyboard.press("PageDown"); await p.waitForTimeout(400); if (!await p.locator("text=Next chapter.").count()) { await p.keyboard.press("PageDown"); await p.waitForTimeout(400); } assert.equal(await p.locator("text=Next chapter.").count(), 1); await p.close(); await a.store.remove(wide);
});

test("a table larger than the page keeps its place and the selection in it when the page changes its size", async () => {
  const rows = Array.from({ length: 70 }, (_, r) => `<tr>${Array.from({ length: 8 }, (_, i) => `<td>row${r}cell${i}</td>`).join("")}</tr>`).join(""), tall = (await a.store.add(epub({ title: "Tall", chapters: [{ title: "One", paragraphs: ["Before.", `</p><table>${rows}</table><p>`, "After."] }] }), "tall.epub")).id;
  const p = await a.open({ viewport: { width: 700, height: 700 } }); await p.click(".book:has-text('Tall') .open"); await p.waitForSelector(".pan"); await p.keyboard.press("Control+f"); await p.fill(".panel input", "row55cell6"); await p.click(".panel li button:has(mark)"); await p.waitForTimeout(900); const at = () => p.locator(".pan").evaluate((e) => [e.scrollLeft, e.scrollTop].map(Math.round)), [x, y] = await at(); assert.ok(x > 0 && y > 0);
  await select(p, "row55cell6"); await p.setViewportSize({ width: 700, height: 640 }); await p.waitForTimeout(400); assert.deepEqual(await at(), [x, y]); assert.equal(await p.evaluate(() => getSelection()!.toString()), "row55cell6"); await p.close(); await a.store.remove(tall);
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

test("a jump that fails moves nobody: the way back still leads to the page that was read", async () => {
  const p = await a.open(); a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); await p.route("**/sections/2*", (r) => r.abort()); await p.reload(); await openBook(p).catch(() => p.waitForSelector(".bk p")); await p.click("[aria-label='Contents, bookmarks and search']"); const before = a.problems.length;
  await p.click(".toc button:has-text('Evening')"); await p.waitForTimeout(400); a.problems.splice(before); await p.click(".toc button:has-text('Noon')"); await p.waitForSelector("text=You were on page 1."); await p.click("text=Back to p. 1"); await p.waitForSelector("text=The pond was"); await p.close();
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
