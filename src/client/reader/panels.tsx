import { useEffect, useMemo, useRef, useState } from "react";
import { chapterAt, type Pager } from "../../shared/text.ts";
import type { BookDetail, Hit, Mark, Position, Prefs } from "../../shared/types.ts";
import { api } from "../api.ts";
import type { DevicePrefs } from "../device.ts";
import { tracked } from "../relay.ts";
import { colorName } from "../surface.ts";
import { Choice, Icon, Panel, Swatches } from "../ui.tsx";

export function Contents({ book, pager, at, marks, tab, onTab, onGo, onClose }: { book: BookDetail; pager: Pager; at: Position; marks: Mark[]; tab: "toc" | "bookmarks" | "find"; onTab(t: "toc" | "bookmarks" | "find"): void; onGo(p: Position, found?: Hit): void; onClose(): void }) {
  const now = chapterAt(book.toc, at), cur = useRef<HTMLButtonElement>(null); useEffect(() => { cur.current?.scrollIntoView({ block: "center" }); }, [tab]);
  const tabs = <div className="seg row">{([["toc", "Contents"], ["bookmarks", "Bookmarks"], ["find", "Search"]] as const).map(([v, l]) => <button type="button" key={v} className={`opt${tab === v ? " on" : ""}`} aria-pressed={tab === v} onClick={() => onTab(v)}>{l}</button>)}</div>;
  const saved = marks.filter((m) => m.kind === "bookmark").sort((a, b) => a.s - b.s || a.o - b.o);
  return <Panel side="left" title={tabs} onClose={onClose}>
    {tab === "toc" && (book.toc.length ? <ol className="toc">{book.toc.map((t, i) => <li key={i}><button type="button" ref={t === now ? cur : undefined} className={t === now ? "cur" : ""} aria-current={t === now || undefined} style={{ paddingLeft: 10 + t.depth * 16 }} onClick={() => onGo(t)}><span>{t.title}</span><span className="pg">{pager.pageOf(t)}</span></button></li>)}</ol> : <p className="hint">This book has no contents list. Tap the strip at the foot of the page to move through it.</p>)}
    {tab === "bookmarks" && (saved.length ? <ol className="toc">{saved.map((m) => <li key={m.id}><button type="button" onClick={() => onGo(m)}><span>{chapterAt(book.toc, m)?.title ?? `Page ${pager.pageOf(m)}`}<small>{m.quote}</small></span><span className="pg">{pager.pageOf(m)}</span></button></li>)}</ol> : <p className="hint">No bookmarks yet. The ribbon at the top of the page adds one.</p>)}
    {tab === "find" && <Find book={book} onGo={onGo} />}
  </Panel>;
}
function Find({ book, onGo }: { book: BookDetail; onGo(p: Position, found: Hit): void }) {
  const [q, setQ] = useState(""), [r, setR] = useState<{ hits: Hit[]; total: number; error?: string } | null>(null);
  useEffect(() => { if (!q.trim()) return setR(null); const stop = new AbortController(), t = setTimeout(() => { tracked("book.search", () => api.search(book.id, q, stop.signal), stop.signal).then(setR, (e: Error) => { if (!stop.signal.aborted) setR({ hits: [], total: 0, error: e.message }); }); }, 220); return () => { clearTimeout(t); stop.abort(); }; }, [q, book.id]);
  return <><label className="field"><Icon name="search" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in this book" aria-label="Search in this book" /></label>
    {r && <p className="hint" role="status">{r.error ?? (r.total ? `${r.total} ${r.total === 1 ? "place" : "places"}${r.total > r.hits.length ? `, the first ${r.hits.length} shown` : ""}` : "Not found. Try fewer words, or part of a word.")}</p>}
    <ol className="toc">{r?.hits.map((h) => <li key={`${h.s}:${h.o}`}><button type="button" onClick={() => onGo(h, h)}><span>{h.chapter}<small>{h.before}<mark>{h.match}</mark>{h.after}</small></span><span className="pg">{h.page}</span></button></li>)}</ol></>;
}

export function Notes({ book, pager, marks, editing, onEdit, onChange, onDelete, onGo, onClose, saved }: { book: BookDetail; pager: Pager; marks: Mark[]; editing: string | null; onEdit(id: string | null): void; onChange(m: Mark): void; onDelete(m: Mark): void; onGo(p: Position): void; onClose(): void; saved: boolean }) {
  const list = useMemo(() => marks.filter((m) => m.kind === "highlight").sort((a, b) => a.s - b.s || a.o - b.o || (a.area?.y ?? 0) - (b.area?.y ?? 0)), [marks]); let chapter = "";
  return <Panel side="right" title="Highlights and notes" onClose={onClose}>
    {!list.length && <p className="hint">Nothing here yet. Select some text to highlight it or write a note.</p>}
    <ul className="nl">{list.map((m) => { const c = chapterAt(book.toc, m)?.title ?? "", head = c !== chapter; chapter = c; return <li key={m.id}>{head && <h3>{c}</h3>}{editing === m.id ? <Editor mark={m} saved={saved} onChange={onChange} onDone={() => onEdit(null)} onDelete={() => { onDelete(m); onEdit(null); }} />
      : <div className={`n ${colorName[m.color]}`}><button type="button" className="quote" onClick={() => onGo(m)}><blockquote>{m.area && !m.quote ? "Figure" : m.quote}</blockquote></button>{m.note && <p className="nn">{m.note}</p>}<span className="meta">p. {pager.pageOf(m)}<button type="button" className="lnk" onClick={() => onEdit(m.id)}>{m.note ? "Edit note" : "Add a note"}</button></span></div>}</li>; })}</ul>
  </Panel>;
}
function Editor({ mark, onChange, onDone, onDelete, saved }: { mark: Mark; onChange(m: Mark): void; onDone(): void; onDelete(): void; saved: boolean }) {
  const [text, setText] = useState(mark.note), area = useRef<HTMLTextAreaElement>(null), latest = useRef({ text, mark }), sent = useRef(mark.note); latest.current = { text, mark };
  const save = () => { const { text: t, mark: m } = latest.current; if (t !== sent.current) { sent.current = t; onChange({ ...m, note: t }); } };
  useEffect(() => { area.current?.focus({ preventScroll: true }); area.current?.scrollIntoView({ block: "center" }); return save; }, []); // Leaving in any way keeps the text.
  useEffect(() => { const t = setTimeout(save, 500); return () => clearTimeout(t); }, [text]);
  return <div className={`n editing ${colorName[mark.color]}`}><blockquote>{mark.area && !mark.quote ? "Figure" : mark.quote}</blockquote><textarea ref={area} rows={4} value={text} aria-label="Note" placeholder="Write a note" onChange={(e) => setText(e.target.value)} /><div className="swrow"><Swatches value={mark.color} onPick={(color) => onChange({ ...mark, note: text, color })} /><span className="saved" role="status">{text !== sent.current ? "Saving" : saved ? "Saved" : "Kept on this device"}</span></div><div className="ends"><button type="button" className="lnk danger" onClick={onDelete}>Delete highlight</button><button type="button" className="btn solid" onClick={onDone}>Done</button></div></div>;
}

const THEMES = [["paper", "Paper"], ["sepia", "Sepia"], ["dusk", "Dusk"], ["black", "Black"]] as const;
export function Look({ book, asText, chinese, prefs, device, onPrefs, onDevice, onClose }: { book: BookDetail; /** A PDF that is read as text. */ asText: boolean; chinese: boolean; prefs: Prefs; device: DevicePrefs; onPrefs(p: Partial<Prefs>): void; onDevice(p: Partial<DevicePrefs>): void; onClose(): void }) {
  const theme = <Choice legend="Theme" className="themes" value={prefs.theme} onPick={(v) => onPrefs({ theme: v })} options={THEMES.map(([value, label]) => ({ value, label, className: `th-${value}` }))} />;
  const as = book.text && <Choice legend="Read as" value={device.pdfAs} onPick={(v) => onDevice({ pdfAs: v })} options={[{ value: "page", label: "Page" }, { value: "text", label: "Text" }]} />;
  const colour = (legend: string) => <Choice legend={legend} value={device.asPrinted ? "p" : "t"} onPick={(v) => onDevice({ asPrinted: v === "p" })} options={[{ value: "t", label: "Match theme" }, { value: "p", label: "As printed" }]} />;
  if (book.format === "pdf" && !asText) return <Panel side="right" title="Page view" onClose={onClose}><div className="set">{as}
    <Choice legend="Show" className="views" value={device.pdfView} onPick={(v) => onDevice({ pdfView: v })} options={([["auto", "Automatic", "One column on a phone, full width elsewhere"], ["page", "Whole page", "See the layout at once"], ["width", "Full width", "White margins trimmed"], ["column", "One column", "In reading order, for two-column papers"]] as const).map(([value, a, b]) => ({ value, label: <><b>{a}</b><small>{b}</small></> }))} />
    {colour("Page colour")}{theme}<p className="hint">A PDF keeps its own typeface and layout. Pinch, or Ctrl and scroll, to zoom.</p></div></Panel>;
  const vertical = device.vertical[book.id] ?? book.vertical;
  return <Panel side="right" title="Text and theme" onClose={onClose}><div className="set">{as}{theme}
    <Choice legend="Size" className="seg sizes" value={device.size} onPick={(v) => onDevice({ size: v })} options={[0, 1, 2, 3, 4].map((v) => ({ value: v, label: <span aria-label={`Size ${v + 1}`}>{chinese ? "文" : "A"}</span>, className: `fs-${v + 1}` }))} />
    {chinese ? <><Choice legend="Typeface" value={prefs.chineseFont} onPick={(v) => onPrefs({ chineseFont: v })} options={[{ value: "song", label: "宋體" }, { value: "hei", label: "黑體" }, { value: "kai", label: "楷體" }]} />
      {!asText && <Choice legend="Direction" value={vertical ? "v" : "h"} onPick={(v) => onDevice({ vertical: { ...device.vertical, [book.id]: v === "v" } })} options={[{ value: "h", label: "Across" }, { value: "v", label: "Down 直排" }]} />}
      <Choice legend="Characters" value={device.script[book.id] ?? "as-is"} onPick={(v) => onDevice({ script: { ...device.script, [book.id]: v } })} options={[{ value: "as-is", label: "As printed" }, { value: "tw", label: "繁體" }, { value: "cn", label: "简体" }]} /></>
      : <Choice legend="Typeface" value={prefs.font} onPick={(v) => onPrefs({ font: v })} options={[{ value: "charter", label: "Charter", className: "ff-charter" }, { value: "palatino", label: "Palatino", className: "ff-palatino" }, { value: "sans", label: "Sans" }]} />}
    <Choice legend="Line spacing" value={device.spacing} onPick={(v) => onDevice({ spacing: v })} options={["Tight", "Normal", "Open"].map((label, value) => ({ value, label }))} />
    <Choice legend="Margins" value={device.margin} onPick={(v) => onDevice({ margin: v })} options={["Narrow", "Normal", "Wide"].map((label, value) => ({ value, label }))} />
    <Choice legend="Movement" value={device.flow} onPick={(v) => onDevice({ flow: v })} options={[{ value: "pages", label: "Turn pages" }, { value: "scroll", label: "Scroll" }]} />
    {device.flow === "pages" && <Choice legend="Page turn" value={device.turn} onPick={(v) => onDevice({ turn: v })} options={[{ value: "slide", label: "Slide" }, { value: "decode", label: "Decode" }]} />}{asText && colour("Figures")}</div></Panel>;
}
