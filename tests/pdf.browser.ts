import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openPdf } from "../src/server/pdf.ts";
import { build } from "../src/server/transcript/build.ts";
import { blocksOf } from "../src/server/transcript/marker.ts";
import { epub, marked, paperPage, pdf } from "./fixtures.ts";
import { DESK, PHONE, start } from "./harness.ts";

let a: Awaited<ReturnType<typeof start>>, id = ""; before(async () => { a = await start([], "/no/tools/here"); id = (await a.store.add(pdf([paperPage(1), paperPage(2)]), "paper.pdf")).id; }); after(() => a.stop());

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

test("scrolling down a page and back up is reading at its top again, and a jump by itself is not reading", async () => {
  const at = { s: 0, o: a.store.search(id, "Left 1.30").hits[0].o }; a.store.setProgress(id, { ...at, at: Date.now(), device: "t", deviceName: "t" }); const p = await a.open(DESK); await p.click(".book .open"); await p.waitForSelector(".textLayer span"); await p.waitForTimeout(500); assert.equal(a.store.book(id).progress!.o, at.o);
  const to = async (top: number) => { await p.evaluate((top) => { document.querySelector(".pdfhost")!.scrollTop = top; }, top); await p.waitForTimeout(500); return a.store.book(id).progress!; }; await p.keyboard.press("PageDown"); await p.waitForTimeout(500); while (a.store.book(id).progress!.s === 0) { await p.keyboard.press("PageDown"); await p.waitForTimeout(500); } assert.ok((await to(300)).o > 0); const { s, o } = await to(0); assert.deepEqual([s, o], [1, 0]); await p.close();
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
test("a PDF can be prepared for Relay, and a number to check opens on its page", async () => {
  const p = await a.open(PHONE), menu = async (item: string) => { await p.click(".book:has(.fmt) .dots"); await p.click(`.menu li >> text=${item}`); };
  await menu("Prepare for Relay"); await p.waitForSelector(".prompt >> text=by itself at night"); await p.click(".prompt >> text=Prepare >> nth=-1"); await p.waitForSelector(".book >> text=Could not be prepared"); await menu("Prepare for Relay"); await p.waitForSelector(".prompt >> text=Pages 1 to 2 could not be read."); await p.click("text=Not now");
  const bytes = pdf([[{ x: 60, y: 100, text: "Wear limits" }], [{ x: 60, y: 100, text: "100 4 6.9" }]]), other = await a.store.add(bytes, "wear.pdf"), file = await openPdf(bytes); a.transcripts.save(other.id, build(blocksOf(marked([[1, "TableGroup", [50, 60, 300, 110], "<p>Table 2.1 Wear</p><table><tr><td>100</td><td>4</td><td>7.9</td></tr></table>"]]), 0), [await file.page(0), await file.page(1)], [])); await file.close();
  await p.reload(); const label = p.locator(".book:has-text('wear') .fmt"); await label.waitFor(); assert.deepEqual([await label.innerText(), await p.locator(".book:has-text('A Study') .fmt").innerText()], ["PDF · Text", "PDF"]); assert.ok(await label.evaluate((e) => e.getBoundingClientRect().height < 24), "the label stays on one line"); await p.click(".book:has-text('wear') .dots"); await p.click(".menu li >> text=Numbers to check (1)"); await p.click(".panel .toc button:has-text('Table 2.1')"); await p.waitForSelector(".lamp"); assert.match(await p.locator(".where").innerText(), /Page 2/);
});
test("a page of a long PDF shows before the rest of the file has come", async () => {
  const bytes = pdf([paperPage(8), [{ x: 54, y: 100, text: "cold ".repeat(200_000) }], paperPage(9)]), long = (await a.store.add(bytes, "long.pdf")).id, p = await a.open(PHONE), net = await p.context().newCDPSession(p); let file = "", came = 0;
  net.on("Network.requestWillBeSent", (e) => { if (e.request.url.endsWith(`${long}/original`)) file += ` ${e.requestId} `; }); net.on("Network.dataReceived", (e) => { if (file.includes(` ${e.requestId} `)) came += e.dataLength; });
  await net.send("Network.enable"); await net.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 400_000, uploadThroughput: 400_000 });
  await p.click(`.book:has([src*="${long}"]) .open`); await p.waitForSelector(".textLayer span"); assert.ok(came > 0 && came < bytes.length / 2, `${came} of ${bytes.length} bytes came first`); await p.close();
});
test("a part of a PDF that was lost on its way is asked for again, and the rest of the file follows", async () => {
  const bytes = pdf([paperPage(5), paperPage(7), [{ x: 54, y: 100, text: "deep ".repeat(100_000) }], paperPage(6)]), id = (await a.store.add(bytes, "lost.pdf")).id, before = a.problems.length, p = await a.open(PHONE); let lost = 0, came = 0; p.on("response", (r) => { if (r.url().endsWith(`${id}/original`)) came += Number(r.headers()["content-length"]); });
  await p.route("**/original", (r) => Number(/=(\d+)/.exec(r.request().headers().range ?? "")?.[1]) > 0 && !lost++ ? r.abort() : r.continue()); // The first after the start of the file: its end, with the table of where everything is.
  await p.click(`.book:has([src*="${id}"]) .open`); await p.waitForSelector(".textLayer span"); assert.ok(lost > 1); for (let i = 0; i < 40 && came < bytes.length; i++) await p.waitForTimeout(50); assert.equal(came, bytes.length); assert.match(a.problems.splice(before).join(), /^[^,]*ERR_FAILED$/); await p.close();
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
