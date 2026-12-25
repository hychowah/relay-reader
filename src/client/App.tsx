import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_PREFS, type BookDetail, type BookSummary, type Position, type Prefs, type ServerEvent, type Target } from "../shared/types.ts";
import { api } from "./api.ts";
import { DEVICE_DEFAULTS, recall, remember, type DevicePrefs } from "./device.ts";
import { Library } from "./library/Library.tsx";
import { Notebook } from "./library/Notebook.tsx";
import type { PdfPage } from "./pdf/PdfPage.tsx";
import { Reader, type ReaderHandle } from "./reader/Reader.tsx";
import { connectRelay, publish, setPresenter, tracked, type Context } from "./relay.ts";
import { frames } from "./surface.ts";
import { useServerEvents } from "./sync.ts";
import { Icon } from "./ui.tsx";

type View = "library" | "notebook";
/** The PDF code is large, so it is fetched when a PDF is opened. */
const loadPdfPage = () => import("./pdf/PdfPage.tsx").then((m) => m.PdfPage, () => { throw new Error("The PDF viewer could not be loaded. Check the connection, then reload the reader."); });
export function App() {
  const [view, setView] = useState<View>("library"), [books, setBooks] = useState<BookSummary[] | null>(null), [error, setError] = useState(""), [open, setOpen] = useState<BookDetail | null>(null), [query, setQuery] = useState(""), [adding, setAdding] = useState(false), [prefs, setPrefs] = useState<Prefs>(() => recall("prefs", DEFAULT_PREFS)), [device, setDevice] = useState<DevicePrefs>(() => ({ ...DEVICE_DEFAULTS, ...recall("look", {}) }));
  const [pdfPage, setPdfPage] = useState<typeof PdfPage | null>(null), wanted = useRef({ id: "", stop: new AbortController() });
  const reader = useRef<ReaderHandle>(null), state = useRef({ view, open }); state.current = { view, open }; const root = useRef<HTMLDivElement>(null);
  const load = useCallback(() => { api.books().then((b) => { setBooks(b); setError(""); }, (e: Error) => setError(`${e.message} Your library shows again when it is back.`)); }, []);
  useEffect(() => { load(); api.prefs().then((p) => { setPrefs(p); remember("prefs", p); }, () => {}); const id = recall<string | null>("open", null); if (id) void openBook(id).catch(() => remember("open", null)); }, []);
  useServerEvents(useCallback((e: ServerEvent) => { if (e.type === "library" || e.type === "progress") load(); if (e.type === "prefs") { setPrefs(e.prefs); remember("prefs", e.prefs); } }, [load]));
  useEffect(() => { document.documentElement.dataset.theme = prefs.theme; }, [prefs.theme]); useEffect(publish, [view, open]);
  const settle = async (ok: () => boolean) => { for (let i = 0; i < 120 && !ok(); i++) await frames(1); };
  /** False when another book was asked for meanwhile. */
  const openBook = async (id: string) => {
    if (wanted.current.id !== id) { wanted.current.stop.abort(); wanted.current = { id, stop: new AbortController() }; } const { signal } = wanted.current.stop; if (state.current.open?.id === id && reader.current) return true;
    try {
      await tracked("book.open", async () => {
        const b = await api.book(id), Pdf = b.format === "pdf" ? await loadPdfPage() : null; signal.throwIfAborted();
        if (Pdf) setPdfPage(() => Pdf); setAdding(false); reader.current = null; setOpen(b); remember("open", id); await settle(() => state.current.open?.id === id && !!reader.current);
      }, signal);
    } catch (e) { if (!signal.aborted) throw e; }
    return !signal.aborted;
  };
  const close = useCallback(() => { setOpen(null); remember("open", null); load(); }, [load]);
  const openAt = async (id: string, at?: Position | Target) => { try { if (await openBook(id) && at) await (reader.current as ReaderHandle | null)?.jump(at); } catch (e) { setError((e as Error).message); } };
  useEffect(() => { setPresenter({
    context: (): Context => { const r = state.current.open ? reader.current : null; return r ? { viewId: "reader", state: r.context(), ...(r.selection() ? { selection: r.selection() } : {}) } : { viewId: state.current.view, state: {} }; },
    async open(v) { setOpen(null); remember("open", null); setView(v); load(); await settle(() => !state.current.open && state.current.view === v); await frames(); },
    async show(id, targets, explanation, signal) { const opened = await openBook(id); signal.throwIfAborted(); if (!opened || !reader.current) throw new Error("The book did not open."); await reader.current.show(targets, explanation, signal); await frames(); },
    target: () => state.current.open ? reader.current?.target() ?? null : root.current,
  }); connectRelay(); }, []); // Only now: Relay's helper asks for the context as soon as it arrives.
  if (open) return <Reader key={open.id} ref={reader} book={open} PdfPage={pdfPage} prefs={prefs} device={device} onPrefs={(p) => { const next = { ...prefs, ...p }; setPrefs(next); remember("prefs", next); api.setPrefs(p).catch(() => {}); }} onDevice={(p) => setDevice((d) => { const next = { ...d, ...p }; remember("look", next); return next; })} onClose={close} onChanged={publish} />;
  const tabs = (["library", "notebook"] as const).map((v) => ({ v, label: v === "library" ? "Library" : "Notebook", icon: v === "library" ? "books" as const : "note" as const }));
  return <div className="shell" ref={root}><header className="top"><nav className="tabs">{tabs.map((t) => <button type="button" key={t.v} className={`tab${view === t.v ? " on" : ""}`} aria-current={view === t.v ? "page" : undefined} onClick={() => setView(t.v)}>{t.label}</button>)}</nav><label className="field"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={view === "library" ? "Search titles, authors and text inside books" : "Search highlights and notes"} aria-label="Search" /></label><button type="button" className="btn solid add" onClick={() => { setView("library"); setAdding(true); }}><Icon name="plus" />Add books</button></header>
    {view === "library" ? <Library books={books} error={error} query={query} adding={adding} onAdding={setAdding} onOpen={openAt} onChanged={load} /> : <Notebook query={query} onOpen={openAt} />}
    <nav className="thumb shown" aria-label="Main">{tabs.map((t) => <button type="button" key={t.v} className={view === t.v ? "on" : ""} aria-current={view === t.v ? "page" : undefined} onClick={() => setView(t.v)}><Icon name={t.icon} />{t.label}</button>)}<button type="button" onClick={() => { setView("library"); setAdding(true); }}><Icon name="plus" />Add</button></nav></div>;
}
