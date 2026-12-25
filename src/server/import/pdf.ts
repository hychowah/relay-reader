import { openPdf, type PdfPage } from "../pdf.ts";
import type { ImportedBook } from "./book.ts";

/** The largest words on the first page, for a PDF that does not say its title. */
function printedTitle({ runs }: PdfPage): string {
  const words = runs.filter((r) => r.str.trim() && r.turn === 0), big = Math.max(0, ...words.map((r) => r.area.h));
  const title = words.filter((r) => r.area.h > big * 0.95).map((r) => r.str).join(" ").replace(/\s+/g, " ").trim(); return title.length > 5 && title.length < 200 ? title : "";
}

export async function importPdf(bytes: Uint8Array, name: string): Promise<ImportedBook> {
  const pdf = await openPdf(bytes);
  try {
    const first = await pdf.page(0), texts = [first.text]; for (let s = 1; s < pdf.pages; s++) texts.push((await pdf.page(s)).text);
    const { title, author, language } = pdf.info, cover = await first.draw({ side: 480 * Math.max(1, first.h / first.w), type: "jpeg" }).then((p) => p.data, () => null);
    return { title: title && !/^(untitled|microsoft word|.*\.(docx?|tex|dvi|indd))/i.test(title) ? title : printedTitle(first) || name.replace(/\.pdf$/i, ""), author, language, vertical: false, html: [], texts, toc: await pdf.contents(), css: "", files: new Map(cover ? [["cover.jpg", cover]] : []), cover: cover ? "cover.jpg" : null };
  } finally { await pdf.close(); }
}
