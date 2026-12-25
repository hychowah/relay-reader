// Starts the reader on a fresh library and opens it in headless Chromium.
import { serve } from "@hono/node-server";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Frame, type Page } from "playwright-core";
import { createApp } from "../src/server/app.ts";
import { Store } from "../src/server/store.ts";
import { TranscriptQueue } from "../src/server/transcript/queue.ts";
import { Transcripts } from "../src/server/transcript/transcripts.ts";

export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 7 Pro) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36" };
export const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };
export async function start(relayOrigins: string[] = [], tools?: string) {
  const dir = mkdtempSync(join(tmpdir(), "reader-browser-")), store = new Store(dir), transcripts = new Transcripts(dir), queue = new TranscriptQueue(store, transcripts, tools), app = createApp({ store, transcripts, queue, clientDir: resolve(import.meta.dirname, "../build/client"), relayOrigins });
  const server = await new Promise<ReturnType<typeof serve>>((ok) => { const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => ok(s)); }); const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; const browser: Browser = await chromium.launch(); const problems: string[] = [];
  return {
    store, transcripts, url, browser, problems,
    async open(options: BrowserContextOptions = DESK, path = "/"): Promise<Page> { const page = await (await browser.newContext(options)).newPage(); page.setDefaultTimeout(6000); page.on("pageerror", (e) => problems.push(e.stack ?? e.message)); page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); }); await page.goto(url + path); return page; },
    async stop() { await browser.close(); (server as unknown as { closeAllConnections?(): void }).closeAllConnections?.(); await new Promise((ok) => server.close(ok)); await queue.close(); store.close(); transcripts.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
/** The first and last characters a book page shows, as offsets in its chapter, measured from the glyphs on the screen. The border under a page hides what is behind it. */
export const shown = (p: Page | Frame) => p.evaluate(() => {
  const el = document.querySelector(".flow")!, f = el.getBoundingClientRect(), bottom = f.top + el.clientHeight, t = document.createTreeWalker(document.querySelector(".bk")!, NodeFilter.SHOW_TEXT); let at = 0, first = -1, last = -1;
  while (t.nextNode()) { const n = t.currentNode as Text; for (let i = 0; i < n.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); if (b.width < 2 || b.height < 2 || b.left < f.left - 1 || b.right > f.right + 1 || b.top < f.top - 1 || b.bottom > bottom + 1) continue; if (first < 0) first = at + i; last = at + i; } at += n.length; }
  return { chapter: document.querySelector(".bk h2")!.textContent, first, last, length: at };
});
