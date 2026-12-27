// The reader inside a stand-in for Relay, with Relay's own bridge helper (a copy of relay/public/app-bridge.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { FrameLocator, Page } from "playwright-core";
import { targetId } from "../src/shared/text.ts";
import { epub, paperPage, pdf } from "./fixtures.ts";
import { DESK, PHONE, shown, start } from "./harness.ts";

let a: Awaited<ReturnType<typeof start>>, parent: Server, origin = "", id = "", paper = "", hit: { s: number; o: number; e: number }; const EXPLAIN = "The cold layer never mixes, which is the point of the chapter.";
before(async () => {
  parent = createServer((q, r) => { const js = q.url === "/app-bridge.js"; r.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" }).end(js ? readFileSync(join(import.meta.dirname, "relay-parent/app-bridge.js")) : `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><script>
    window.got=[];let gen=0,n=0;const wait={};addEventListener('message',e=>{const d=e.data;got.push(d);if(d.context){gen=d.context.generation;window.context=d.context}if(d.type==='relay.presented')wait[d.commandId]?.(d)});
    window.present=(intent)=>new Promise(ok=>{const id='c'+n++;wait[id]=ok;frames[0].postMessage({version:2,token:'tok',type:'relay.present',commandId:id,expectedGeneration:gen,intent},'*')});</script><iframe sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${a.url}/_relay/view?token=tok&parentOrigin=${encodeURIComponent(origin)}"></iframe>`); });
  await new Promise<void>((ok) => parent.listen(0, "127.0.0.1", ok)); origin = `http://127.0.0.1:${(parent.address() as AddressInfo).port}`; a = await start([origin]);
  id = (await a.store.add(epub(), "pond.epub")).id; paper = (await a.store.add(pdf([paperPage(1), paperPage(2)]), "paper.pdf")).id; hit = a.store.search(id, "kept its cold all summer").hits[0];
});
after(async () => { await a.stop(); parent.closeAllConnections(); parent.close(); });
const enter = async (o = DESK): Promise<[Page, FrameLocator]> => { const p = await (await a.browser.newContext(o)).newPage(); p.setDefaultTimeout(6000); p.on("pageerror", (e) => a.problems.push(e.message)); await p.goto(origin); await p.waitForFunction("window.context"); return [p, p.frameLocator("iframe")]; };
const present = (p: Page, intent: unknown) => p.evaluate((i) => (window as any).present(i), intent) as Promise<{ status: string; error?: string; context: { state: Record<string, any>; selection?: string } }>;

test("no blank pages follow a passage the agent lit when the window grows", async () => {
  const [p] = await enter({ viewport: { width: 1280, height: 450 } }), end = a.store.book(id).lengths[2]; assert.equal((await present(p, { viewId: "reader", state: { bookId: id }, targetIds: [targetId({ s: 2, o: end - 40, e: end - 5 })] })).status, "applied");
  await p.setViewportSize({ width: 1280, height: 1000 }); await p.waitForTimeout(300); const book = p.frames()[1]; await book.focus(".flow"); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(300); assert.ok((await shown(book)).last > end - 10, "the last page still shows the chapter's end"); await p.context().close();
});

for (const [name, device] of [["computer", DESK], ["phone", PHONE]] as const) test(`on a ${name} the agent opens a passage, lights it and explains it, and the reading page is kept`, async () => {
  a.store.setProgress(id, { s: 0, o: 300, at: Date.now(), device: "me", deviceName: "me" }); const [p, f] = await enter(device);
  const r = await present(p, { viewId: "reader", state: { bookId: id }, targetIds: [targetId(hit)], explanation: EXPLAIN }); assert.equal(r.status, "applied", r.error); assert.equal(r.context.state.bookId, id);
  const lamp = await f.locator(".lamp i").first().boundingBox(), view = await f.locator(".flow").boundingBox(); assert.ok(lamp && view && lamp.x >= view.x - 6 && lamp.x + lamp.width <= view.x + view.width + 8, "the light is on the page"); await f.locator(`[data-relay-explanation]:has-text("${EXPLAIN}")`).waitFor();
  const note = (await f.locator("[data-relay-explanation]").boundingBox())!, line = (await f.locator(".lane").boundingBox())!; assert.ok(note.y >= line.y + line.height || note.y + note.height <= line.y || note.x >= line.x + line.width || note.x + note.width <= line.x, "the explanation leaves the sentence readable");
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/agent-${name}.png` });
  await p.waitForTimeout(300); assert.equal(a.store.book(id).progress!.o, 300, "the agent's page does not count as read"); const before = a.store.marks(id).length;
  await f.locator("text=Save as note").click(); await p.waitForTimeout(400); const saved = a.store.marks(id); assert.equal(saved.length, before + 1); assert.deepEqual([saved.at(-1)!.note, saved.at(-1)!.quote], [EXPLAIN, "kept its cold all summer"]);
  await f.locator(".away >> text=Back to p. 1").click(); await f.locator("text=The pond was").waitFor(); assert.equal(await f.locator(".lamp").count(), 0);
});

test("the agent sees the page and the selection, and the user's own move is told once", async () => {
  const [p, f] = await enter(); assert.equal((await present(p, { viewId: "reader", state: { bookId: id }, targetIds: [targetId(hit)] })).status, "applied");
  await f.locator(".bk").evaluate((b) => { const s = b.querySelector("#b-deep")!.firstChild!, r = b.ownerDocument.createRange(); r.selectNodeContents(s); const g = b.ownerDocument.getSelection()!; g.removeAllRanges(); g.addRange(r); });
  await p.waitForFunction("window.context.state.selectionTarget"); const c = await p.evaluate("window.context") as any; assert.equal(c.selection, "The deep part of the pond"); assert.match(c.state.selectionTarget, /^1:\d+-\d+$/); await f.locator(".selbar >> text=Ask").click(); await p.waitForFunction("window.got.some((m) => m.type === 'relay.ask')"); const asked = await p.evaluate("window.got.find((m) => m.type === 'relay.ask').context") as any; assert.equal(asked.selection, "The deep part of the pond"); assert.equal(asked.state.selectionTarget, c.state.selectionTarget);
});

test("the agent walks through a PDF, and wrong requests fail with a reason", async () => {
  const [p, f] = await enter(); const at = a.store.search(paper, "Right 2.30").hits[0]; const r = await present(p, { viewId: "reader", state: { bookId: paper }, targetIds: [targetId(at)] }); assert.equal(r.status, "applied", r.error); assert.equal(r.context.state.page, 2);
  const lamp = (await f.locator(".lamp").boundingBox())!, words = (await f.locator(".textLayer span:has-text('Right 2.30')").boundingBox())!; assert.ok(Math.abs(lamp.y - words.y) < 8 && Math.abs(lamp.x - words.x) < 8);
  // A part of the page, such as a table: the light covers it in every view.
  const box = await present(p, { viewId: "reader", state: { bookId: paper }, targetIds: ["1@318,600,240,60"], explanation: "Look at this part." }); assert.equal(box.status, "applied", box.error);
  await f.locator("[aria-label='Page view']").click();
  for (const view of ["Full width", "One column", "Whole page"]) { await f.locator(`.panel >> text=${view}`).first().click(); await p.waitForTimeout(350); const lit = (await f.locator(".lamp").boundingBox())!, sheet = (await f.locator(".sheet").boundingBox())!, scale = sheet.width / 612; assert.ok(Math.abs(lit.x - sheet.x - 318 * scale) < 3 && Math.abs(lit.y - sheet.y - 600 * scale) < 3 && Math.abs(lit.height - 60 * scale) < 3, `${view}: ${JSON.stringify(lit)}`); }
  await f.locator("[aria-label='Page view']").click(); await f.locator("text=Save as note").click(); await p.waitForTimeout(400); const saved = a.store.marks(paper).at(-1)!; assert.deepEqual([saved.note, saved.quote, saved.area], ["Look at this part.", "", { x: 318, y: 600, w: 240, h: 60 }]);
  await f.locator("[aria-label='Select a figure']").click(); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(700, 460, { steps: 4 }); await p.mouse.up(); await p.waitForFunction("/^1@\\d+,\\d+,\\d+,\\d+$/.test(window.context.state.selectionTarget)"); await p.keyboard.press("Escape"); await p.waitForFunction("!window.context.state.selectionTarget");
  for (const [intent, reason] of [[{ viewId: "reader", state: { bookId: "none" } }, /not in the library/], [{ viewId: "reader", state: { bookId: id }, targetIds: ["chapter 2"] }, /not a target/], [{ viewId: "reader", state: { bookId: id }, targetIds: ["99:1-5"] }, /not in this book/], [{ viewId: "shop" }, /viewId/]] as const) { const x = await present(p, intent); assert.equal(x.status, "failed"); assert.match(x.error!, reason); }
  assert.equal((await present(p, { viewId: "library" })).status, "applied"); await f.locator(".book").first().waitFor();
});
test("on a phone a passage low in the left column stays in view when Relay's bar takes its room", async () => {
  const [p, f] = await enter(PHONE), r = await present(p, { viewId: "reader", state: { bookId: paper }, targetIds: [targetId(a.store.search(paper, "Left 2.30").hits[0])], explanation: EXPLAIN }); assert.equal(r.status, "applied", r.error); await f.locator(".where >> text=Left column").waitFor(); await p.context().close();
});
test("a Relay recording tells what the user did and what failed, in fixed names only", async () => {
  const [p, f] = await enter(), told = () => p.evaluate("window.got.filter((m) => m.type === 'relay.activity')") as Promise<Record<string, string>[]>;
  const until = async (...wanted: string[]) => { for (const w of wanted) await p.waitForFunction((w) => (window as any).got.some((m: any) => m.type === "relay.activity" && [m.name, m.phase, m.code].filter(Boolean).join(" ") === w), w).catch(async () => assert.fail(`'${w}' was not told, only ${(await told()).map((m) => [m.name, m.phase, m.code].join(" ")).join(", ")}`)); };
  await present(p, { viewId: "notebook" }); assert.deepEqual(await told(), [], "nothing is told before a recording starts");
  await p.evaluate("frames[0].postMessage({version:2,token:'tok',type:'relay.recording',recording:true},'*')");
  assert.equal((await present(p, { viewId: "reader", state: { bookId: id } })).status, "applied"); await until("book.open started", "book.open succeeded", "book.render succeeded", "passage.show started", "passage.show succeeded");
  await f.locator("[aria-label='Next page']").click(); await until("page.turn succeeded");
  await f.locator("[aria-label='Contents, bookmarks and search']").click(); await f.locator(".panel >> text=Search").click(); await f.locator("[aria-label='Search in this book']").fill("kept its cold"); await f.locator(".panel .toc button").first().click(); await until("book.search succeeded", "page.jump succeeded");
  await p.route("**/api/marks/*", (r) => r.fulfill({ status: 409, json: { error: "The Pond has changed." } }), { times: 1 });
  await f.locator("#b-deep").evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); }); await f.locator(".selbar >> text=Note").click(); await until("highlight.save succeeded", "change.send failed refused");
  await f.locator("[aria-label=Note]").fill("A private thought"); await until("note.save succeeded"); await f.locator("[aria-label='Add bookmark']").first().click(); await until("bookmark.save succeeded"); await f.locator("[aria-label='Remove bookmark']").first().click(); await until("bookmark.remove succeeded");
  await f.locator("[aria-label='Back to the library']").click(); await f.locator(".tab >> text=Notebook").click(); await until("notebook.load succeeded");
  await f.locator(".tab >> text=Library").click(); await f.locator("input[type=file]").setInputFiles({ name: "broken.epub", mimeType: "", buffer: Buffer.from("not a book") }); await until("book.import failed refused"); await f.locator(".panel [aria-label=Close]").click();
  const before = a.problems.length; await p.route("**/original", () => {}); await f.locator(".book:has(.fmt) .open").click(); await f.locator("[aria-label='Back to the library']").click(); await until("book.render failed interrupted"); // Closed while the file still loads.
  await p.route("**/original", (r) => r.abort()); await f.locator(".book:has(.fmt) .open").click(); await f.locator("text=This PDF could not be opened").waitFor(); await until("book.render failed unexpected"); const raised = a.problems.splice(before).filter((m) => m !== "Loading aborted"); assert.equal(raised.length, 1, raised.join("; ")); // The closed PDF may say it was aborted; the other says it did not load.
  await p.route("**/progress", (r) => r.abort()); await f.locator("[aria-label='Back to the library']").click(); await f.locator(".book:not(:has(.fmt)) .open").first().click(); await f.locator(".bk p").first().waitFor(); await f.locator("[aria-label='Next page']").click(); await until("connection failed unreachable");
  for (const { version: _v, type: _t, token: _k, ...note } of await told()) { assert.deepEqual(Object.keys(note).filter((k) => !["name", "phase", "code"].includes(k)), []); assert.equal("code" in note, note.phase === "failed"); for (const v of Object.values(note)) assert.match(v, /^[a-z][a-z0-9._-]{0,63}$/); }
});
test("on a slow device Relay's helper may arrive before the app has started, and Relay is still told it is ready", async () => {
  const c = await a.browser.newContext(DESK); // React starts and runs its effects through message ports; holding those back lets the helper win.
  await c.addInitScript(() => { const post = MessagePort.prototype.postMessage as (this: MessagePort, m: unknown) => void; MessagePort.prototype.postMessage = function (m: unknown) { setTimeout(() => post.call(this, m), 300); }; });
  const p = await c.newPage(); p.setDefaultTimeout(6000); p.on("pageerror", (e) => a.problems.push(e.message)); await p.goto(origin); await p.frameLocator("iframe").locator(".book").first().waitFor();
  await p.waitForFunction("window.got.some((m) => m.type === 'relay.ready')"); assert.equal((await present(p, { viewId: "notebook" })).status, "applied"); await c.close();
});
test("nothing failed in the page", () => assert.deepEqual(a.problems, []));
