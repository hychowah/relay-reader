import { createCanvas } from "@napi-rs/canvas";
import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { join } from "node:path";
import { pageText } from "../../shared/text.ts";
import type { TocItem } from "../../shared/types.ts";
import { ImportError, type ImportedBook } from "./book.ts";

const assets = join(import.meta.dirname, "../../../node_modules/pdfjs-dist");
interface Outline { title: string; dest: string | unknown[] | null; items: Outline[] }

/** The largest words on the first page, for a PDF that does not say its title. */
async function printedTitle(pdf: PDFDocumentProxy): Promise<string> {
  const items = ((await (await pdf.getPage(1)).getTextContent()).items as { str?: string; height?: number; transform?: number[] }[]).filter((i) => i.str?.trim() && Math.abs(i.transform?.[1] ?? 0) < 1);
  const big = Math.max(0, ...items.map((i) => i.height ?? 0)); const title = items.filter((i) => (i.height ?? 0) > big * 0.95).map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();
  return title.length > 5 && title.length < 200 ? title : "";
}
async function drawCover(pdf: PDFDocumentProxy): Promise<Uint8Array | null> {
  try { const page = await pdf.getPage(1), viewport = page.getViewport({ scale: 480 / page.getViewport({ scale: 1 }).width }); const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas: canvas as never, viewport }).promise; return new Uint8Array(await canvas.encode("jpeg", 82)); } catch { return null; }
}

export async function importPdf(bytes: Uint8Array, name: string): Promise<ImportedBook> {
  const task = getDocument({ data: bytes.slice(), cMapUrl: `${assets}/cmaps/`, standardFontDataUrl: `${assets}/standard_fonts/`, wasmUrl: `${assets}/wasm/`, verbosity: 0 });
  const pdf = await task.promise.catch((error: Error) => { throw new ImportError(error.name === "PasswordException" ? "This PDF needs a password. Save a copy without one and add that." : "This PDF is damaged and cannot be read."); });
  try {
    const texts: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) { const page = await pdf.getPage(n); texts.push(pageText((await page.getTextContent()).items)); page.cleanup(); }
    const toc: TocItem[] = [];
    const walk = async (items: Outline[], depth: number): Promise<void> => { for (const item of items) {
      try { const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest; const ref = dest?.[0]; const s = typeof ref === "number" ? ref : ref ? await pdf.getPageIndex(ref as never) : -1;
        const title = item.title.replace(/\s+/g, " ").trim();
        if (s >= 0 && title) { const o = texts[s]?.replace(/\s/g, " ").indexOf(title) ?? -1; toc.push({ title, depth, s, o: Math.max(0, o) }); } } catch { /* A broken entry is left out. */ }
      if (depth < 4) await walk(item.items ?? [], depth + 1);
    } };
    await walk((await pdf.getOutline().catch(() => null) ?? []) as Outline[], 0);
    const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string; Language?: string } | undefined;
    const title = info?.Title?.trim();
    const cover = await drawCover(pdf);
    return { title: title && !/^(untitled|microsoft word|.*\.(docx?|tex|dvi|indd))/i.test(title) ? title : await printedTitle(pdf) || name.replace(/\.pdf$/i, ""), author: info?.Author?.trim() ?? "", language: info?.Language ?? "", vertical: false, html: [], texts, toc, css: "", files: new Map(cover ? [["cover.jpg", cover]] : []), cover: cover ? "cover.jpg" : null };
  } finally { await task.destroy(); }
}
