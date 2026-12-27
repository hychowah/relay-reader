// The only file that knows Marker, the tool that reads page pictures (https://github.com/datalab-to/marker).
import { spawn } from "node:child_process";
import { mkdir, open, readdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { Area } from "../../shared/types.ts";
import type { Picture } from "../pdf.ts";

export type Kind = "text" | "heading" | "list" | "equation" | "table" | "figure" | "caption" | "contents";
/** One block as it was read, in reading order. `s` is the book's page, `box` the part of the page's upright picture it covers, in parts of its width and height. "margin" is a running header or footer. */
export interface Block { s: number; kind: Kind | "margin"; html: string; box: Area; /** A footnote: it stands outside the run of the text. */ aside: boolean }

const KINDS: Record<string, Block["kind"]> = { SectionHeader: "heading", ListGroup: "list", Equation: "equation", Table: "table", TableGroup: "table", Form: "table", Caption: "caption", TableOfContents: "contents", PageHeader: "margin", PageFooter: "margin", Picture: "figure", Diagram: "figure", Figure: "figure", PictureGroup: "figure", FigureGroup: "figure", ComplexRegion: "figure" };

/** The blocks of one batch of Marker's "chunks" output, whose first page is the book's page `first`. */
export function blocksOf(json: string, first: number): Block[] {
  const { blocks, page_info: sizes } = JSON.parse(json) as { blocks: { id: string; block_type: string; html: string; bbox: number[] }[]; page_info: Record<string, { bbox: number[] }> };
  const seen = new Set<string>();
  return blocks.flatMap(({ id, block_type, html, bbox: [x0, y0, x1, y1] }) => {
    const page = Number(id.split("/")[2]), [, , w, h] = sizes[page].bbox; // The block's own `page` is not a page number.
    // It sometimes reads the same blocks of a page twice. The first reading counts.
    const place = [page, block_type, x0, y0, x1, y1].join(); if (seen.has(place)) return []; seen.add(place);
    // Marker describes pictures in words of its own. They are not the book's, so they stop here.
    return { s: first + page, kind: KINDS[block_type] ?? "text", aside: block_type === "Footnote", html: html.replace(/<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/g, "<img>"), box: { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h } };
  });
}

/** The longest side of a page picture in pixels, and the pixels an inch that Marker looks at. */
export const SIDE = 2112;
const DPI = 192, LIMIT = 30 * 60_000;
/** A PDF whose pages are pictures. Marker takes one file at a time, and starting it for every page would cost more than reading the page. */
function pictureBook(pictures: Picture[]): Buffer {
  const parts: Buffer[] = [], starts: number[] = []; let at = 0; const put = (b: string | Uint8Array) => { const p = Buffer.from(b as string); parts.push(p); at += p.length; }, object = (body: string, data?: Uint8Array) => { starts.push(at); put(`${starts.length} 0 obj\n${body}`); if (data) { put("\nstream\n"); put(data); put("\nendstream"); } put("\nendobj\n"); };
  put("%PDF-1.4\n"); object("<</Type/Catalog/Pages 2 0 R>>"); object(`<</Type/Pages/Count ${pictures.length}/Kids[${pictures.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}]>>`);
  pictures.forEach(({ data, w, h }, i) => {
    const [W, H] = [w, h].map((n) => (n * 72 / DPI).toFixed(2)), draw = Buffer.from(`q ${W} 0 0 ${H} 0 0 cm /P Do Q`);
    object(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</P ${5 + i * 3} 0 R>>>>/Contents ${4 + i * 3} 0 R>>`); object(`<</Length ${draw.length}>>`, draw);
    object(`<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${data.length}>>`, data);
  });
  const table = at; put(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${starts.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`); return Buffer.concat(parts);
}
/** Ends every process that runs in a folder. Marker starts its model server in a session of its own and ends it only when it ends well itself; left alone, the server keeps the graphics memory. Its folder is what still tells whose it is. Linux only. */
async function endAllIn(folder: string) {
  const at = await realpath(folder);
  for (const pid of await readdir("/proc")) if (/^\d+$/.test(pid) && await readlink(`/proc/${pid}/cwd`).catch(() => "") === at) try { process.kill(+pid, "SIGKILL"); } catch { /* It has ended. */ }
}
/** Reads some page pictures, JPEGs, and gives Marker's own output, for `blocksOf`. `tools` holds Marker in `marker/`, llama.cpp in `llama/` and the model in `hf/`; `work` is an empty folder for its files and its log. */
export async function transcribe(pictures: Picture[], tools: string, work: string, signal: AbortSignal): Promise<string> {
  await rm(work, { recursive: true, force: true }); await mkdir(work, { recursive: true }); await writeFile(join(work, "pages.pdf"), pictureBook(pictures));
  const log = await open(join(work, "marker.log"), "w");
  try {
    signal.throwIfAborted();
    // Its own process group, so what Marker starts ends with it; the model server needs `endAllIn`. That server's cache of old prompts takes gigabytes, and no page is ever read twice.
    const run = spawn(join(tools, "marker/bin/marker_single"), ["pages.pdf", "--mode", "accurate", "--output_format", "chunks", "--output_dir", "out"], { cwd: work, detached: true, stdio: ["ignore", log.fd, log.fd], env: { ...process.env, HF_HOME: join(tools, "hf"), PATH: [join(tools, "llama/bin"), process.env.PATH].join(delimiter), SURYA_INFERENCE_BACKEND: "llamacpp", SURYA_INFERENCE_PARALLEL: "2", LLAMA_ARG_CACHE_RAM: "0" } });
    const end = (how: NodeJS.Signals) => { try { if (run.pid) process.kill(-run.pid, how); } catch { /* All of it has ended. */ } }, stop = AbortSignal.any([signal, AbortSignal.timeout(LIMIT)]), halt = () => end("SIGKILL"); stop.addEventListener("abort", halt, { once: true });
    const code = await new Promise<number | null>((ok, no) => { run.once("error", no); run.once("exit", ok); }).finally(async () => { stop.removeEventListener("abort", halt); end("SIGTERM"); await endAllIn(work); });
    stop.throwIfAborted(); if (code !== 0) throw new Error(`Marker ended with code ${code}. ${(await readFile(join(work, "marker.log"), "utf8")).slice(-2000)}`);
  } finally { await log.close(); }
  const json = await readFile(join(work, "out/pages/pages.json"), "utf8"), read = Object.keys((JSON.parse(json) as { page_info: object }).page_info).length; if (read !== pictures.length) throw new Error(`Marker read ${read} of ${pictures.length} pages.`);
  await rm(work, { recursive: true, force: true }); return json;
}
