// PDF files on the server, through pdf.js. The same renderer draws the page the user sees and the picture Relay's agent
// gets, so a box means the same place in both: points from the top left of the page as the user sees it. No other file
// on the server knows about pdf.js, page rotation or the scale of a picture.
import { createCanvas } from "@napi-rs/canvas";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDocument, type PageViewport, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { itemText, pageText } from "../shared/text.ts";
import type { Area, TocItem } from "../shared/types.ts";
import { ImportError } from "./import/book.ts";

/** Words as the PDF stores them: their place in the page's text, their box, and the quarter turns clockwise that would make them upright. */
export interface Run { o: number; e: number; str: string; area: Area; turn: number }
/** A drawn picture and its size in pixels. */
export interface Picture { data: Uint8Array; w: number; h: number }
export interface PdfPage {
  w: number; h: number; text: string; runs: Run[];
  /** Printed sideways, so a picture of a part is as wide as its box is high. */
  sideways: boolean;
  /** The page number the PDF gives it, such as "xii" or "270"; null when it gives none. */
  label: string | null;
  /** A picture of the page, or of a part of it. It is always upright: a page printed sideways is turned. Its longest side is at most `side` pixels, and a small part is not blown up. */
  draw(options: { area?: Area; side: number; type: "png" | "jpeg" | "webp" }): Promise<Picture>;
  /** The box on the page shown by a box on its whole picture, which is given in parts of the picture's width and height, from 0 to 1. */
  fromPicture(box: Area): Area;
}
export interface PdfFile {
  pages: number;
  /** What the file says about itself; often empty. */
  info: { title: string; author: string; language: string };
  contents(): Promise<TocItem[]>;
  /** Page `s`, counted from 0 as in every position. */
  page(s: number): Promise<PdfPage>;
  close(): Promise<void>;
}

const assets = join(import.meta.dirname, "../../node_modules/pdfjs-dist");
/** Characters of sideways text that make a page a sideways one. A running header up the margin of an upright page has fewer. */
const SIDEWAYS = 200;
const MOST_PIXELS_A_POINT = 4;
interface Outline { title: string; dest: string | unknown[] | null; items: Outline[] }
interface Item { str: string; hasEOL: boolean; transform: number[]; width: number; height: number }

/** The upright box around some points. */
const around = (points: number[][]): Area => { const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; };
const moved = (from: PageViewport, to: PageViewport, { x, y, w, h }: Area) => around([[x, y], [x + w, y + h]].map(([px, py]) => to.convertToViewportPoint(...from.convertToPdfPoint(px, py) as [number, number])));

function runsOf(items: unknown[], view: PageViewport): Run[] {
  const [a, b, c, d] = view.transform, runs: Run[] = []; let o = 0;
  for (const item of items as Item[]) {
    if (typeof item.str !== "string") continue; const { str, transform: t } = item, from = o; o += itemText(item).length;
    // The text's own directions on the page: along the line, and up from it.
    const along = [a * t[0] + c * t[1], b * t[0] + d * t[1]], up = [a * t[2] + c * t[3], b * t[2] + d * t[3]], [x, y] = view.convertToViewportPoint(t[4], t[5]);
    const [ax, ay] = along.map((v) => v / (Math.hypot(...along) || 1) * item.width), [ux, uy] = up.map((v) => v / (Math.hypot(...up) || 1) * item.height);
    runs.push({ o: from, e: from + str.length, str, area: around([[x, y], [x + ax + ux, y + ay + uy]]), turn: (4 - Math.round(Math.atan2(along[1], along[0]) / (Math.PI / 2))) % 4 });
  }
  return runs;
}
async function read(page: PDFPageProxy, label: string | null): Promise<PdfPage> {
  const { items } = await page.getTextContent(), seen = page.getViewport({ scale: 1 }), runs = runsOf(items, seen); page.cleanup();
  const letters = [0, 0, 0, 0]; for (const r of runs) letters[r.turn] += r.str.trim().length;
  const most = letters.indexOf(Math.max(...letters)), rotation = (page.rotate + (letters[most] >= SIDEWAYS ? most : 0) * 90) % 360, upright = page.getViewport({ scale: 1, rotation });
  return {
    w: seen.width, h: seen.height, runs, text: pageText(items), label, sideways: (rotation - page.rotate) % 180 !== 0,
    async draw({ area, side, type }) {
      const part = area ? moved(seen, upright, area) : { x: 0, y: 0, w: upright.width, h: upright.height }, scale = Math.min(MOST_PIXELS_A_POINT, side / Math.max(part.w, part.h));
      const canvas = createCanvas(Math.max(1, Math.round(part.w * scale)), Math.max(1, Math.round(part.h * scale)));
      await page.render({ canvas: canvas as never, viewport: page.getViewport({ scale, rotation, offsetX: -part.x * scale, offsetY: -part.y * scale }) }).promise; page.cleanup();
      return { data: new Uint8Array(type === "png" ? await canvas.encode("png") : await canvas.encode(type as "jpeg", 90)), w: canvas.width, h: canvas.height };
    },
    fromPicture: (b) => moved(upright, seen, { x: b.x * upright.width, y: b.y * upright.height, w: b.w * upright.width, h: b.h * upright.height }),
  };
}

/** Opens a PDF from its path or its bytes. Fails with a reason for the user when it is locked or damaged. */
export async function openPdf(source: string | Uint8Array): Promise<PdfFile> {
  // pdf.js takes the bytes it is given away from their owner, so it gets its own.
  const task = getDocument({ data: new Uint8Array(typeof source === "string" ? await readFile(source) : source), cMapUrl: `${assets}/cmaps/`, standardFontDataUrl: `${assets}/standard_fonts/`, wasmUrl: `${assets}/wasm/`, verbosity: 0 });
  const pdf = await task.promise.catch((error: Error) => { throw new ImportError(error.name === "PasswordException" ? "This PDF needs a password. Save a copy without one and add that." : "This PDF is damaged and cannot be read."); });
  const about = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string; Language?: string } | undefined, texts = new Map<number, string>(), labels = await pdf.getPageLabels().catch(() => null);
  const page = async (s: number) => { const p = await read(await pdf.getPage(s + 1), labels?.[s] ?? null); texts.set(s, p.text); return p; };
  return {
    pages: pdf.numPages, info: { title: about?.Title?.trim() ?? "", author: about?.Author?.trim() ?? "", language: about?.Language ?? "" }, page,
    async contents() {
      const toc: TocItem[] = [];
      const walk = async (items: Outline[], depth: number): Promise<void> => { for (const item of items) {
        try { const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest, ref = dest?.[0], s = typeof ref === "number" ? ref : ref ? await pdf.getPageIndex(ref as never) : -1, title = item.title.replace(/\s+/g, " ").trim();
          if (s >= 0 && title) toc.push({ title, depth, s, o: Math.max(0, (texts.get(s) ?? (await page(s)).text).replace(/\s/g, " ").indexOf(title)) }); } catch { /* A broken entry is left out. */ }
        if (depth < 4) await walk(item.items ?? [], depth + 1);
      } };
      await walk((await pdf.getOutline().catch(() => null) ?? []) as Outline[], 0); return toc;
    },
    close: () => task.destroy(),
  };
}
