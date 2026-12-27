import type { Chapter } from "../shared/places.ts";
import type { BookDetail, BookSummary, Doubt, Hit, Mark, MarkInput, Prefs, Progress } from "../shared/types.ts";

export class ApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
/** Status 0 means the server could not be reached. */
export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response; try { r = await fetch(path, init); } catch { throw new ApiError(0, "The reader's server cannot be reached."); }
  const body = await r.json().catch(() => null) as (T & { error?: string }) | null; if (!r.ok || !body) throw new ApiError(r.status, body?.error ?? "The reader's server gave no usable answer."); return body;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const sections = new Map<string, Promise<string>>(), chapters = new Map<string, Promise<Chapter>>();
const part = (id: string, target: string) => `/api/books/${id}/parts/${target}`;
/** Kept in memory, so a book that was opened stays readable when the connection drops. */
function kept<T>(all: Map<string, Promise<T>>, key: string, get: () => Promise<T>): Promise<T> { let p = all.get(key); if (!p) { p = get(); all.set(key, p); p.catch(() => all.delete(key)); } return p; }
export interface NotebookGroup { book: BookSummary; marks: (Mark & { page: number; chapter: string })[] }
export interface LibraryHit { book: BookSummary; hits: Hit[]; total: number }
export const api = {
  books: () => call<{ books: BookSummary[] }>("/api/books").then((r) => r.books),
  book: (id: string) => call<BookDetail>(`/api/books/${id}`),
  section: (id: string, s: number) => kept(sections, `${id}/${s}`, () => call<{ html: string }>(`/api/books/${id}/sections/${s}`).then((r) => r.html.replaceAll(/(<img\b[^>]*? src=")(?=[^"/:]+")/g, `$1/api/books/${id}/files/`))),
  /** A chapter of a prepared PDF's Text view. A figure has its room before it is loaded, and is loaded when it comes near. */
  chapter: (id: string, version: number, n: number) => kept(chapters, `${id}/${version}/${n}`, () => call<Chapter>(`/api/books/${id}/chapters/${n}?v=${version}`).then((c) => ({ ...c, html: c.html.replace(/<img src="([^"]*)" alt="" width="(\d+)" height="(\d+)"\/>/g, (_, target: string, w: string, h: string) => `<img src="${part(id, target)}" alt="Figure" data-part="${target}" loading="lazy" style="aspect-ratio:${w}/${h};width:min(100%,${w}px,calc(var(--ph,90vh)*${(0.94 * +w / +h).toFixed(3)}))"/>`) }))),
  /** The address of a part of a PDF's page, large enough to look at closely. */
  part: (id: string, target: string) => `${part(id, target)}?large`,
  forget(id: string) { for (const all of [sections, chapters]) for (const k of all.keys()) if (!k.startsWith(id)) all.delete(k); },
  update: (id: string, change: Partial<Pick<BookSummary, "title" | "author" | "finished" | "collections">>) => call<BookSummary>(`/api/books/${id}`, json("PATCH", change)),
  remove: (id: string) => call(`/api/books/${id}`, { method: "DELETE" }),
  /** Asks the server to prepare a PDF for the Text view and Relay's search. */
  transcribe: (id: string) => call(`/api/books/${id}/transcript`, { method: "POST" }), doubts: (id: string) => call<{ doubts: Doubt[] }>(`/api/books/${id}/doubts`).then((r) => r.doubts),
  marks: (id: string) => call<{ marks: Mark[] }>(`/api/books/${id}/marks`).then((r) => r.marks),
  search: (id: string, q: string, signal?: AbortSignal) => call<{ hits: Hit[]; total: number }>(`/api/books/${id}/search?q=${encodeURIComponent(q)}`, { signal }),
  searchAll: (q: string, signal?: AbortSignal) => call<{ results: LibraryHit[] }>(`/api/search?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.results),
  notebook: () => call<{ books: NotebookGroup[] }>("/api/notebook").then((r) => r.books),
  prefs: () => call<Prefs>("/api/prefs"), setPrefs: (p: Partial<Prefs>) => call<Prefs>("/api/prefs", json("PUT", p)),
  progress: (id: string, p: Progress) => call<Progress>(`/api/books/${id}/progress`, json("PUT", p)),
  putMark: (id: string, m: MarkInput) => call<{ mark: Mark | null }>(`/api/marks/${id}`, json("PUT", m)), removeMark: (id: string) => call(`/api/marks/${id}`, { method: "DELETE" }),
  /** Uploads with progress, which `fetch` cannot report. */
  upload: (file: File, onProgress: (f: number) => void) => new Promise<{ id: string; duplicate: boolean }>((ok, no) => {
    const x = new XMLHttpRequest(); x.open("POST", `/api/books?name=${encodeURIComponent(file.name)}`); x.setRequestHeader("Content-Type", "application/octet-stream"); x.upload.onprogress = (e) => onProgress(e.total ? e.loaded / e.total : 0);
    x.onload = () => { let b: { id?: string; error?: string } = {}; try { b = JSON.parse(x.responseText); } catch { /* handled below */ } if (x.status < 300 && b.id) ok(b as never); else no(new ApiError(x.status, b.error ?? "The server could not add this file.")); }; x.onerror = () => no(new ApiError(0, "The upload was cut off. Try again.")); x.send(file);
  }),
};
