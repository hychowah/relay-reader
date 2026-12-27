// Fetches a PDF in parts: first those a page needs, then the rest of the file, as pdf.js asks for them. pdf.js never asks
// twice, and its own fetching gives up when a part is lost: each page that needs the part, and the rest of the file, would
// then wait until the book is opened again.
import { PDFDataRangeTransport } from "pdfjs-dist";

const FIRST = 65536, PAUSE = 1000; // The size of pdf.js's own parts, and the wait before a lost part is asked for again.
const ask = (url: string, begin: number, end: number, signal: AbortSignal) => fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal });

class Parts extends PDFDataRangeTransport {
  readonly #url: string; readonly #closed: AbortSignal;
  constructor(url: string, length: number, first: Uint8Array, closed: AbortSignal) { super(length, first); this.#url = url; this.#closed = closed; }
  override requestDataRange(begin: number, end: number) { void this.#bring(begin, end); }
  async #bring(begin: number, end: number) {
    while (!this.#closed.aborted) {
      try {
        const r = await ask(this.#url, begin, end, this.#closed);
        if (r.status === 206) { const bytes = new Uint8Array(await r.arrayBuffer()); if (!this.#closed.aborted) this.onDataRange(begin, bytes); return; }
        void r.body?.cancel(); if (r.status < 500) return; // Refused, as when the book is deleted: asking again changes nothing.
      } catch { /* The connection was lost, or the book closed. */ }
      await new Promise((ok) => setTimeout(ok, PAUSE));
    }
  }
}
/** What `getDocument` reads the file from. Fails when the start of the file does not come. */
export async function source(url: string, closed: AbortSignal): Promise<{ data: Uint8Array } | { range: PDFDataRangeTransport }> {
  const r = await ask(url, 0, FIRST, closed); if (!r.ok) throw new Error(`The PDF did not come (${r.status}).`);
  const first = new Uint8Array(await r.arrayBuffer()), length = Number(r.headers.get("content-range")?.split("/")[1] ?? first.length); closed.throwIfAborted();
  return first.length < length ? { range: new Parts(url, length, first, closed) } : { data: first };
}
