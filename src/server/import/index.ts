import type { Format } from "../../shared/types.ts";
import { ImportError, type ImportedBook } from "./book.ts";
import { importEpub } from "./epub.ts";
import { importMobi } from "./mobi.ts";
import { importPdf } from "./pdf.ts";
import { importText } from "./txt.ts";

/** Reads a book by what the file holds; the name only helps with plain text and a missing title. */
export async function importBook(bytes: Uint8Array, name: string): Promise<{ format: Format; book: ImportedBook }> {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const result = await (async (): Promise<{ format: Format; book: ImportedBook }> => {
    if (head.startsWith("PK")) return { format: "epub", book: importEpub(bytes) };
    if (head.includes("%PDF-")) return { format: "pdf", book: await importPdf(bytes, name) };
    if (head.slice(60, 68) === "BOOKMOBI") return { format: /\.azw3$/i.test(name) ? "azw3" : "mobi", book: await importMobi(bytes) };
    if (/^\ufffd?CONT|DRMION/.test(head) || /\.(kfx|azw|kcr)$/i.test(name)) throw new ImportError("This is a Kindle store format that cannot be opened here.");
    if (/\.txt$/i.test(name)) return { format: "txt", book: importText(bytes, name) };
    throw new ImportError("This kind of file is not supported. Use EPUB, MOBI, AZW3, PDF or TXT.");
  })();
  if (result.format !== "pdf" && !result.book.texts.some((t) => t.trim())) throw new ImportError("No text was found in this file.");
  return result;
}
export { ImportError };
