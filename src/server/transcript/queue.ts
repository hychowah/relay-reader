// Which book gets its transcript next, and the one process that makes it. First come the books the user asked for, in
// `transcripts/queue.json`; then those that an older reader built, which takes seconds and no tool; at night also the PDFs
// that have none yet. What the night takes is never written down as asked for,
// so only the night goes on with it.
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
/** The hours, local time, in which PDFs that nobody asked for are prepared too. */
const NIGHT = { from: 2, to: 7 };

interface Asked { id: string; failed?: string; again?: boolean }

export class TranscriptQueue {
  readonly #store: Store; readonly #transcripts: Transcripts; readonly #tools: string | undefined; readonly #file: string;
  /** Books the user asked for, the first one first, and books that failed, with the reason. One that failed is left alone, also at night, until it is asked for; only one with `again` gets one more try by itself. */
  #asked: Asked[] = []; #now: { id: string; process: ChildProcess; done: number; stopped: boolean; ended: Promise<void>; /** Only builds a book again. The book stays ready while it does. */ again: boolean } | null = null; #night = false; #closed = false;
  /** The entries of the night's books that failed one after the other, null for one that had its second try. Two end the night: the fault may be the computer's, such as a graphics card in use, and would fail every book. */
  #failures: (Asked | null)[] = [];
  /** Books to build again, each tried once: one that cannot be keeps what it has. */
  readonly #old: string[];
  /** `tools` is the folder that `transcribe` in marker.ts describes. Without it no new book is read. Books the user asked for before go on at once. */
  constructor(store: Store, transcripts: Transcripts, tools?: string) {
    this.#store = store; this.#transcripts = transcripts; this.#tools = tools; this.#old = transcripts.outdated(); this.#file = join(store.dir, "transcripts", "queue.json");
    try { this.#asked = JSON.parse(readFileSync(this.#file, "utf8")); } catch { /* Nothing was ever asked for. */ } this.#next();
  }
  /** Null for a book that has no transcript and cannot get one. */
  state(id: string): TranscriptState | null {
    const asked = this.#asked.find((a) => a.id === id);
    if (this.#now?.id === id && !this.#now.again) return { state: "working", pages: this.#now.done }; if (asked?.failed) return { state: "failed", reason: asked.failed }; if (asked && this.#tools) return { state: "waiting" };
    const doubts = this.#transcripts.doubtful(id); if (doubts !== null) return { state: "ready", doubts }; return this.#tools && this.#store.original(id).format === "pdf" ? { state: "none" } : null;
  }
  request(id: string) {
    const refusal = this.#refusal(id); if (!this.#tools) throw new StoreError(400, "The tools that prepare a book are not set up. See READER_TOOLS_DIR."); if (refusal) throw new StoreError(400, refusal);
    if (this.#wanted(id)) return; this.#asked = [...this.#asked.filter((a) => a.id !== id), { id }]; this.#keep(); this.#next();
  }
  /** Tells the queue the time; call it every minute. At night the PDFs nobody asked for are prepared too, one after the other. When the night ends, such a book stops, and goes on the next night. Two that fail in a row end the night early, until a book is made that the user asked for; those two are tried once more, after the others. A book the user asked for is never stopped. */
  tick(now: Date) {
    this.#night = now.getHours() >= NIGHT.from && now.getHours() < NIGHT.to; if (!this.#night) this.#failures = [];
    if (!this.#night && this.#now && !this.#now.again && !this.#wanted(this.#now.id)) void this.#stop(); else this.#next();
  }
  /** Stops the work on a book and deletes all that was made of it. `id` names a folder, so it must be one the store gave. The store lets the book go first, or the night would take it up again. */
  async remove(id: string) {
    this.#asked = this.#asked.filter((a) => a.id !== id); this.#keep(); if (this.#now?.id === id) await this.#stop();
    this.#transcripts.remove(id); await rm(join(this.#store.dir, "transcripts", id), { recursive: true, force: true });
  }
  /** Stops the work. A book the user asked for goes on when the reader starts again. */
  async close() { this.#closed = true; await this.#stop(); }

  async #stop() { const now = this.#now; if (!now) return; now.stopped = true; if (now.process.connected) now.process.disconnect(); await now.ended; }
  #keep() { writeFileSync(`${this.#file}.new`, JSON.stringify(this.#asked)); renameSync(`${this.#file}.new`, this.#file); this.#store.tell({ type: "library" }); }
  /** Why a book cannot be prepared, or null. */
  #refusal(id: string): string | null {
    if (this.#store.original(id).format !== "pdf") return "Only a PDF can be prepared."; const lengths = this.#store.lengths(id);
    return lengths.reduce((a, b) => a + b, 0) < SCANNED * lengths.length ? "This PDF is a scan without text of its own, so the numbers read from it could not be checked." : null;
  }
  #wanted(id: string) { return this.#asked.some((a) => a.id === id && !a.failed); }
  #unasked() { return this.#store.list().find((b) => this.state(b.id)?.state === "none" && !this.#refusal(b.id))?.id ?? this.#asked.find((a) => a.again)?.id; }
  #next() {
    if (this.#now || this.#closed) return;
    if (this.#asked.some((a) => !this.#store.has(a.id))) { this.#asked = this.#asked.filter((a) => this.#store.has(a.id)); this.#keep(); } // As after a backup of the library was put back.
    const asked = this.#tools ? this.#asked.find((a) => !a.failed)?.id : undefined; let old: string | undefined; while (!asked && !old && this.#old.length) { const next = this.#old.shift()!; if (this.#store.has(next)) old = next; }
    const id = asked ?? old ?? (this.#tools && this.#night && this.#failures.length < 2 ? this.#unasked() : undefined); if (!id) return; const ended = Promise.withResolvers<void>(); let failed = "The work stopped unexpectedly. Try again.";
    const end = (made: boolean) => {
      const stopped = this.#now?.stopped; this.#now = null; // Work that was stopped did not fail.
      if (stopped || old) { if (old && !made && !stopped) console.error(`The transcript of ${id} could not be built again. ${failed}`); this.#store.tell({ type: "library" }); }
      else {
        const wanted = this.#wanted(id), again = this.#asked.some((a) => a.id === id && a.again), entry: Asked = { id, failed }; this.#asked = this.#asked.filter((a) => a.id !== id);
        if (made) this.#failures = []; else { this.#asked.push(entry); if (!wanted) this.#failures.push(again ? null : entry); }
        if (this.#failures.length === 2) for (const f of this.#failures) if (f) f.again = true; // Without effect on a book that was asked for since: it has a new entry.
        this.#keep();
      }
      ended.resolve(); this.#next();
    }, unstarted = (error: unknown) => { console.error(error); failed = "The work could not start. Try again."; end(false); };
    let child: ChildProcess; try { child = fork(join(import.meta.dirname, "worker.ts"), [this.#store.dir, old ? "" : this.#tools!, id, this.#store.original(id).path]); } catch (error) { return unstarted(error); } // Without memory it throws; without the program it tells later.
    const now = this.#now = { id, process: child, done: 0, stopped: false, ended: ended.promise, again: !!old };
    child.on("message", (news: News) => { if ("failed" in news) failed = news.failed; else { now.done = news.done; this.#store.tell({ type: "library" }); } });
    child.once("exit", (code) => { if (code === 0) failed = "Nothing could be read from this book."; end(code === 0 && this.#transcripts.doubtful(id) !== null); }); child.on("error", (error) => { if (child.pid === undefined) unstarted(error); else console.error(error); });
  }
}
