import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { epub, paperPage, pdf } from "./fixtures.ts";
import { DESK, PHONE, start } from "./harness.ts";

let a: Awaited<ReturnType<typeof start>>, id = ""; before(async () => { a = await start(); id = (await a.store.add(pdf([paperPage(1), paperPage(2)]), "paper.pdf")).id; }); after(() => a.stop());

test("on a phone a paper opens one column at a time, in reading order", async () => {
  const p = await a.open(PHONE); await p.click(".book .open"); const where = () => p.locator(".where").innerText(); await p.waitForSelector(".where >> text=Full width"); const seen: string[] = [];
  for (let i = 0; i < 12 && !(await where()).includes("Page 2"); i++) { const w = (await where()).split("\n")[0]; if (seen.at(-1) !== w) seen.push(w); await p.keyboard.press("PageDown"); await p.waitForTimeout(420); }
  assert.deepEqual(seen, ["Full width", "Left column", "Right column"]); const box = await p.locator(".sheet").evaluate((e) => getComputedStyle(e).clipPath); assert.match(box, /inset/);
});

test("a highlight in a PDF sits on its words at every zoom and view", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(DESK); await p.click(".book .open"); await p.waitForSelector(".textLayer span"); await p.waitForTimeout(400);
  const words = await p.evaluate(() => { const s = [...document.querySelectorAll(".textLayer span")].find((x) => x.textContent!.startsWith("Right 1.3"))!; const r = document.createRange(); r.setStart(s.firstChild!, 0); r.setEnd(s.firstChild!, 18); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); return r.toString(); });
  await p.click(".selbar [aria-label='Highlight pink']"); await p.waitForTimeout(250); const m = a.store.marks(id)[0]; assert.equal(m.quote, words.trim()); assert.equal(a.store.quote(id, m.s, m.o, m.e), words); await p.evaluate(() => getSelection()!.removeAllRanges());
  const off = () => p.evaluate(() => { const s = [...document.querySelectorAll(".textLayer span")].find((x) => x.textContent!.startsWith("Right 1.3"))!; const r = document.createRange(); r.setStart(s.firstChild!, 0); r.setEnd(s.firstChild!, 18); const t = r.getBoundingClientRect(), b = document.querySelector(".pm")!.getBoundingClientRect(); return Math.max(Math.abs(t.left - b.left), Math.abs(t.right - b.right), Math.abs(t.top - b.top)); });
  await p.click("[aria-label='Page view']"); for (const v of ["Whole page", "One column", "Full width"]) { await p.click(`.panel >> text=${v}`); await p.waitForTimeout(350); assert.ok(await off() < 2, `${v}: ${await off()}`); }
  await p.mouse.move(500, 400); await p.keyboard.down("Control"); await p.mouse.wheel(0, -200); await p.keyboard.up("Control"); await p.waitForTimeout(300); assert.ok(await off() < 3, `zoomed: ${await off()}`);
});

test("a figure can be boxed, marked and noted", async () => {
  a.store.setProgress(id, { s: 0, o: 0, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(DESK); await p.click(".book .open"); await p.waitForSelector(".textLayer span"); await p.waitForTimeout(400); await p.click("[aria-label='Select a figure']"); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(700, 460, { steps: 4 }); await p.mouse.up();
  await p.click(".selbar >> text=Note"); await p.fill("textarea", "The main figure"); await p.click("text=Done"); await p.waitForTimeout(300); const m = a.store.marks(id).find((x) => x.area)!; assert.equal(m.note, "The main figure"); assert.ok(m.area!.w > 100 && await p.locator(".pm.area").count() === 1);
  await p.click("[aria-label='Back to the library']"); await p.click(".tab >> text=Notebook"); await p.click(".quote >> text=Figure"); await p.waitForSelector(".lamp"); await p.waitForTimeout(400);
  const lit = (await p.locator(".lamp").boundingBox())!, kept = (await p.locator(".pm.area").boundingBox())!; assert.ok(Math.abs(lit.x - kept.x) < 4 && Math.abs(lit.y - kept.y) < 4 && Math.abs(lit.width - kept.width) < 4, "the notebook opens the figure and lights it");
});
test("the PDF code is fetched when a PDF is opened, not with the library", async () => {
  const p = await a.open(PHONE); await p.waitForSelector(".book .open"); const code = () => p.evaluate(() => performance.getEntriesByType("resource").filter((r) => /pdf[^/]*\.m?js/i.test(r.name)).length);
  assert.equal(await code(), 0); await p.click(".book .open"); await p.waitForSelector(".textLayer span"); assert.ok(await code() > 0);
});
test("when the PDF code cannot be fetched, the library says so and stays open", async () => {
  const p = await a.open(PHONE); await p.waitForSelector(".book .open"); await p.route(/PdfPage.*\.js/, (r) => r.abort()); const before = a.problems.length;
  await p.click(".book .open"); await p.waitForSelector("text=The PDF viewer could not be loaded"); assert.ok(await p.locator(".book .open").isVisible()); a.problems.splice(before);
});
test("another book opened while the PDF code is on its way stays open", async () => {
  await a.store.add(epub(), "pond.epub"); const p = await a.open(PHONE); let send = () => {}; const held = new Promise<void>((ok) => { send = ok; }); await p.route(/PdfPage.*\.js/, async (r) => { await held; await r.continue(); });
  const asked = p.waitForRequest(/PdfPage.*\.js/); await p.click(".book:has(.fmt) .open"); await asked; await p.click(".book:has-text('The Pond') .open"); await p.waitForSelector(".bk p");
  const came = p.waitForResponse(/PdfPage.*\.js/); send(); await came; await p.waitForTimeout(300); assert.ok(await p.locator(".bk p").first().isVisible()); assert.equal(await p.locator(".pdfv").count(), 0);
});
test("a light theme stays light after a PDF is opened on a dark device", async () => {
  const p = await a.open({ ...PHONE, colorScheme: "dark" }), scheme = () => p.evaluate(() => getComputedStyle(document.documentElement).colorScheme); assert.equal(await scheme(), "light");
  await p.click(".book:has(.fmt) .open"); await p.waitForSelector(".textLayer span"); assert.equal(await scheme(), "light");
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
