// Which books wait for a transcript, in `transcripts/queue.json`, and the one process that makes them, a book at a time.
import { fork, type ChildProcess } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { TranscriptState } from "../../shared/types.ts";
import { StoreError, type Store } from "../store.ts";
import type { Transcripts } from "./transcripts.ts";
import type { News } from "./worker.ts";

/** Below this many characters a page on average, a PDF is a scan: nothing in it could check the numbers that are read. */
const SCANNED = 100;

export class TranscriptQueue {
  readonly #store: Store; readonly #transcripts: Transcripts; readonly #tools: string | undefined; readonly #file: string;
  /** Books asked for, the first one first. One that failed stays, with the reason, until it is asked for again. */
  #asked: { id: string; failed?: string }[] = []; #now: { id: string; process: ChildProcess; done: number; ended: Promise<void> } | null = null; #closed = false;
  /** `tools` is the folder that `transcribe` in marker.ts describes. Without it nothing new is made. Books left from the last time go on at once. */
  constructor(store: Store, transcripts: Transcripts, tools?: string) {
    this.#store = store; this.#transcripts = transcripts; this.#tools = tools; this.#file = join(store.dir, "transcripts", "queue.json");
    try { this.#asked = JSON.parse(readFileSync(this.#file, "utf8")); } catch { /* Nothing was ever asked for. */ } this.#next();
  }
  /** Null for a book that has no transcript and cannot get one. */
  state(id: string): TranscriptState | null {
    const asked = this.#asked.find((a) => a.id === id);
    if (this.#now?.id === id) return { state: "working", pages: this.#now.done }; if (asked?.failed) return { state: "failed", reason: asked.failed }; if (asked && this.#tools) return { state: "waiting" };
    const doubts = this.#transcripts.doubtful(id); if (doubts !== null) return { state: "ready", doubts }; return this.#tools && this.#store.original(id).format === "pdf" ? { state: "none" } : null;
  }
  request(id: string) {
    const { format, lengths } = this.#store.book(id); if (!this.#tools) throw new StoreError(400, "The tools that prepare a book are not set up. See READER_TOOLS_DIR.");
    if (format !== "pdf") throw new StoreError(400, "Only a PDF can be prepared."); if (lengths.reduce((a, b) => a + b, 0) < SCANNED * lengths.length) throw new StoreError(400, "This PDF is a scan without text of its own, so the numbers read from it could not be checked.");
    if (this.#asked.some((a) => a.id === id && !a.failed)) return; this.#asked = [...this.#asked.filter((a) => a.id !== id), { id }]; this.#keep(); this.#next();
  }
  /** Stops the work on a book and deletes all that was made of it. `id` names a folder, so it must be one the store gave. */
  async remove(id: string) {
    this.#asked = this.#asked.filter((a) => a.id !== id); this.#keep(); if (this.#now?.id === id) await this.#stop();
    this.#transcripts.remove(id); await rm(join(this.#store.dir, "transcripts", id), { recursive: true, force: true });
  }
  /** Stops the work. It goes on when the reader starts again. */
  async close() { this.#closed = true; await this.#stop(); }

  async #stop() { const now = this.#now; if (!now) return; if (now.process.connected) now.process.disconnect(); await now.ended; }
  #keep() { writeFileSync(`${this.#file}.new`, JSON.stringify(this.#asked)); renameSync(`${this.#file}.new`, this.#file); this.#store.tell({ type: "library" }); }
  #next() {
    const id = this.#asked.find((a) => !a.failed)?.id; if (!id || !this.#tools || this.#now || this.#closed) return;
    const child = fork(join(import.meta.dirname, "worker.ts"), [this.#store.dir, this.#tools, id, this.#store.original(id).path]), ended = Promise.withResolvers<void>(), now = this.#now = { id, process: child, done: 0, ended: ended.promise }; let failed = "The work stopped unexpectedly. Try again.";
    child.on("message", (news: News) => { if ("failed" in news) failed = news.failed; else { now.done = news.done; this.#store.tell({ type: "library" }); } });
    child.once("exit", (code) => {
      this.#now = null; const wanted = this.#asked.some((a) => a.id === id);
      if (wanted && !this.#closed) { this.#asked = code === 0 ? this.#asked.filter((a) => a.id !== id) : this.#asked.map((a) => a.id === id ? { id, failed } : a); this.#keep(); }
      ended.resolve(); this.#next();
    });
  }
}
