// Changes go out one at a time and wait on this device while the server cannot be reached.
import { useEffect, useSyncExternalStore } from "react";
import type { Mark, MarkInput, Progress, ServerEvent } from "../shared/types.ts";
import { api, ApiError } from "./api.ts";
import { recall, remember } from "./device.ts";
import { record } from "./relay.ts";

type Job = { key: string; kind: "progress"; bookId: string; body: Progress } | { key: string; kind: "mark"; id: string; body: MarkInput } | { key: string; kind: "unmark"; id: string; bookId: string };
let jobs = recall<Job[]>("outbox", []), online = true, busy = false, retry = 0; const revs = new Map<string, number>(), watchers = new Set<() => void>(), hearers = new Set<(e: ServerEvent) => void>();
let shown = { online, waiting: jobs.length };
const changed = () => { remember("outbox", jobs); shown = { online, waiting: jobs.filter((j) => j.kind !== "progress").length }; watchers.forEach((w) => w()); };
const setOnline = (v: boolean, error?: unknown) => { if (v !== online) { online = v; record("connection", error); changed(); } };

function put(job: Job) { jobs = [...jobs.filter((j, i) => j.key !== job.key || (i === 0 && busy)), job]; changed(); void flush(); }
async function flush() {
  if (busy) return; busy = true; clearTimeout(retry);
  try { while (jobs.length) {
    const job = jobs[0];
    try {
      if (job.kind === "progress") await api.progress(job.bookId, job.body); else if (job.kind === "unmark") await api.removeMark(job.id);
      else { const { mark } = await api.putMark(job.id, { ...job.body, noteRev: Math.max(job.body.noteRev, revs.get(job.id) ?? 0) }); if (mark) revs.set(job.id, mark.noteRev); }
      setOnline(true);
    } catch (e) { if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) { setOnline(false, e); retry = window.setTimeout(() => void flush(), 5000); return; } console.error("The server refused a change:", e.message); record("change.send", e); } // A refused change would block the rest for ever.
    jobs = jobs.filter((j) => j !== job); changed();
  } } finally { busy = false; }
}
export const outbox = {
  progress: (bookId: string, body: Progress) => put({ key: `p:${bookId}`, kind: "progress", bookId, body }),
  mark: (m: Mark) => { const { id, createdAt: _c, updatedAt: _u, ...body } = m; put({ key: `m:${id}`, kind: "mark", id, body }); },
  unmark: (m: Mark) => put({ key: `m:${m.id}`, kind: "unmark", id: m.id, bookId: m.bookId }),
  /** The server's marks with this device's unsent changes on top. */
  over(bookId: string, marks: Mark[]): Mark[] {
    let out = marks; for (const j of jobs) { if (j.kind === "unmark") out = out.filter((m) => m.id !== j.id); if (j.kind === "mark" && j.body.bookId === bookId) { const old = out.find((m) => m.id === j.id); const m: Mark = { createdAt: Date.now(), ...old, ...j.body, id: j.id, updatedAt: Date.now() }; out = old ? out.map((x) => x.id === j.id ? m : x) : [...out, m]; } } return out;
  },
};
export const useConnection = () => useSyncExternalStore((w) => { watchers.add(w); return () => { watchers.delete(w); }; }, () => shown);
export function useServerEvents(hear: (e: ServerEvent) => void) { useEffect(() => { hearers.add(hear); return () => { hearers.delete(hear); }; }, [hear]); }

let source: EventSource | null = null;
export function listen() {
  if (source) return; let was = true; source = new EventSource("/api/events");
  source.onmessage = (e) => { const ev = JSON.parse(e.data) as ServerEvent; hearers.forEach((h) => h(ev)); };
  source.onopen = () => { setOnline(true); void flush(); if (!was) hearers.forEach((h) => h({ type: "library" })); was = true; }; source.onerror = () => { was = false; setOnline(false, new ApiError(0, "Live events stopped.")); };
  window.addEventListener("online", () => void flush()); document.addEventListener("visibilitychange", () => { if (!document.hidden) void flush(); }); void flush();
}
