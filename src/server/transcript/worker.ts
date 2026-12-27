// Makes the transcript of one book, start to end, in a process of its own: `worker.ts <data folder> <tools folder> <book id> <PDF>`.
// With an empty tools folder it only builds again what the tool wrote before.
// The queue starts it. It reads the pages in batches and keeps each batch as the tool wrote it, so work that was stopped goes
// on after the last one, and a book whose batches are all there is only built again. When the reader ends, it ends too.
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPdf, type PdfPage } from "../pdf.ts";
import { build } from "./build.ts";
import { blocksOf, SIDE, transcribe } from "./marker.ts";
import { Transcripts } from "./transcripts.ts";

/** What it tells the queue: pages read so far, or why it gave up. */
export type News = { done: number } | { failed: string };
const BATCH = 40;

const [data, tools, id, file] = process.argv.slice(2), dir = join(data, "transcripts", id), stop = new AbortController(), tell = (news: News) => { if (process.connected) process.send!(news); };
process.once("disconnect", () => stop.abort()); for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(s, () => stop.abort()); await mkdir(dir, { recursive: true });
const pdf = await openPdf(file), pages: PdfPage[] = []; for (let s = 0; s < pdf.pages; s++) pages.push(await pdf.page(s));
const batches = Array.from({ length: Math.ceil(pages.length / BATCH) }, (_, i) => ({ first: i * BATCH, path: join(dir, `${String(i * BATCH).padStart(4, "0")}.json`) }));
for (const { first, path } of batches) {
  tell({ done: first }); if (existsSync(path)) continue;
  if (!tools) { tell({ failed: "Some of its pages were never read." }); process.exit(1); }
  const read = async () => { const pictures = []; for (const p of pages.slice(first, first + BATCH)) pictures.push(await p.draw({ side: SIDE, type: "jpeg" })); return transcribe(pictures, tools, join(dir, "work"), stop.signal); };
  try { const json = await read().catch((error) => { stop.signal.throwIfAborted(); console.error(error); return read(); }); await writeFile(`${path}.new`, json); await rename(`${path}.new`, path); }
  catch (error) { if (stop.signal.aborted) process.exit(1); console.error(error); tell({ failed: `Pages ${first + 1} to ${Math.min(first + BATCH, pages.length)} could not be read.` }); process.exit(1); }
}
const blocks = []; for (const { first, path } of batches) blocks.push(...blocksOf(await readFile(path, "utf8"), first));
const transcripts = new Transcripts(data); transcripts.save(id, build(blocks, pages, await pdf.contents())); transcripts.close(); process.exit(0);
