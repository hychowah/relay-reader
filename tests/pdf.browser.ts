import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { paperPage, pdf } from "./fixtures.ts";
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
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
