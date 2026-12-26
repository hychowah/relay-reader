import { serve } from "@hono/node-server";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createApp } from "./app.ts";
import { Store } from "./store.ts";
import { TranscriptQueue } from "./transcript/queue.ts";
import { Transcripts } from "./transcript/transcripts.ts";

const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const port = Number(process.env.PORT || 3267), hostname = process.env.HOST || "127.0.0.1";
const store = new Store(resolve(process.env.READER_DATA_DIR || join(homedir(), ".local/share/relay-reader")));
const transcripts = new Transcripts(store.dir), queue = new TranscriptQueue(store, transcripts, process.env.READER_TOOLS_DIR && resolve(process.env.READER_TOOLS_DIR));
const app = createApp({ store, transcripts, queue, clientDir: resolve(import.meta.dirname, "../../build/client"), hosts: list(process.env.READER_HOSTS),
  relayOrigins: list(process.env.RELAY_ALLOWED_ORIGINS || "http://127.0.0.1:3250,http://localhost:3250") });
queue.tick(new Date()); setInterval(() => queue.tick(new Date()), 60_000);
serve({ fetch: app.fetch, hostname, port });
console.log(`Reader: http://${hostname}:${port} (library in ${store.dir})`);
