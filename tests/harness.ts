// Starts the reader on a fresh library and opens it in headless Chromium.
import { serve } from "@hono/node-server";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { createApp } from "../src/server/app.ts";
import { Store } from "../src/server/store.ts";

export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 7 Pro) AppleWebKit/537.36 Chrome/141 Mobile Safari/537.36" };
export const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 800 } };
export async function start(relayOrigins: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "reader-browser-")), store = new Store(dir), app = createApp({ store, clientDir: resolve(import.meta.dirname, "../build/client"), relayOrigins });
  const server = await new Promise<ReturnType<typeof serve>>((ok) => { const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => ok(s)); }); const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; const browser: Browser = await chromium.launch(); const problems: string[] = [];
  return {
    store, url, browser, problems,
    async open(options: BrowserContextOptions = DESK, path = "/"): Promise<Page> { const page = await (await browser.newContext(options)).newPage(); page.setDefaultTimeout(6000); page.on("pageerror", (e) => problems.push(e.stack ?? e.message)); page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); }); await page.goto(url + path); return page; },
    async stop() { await browser.close(); (server as unknown as { closeAllConnections?(): void }).closeAllConnections?.(); await new Promise((ok) => server.close(ok)); store.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
