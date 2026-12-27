import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { chapterAt, pager as makePager, pageSize, targetId } from "../../shared/text.ts";
import type { BookDetail, Color, Mark, Position, Prefs, Progress, ServerEvent, Span, Target } from "../../shared/types.ts";
import { api } from "../api.ts";
import { BookPage, type TextLook } from "../book/BookPage.tsx";
import { TextPage } from "../book/TextPage.tsx";
import { deviceId, deviceName, MARGINS, newId, recall, remember, SIZES, SPACINGS, type DevicePrefs } from "../device.ts";
import type { PdfPage } from "../pdf/PdfPage.tsx";
import { ask, canAsk, inRelay, record, tracked } from "../relay.ts";
import { converter } from "../script.ts";
import type { Place, Selected, Surface } from "../surface.ts";
import { outbox, useConnection, useServerEvents } from "../sync.ts";
import { ago, copyText, Icon, IconButton } from "../ui.tsx";
import { Contents, Look, Notes } from "./panels.tsx";
import { SelectionTools } from "./SelectionTools.tsx";
import { Strip } from "./Strip.tsx";

/** What the agent can do with an open book. */
export interface ReaderHandle { /** The user's own way in from a search result or a note. */ jump(p: Position | Target): Promise<void>; show(targets: Target[], explanation: string, signal: AbortSignal): Promise<void>; context(): Record<string, unknown>; selection(): string | undefined; target(): Element | null }
type PanelName = "contents" | "notes" | "look" | null;
/** Away from the reading place. The agent's pages never count as read; your own jump counts once you read on from it. */
interface Away { by: "agent" | "you"; home: Position; explanation: string; target: Target | null }
interface Props { ref: Ref<ReaderHandle>; book: BookDetail; /** Set whenever the book is a PDF. */ PdfPage: typeof PdfPage | null; prefs: Prefs; device: DevicePrefs; onPrefs(p: Partial<Prefs>): void; onDevice(p: Partial<DevicePrefs>): void; onClose(): void; onChanged(): void }

const CHARTER = 'Charter, "Bitstream Charter", "Sitka Text", Cambria, "Noto Serif", Georgia, serif', FONTS = { charter: CHARTER, palatino: '"Palatino Linotype", Palatino, P052, "Book Antiqua", serif', sans: '"Avenir Next", "Segoe UI", Roboto, sans-serif' };
// The last names before the generic one keep vertical text apart where the system's own fallback font has no vertical spacing.
const CHINESE = { song: '"Songti TC", "Noto Serif CJK TC", "Noto Serif TC", "Noto Serif CJK SC", PMingLiU, SimSun, "Microsoft JhengHei", "Microsoft YaHei", "Droid Sans Fallback", serif', hei: '"PingFang TC", "Noto Sans CJK TC", "Microsoft JhengHei", "Microsoft YaHei", "Droid Sans Fallback", sans-serif', kai: '"Kaiti TC", BiauKai, DFKai-SB, KaiTi, STKaiti, "Microsoft JhengHei", "Microsoft YaHei", "Droid Sans Fallback", serif' };

export function Reader({ ref, book, PdfPage, prefs, device, onPrefs, onDevice, onClose, onChanged }: Props) {
  const page = useRef<Surface>(null), root = useRef<HTMLElement>(null), pdf = book.format === "pdf", asText = pdf && !!book.text && device.pdfAs === "text", chinese = pdf ? asText && book.text!.language === "zh" : /^(zh|yue|cmn)/i.test(book.language);
  const pager = useMemo(() => makePager(book.lengths, pdf ? null : book.pages > 1 ? Math.max(1, Math.ceil(book.lengths.reduce((a, b) => a + b, 0) / book.pages)) : pageSize("")), [book, pdf]);
  const [marks, setMarks] = useState<Mark[]>([]), [place, setPlace] = useState<Place>({ from: book.progress ?? { s: 0, o: 0 }, to: book.progress ?? { s: 0, o: 0 } });
  const [panel, setPanel] = useState<PanelName>(null), [tab, setTab] = useState<"toc" | "bookmarks" | "find">("toc"), [editing, setEditing] = useState<string | null>(null), [bars, setBars] = useState(false), [selected, setSelected] = useState<Selected | null>(null), [away, setAwayState] = useState<Away | null>(null), [boxing, setBoxing] = useState(false), [convert, setConvert] = useState<((s: string) => string) | null>(null);
  const [moved, setMoved] = useState<{ text: string; back: Position | null; go?: Position } | null>(null), [toast, setToast] = useState(""), link = useConnection();
  const now = useRef({ place, away, selected, marks }); now.current = { place, away, selected, marks }; const started = useRef(Promise.withResolvers<void>());
  const setAway = (a: Away | null) => { now.current.away = a; setAwayState(a); };
  const say = useCallback((t: string) => { setToast(t); setTimeout(() => setToast((x) => x === t ? "" : x), 2600); }, []);

  const save = useCallback((p: Position) => { const at = Date.now(); remember(`place.${book.id}`, { s: p.s, o: p.o }); outbox.progress(book.id, { s: p.s, o: p.o, at, device: deviceId, deviceName }); }, [book.id]);
  const load = useCallback(() => { api.marks(book.id).then((m) => setMarks(outbox.over(book.id, m)), () => setMarks((m) => outbox.over(book.id, m))); }, [book.id]);
  useEffect(() => {
    load(); const from = book.progress, mine = recall<Position | null>(`place.${book.id}`, null), closed = new AbortController(); void tracked("book.render", () => page.current!.goTo(from ?? { s: 0, o: 0 }), closed.signal).finally(() => started.current.resolve());
    if (from && from.device !== deviceId) setMoved({ text: `Opened at your latest page, read on ${from.deviceName} ${ago(from.at)}.`, back: mine && pager.pageOf(mine) !== pager.pageOf(from) ? mine : null });
    return () => closed.abort();
  }, [book.id]);
  // Fetch the rest of the book quietly, so it stays readable if the connection drops.
  useEffect(() => {
    if (pdf && !asText) return; let on = true; api.forget(book.id); const count = asText ? book.text!.starts.length : book.lengths.length;
    void (async () => { await new Promise((ok) => setTimeout(ok, 1500)); for (let s = 0; on && s < count; s++) await (asText ? api.chapter(book.id, book.text!.version, s) : api.section(book.id, s)).catch(() => {}); })(); return () => { on = false; };
  }, [book.id, asText]);
  // Page or Text: the other view opens at the same place, or at what the user wants to see there.
  const shows = useRef(asText), then = useRef<Target | null>(null);
  /** Where the user stands: what a jump asked for, or where a turned page starts. A screen often starts before the first, so another view opens here and not where the screen starts. */
  const stands = useRef<Position | Target>(book.progress ?? { s: 0, o: 0 }), aim = useRef<Position | Target | null>(null);
  /** Makes a jump. The user stands at `to` once the page is there: a jump that fails on its way moves nobody. */
  const land = async (to: Position | Target, go: () => Promise<unknown>) => {
    const mine = { ...to }; aim.current = mine;
    try { await go(); } catch (e) { if (aim.current !== mine && stands.current === mine) stands.current = now.current.place.from; throw e; } finally { if (aim.current === mine) aim.current = null; }
  };
  useEffect(() => { if (shows.current === asText) return; shows.current = asText; const t = then.current; then.current = null; setBoxing(false); select(null); void move(t ?? stands.current, t ?? undefined); }, [asText]);
  useServerEvents(useCallback((e: ServerEvent) => {
    if (e.type === "library" || (e.type === "marks" && e.bookId === book.id)) load();
    if (e.type === "progress" && e.bookId === book.id && e.progress.device !== deviceId) follow(e.progress);
  }, [book.id, load]));
  const follow = (p: Progress) => {
    const at = now.current.away?.home ?? stands.current; if (pager.pageOf(p) === pager.pageOf(at)) return;
    // Someone looking at this screen is not moved under their eyes; a screen nobody looks at follows along.
    if (document.hidden && !now.current.away) { if (page.current) void move(p); setMoved({ text: `Moved to page ${pager.pageOf(p)}, read on ${p.deviceName}.`, back: at }); } else setMoved({ text: `You read to page ${pager.pageOf(p)} on ${p.deviceName}.`, back: null, go: p });
  };
  const script = chinese ? device.script[book.id] ?? "as-is" : "as-is";
  useEffect(() => { let on = true; if (script === "as-is") setConvert(null); else converter(script).then((f) => { if (on) setConvert(() => f); }, () => say("The other script could not be loaded.")); return () => { on = false; }; }, [script]);

  const onPlace = (p: Place, by: "user" | "jump" | "layout") => {
    const last = now.current.place.from; if (by === "user" && (last.s !== p.from.s || last.o !== p.from.o)) record("page.turn");
    now.current.place = p; setPlace(p); if (by === "jump" && aim.current) { stands.current = aim.current; aim.current = null; } if (by !== "user") return; stands.current = p.from; const a = now.current.away;
    if (a?.by === "agent") return; if (a) setAway(null); setMoved(null); save(p.from);
  };
  /** Any move but turning a page or the agent's: to a place, or to words that are then lit. */
  const move = (p: Position, found?: Target) => tracked("page.jump", () => land(found ?? p, () => found ? page.current!.show(found) : page.current!.goTo(p)));
  const jump = async (p: Position, found?: Target) => { await started.current.promise; const { away: a, place: { from } } = now.current, home = a?.home ?? stands.current, was = a?.home ?? from; if (matchMedia("(max-width: 640px)").matches) setPanel(null); setMoved(null); page.current!.unlight(); await move(p, found); if (pager.pageOf(was) !== pager.pageOf(now.current.place.from) || was.s !== now.current.place.from.s) setAway({ by: "you", home, explanation: "", target: null }); };
  const goBack = async () => { const home = now.current.away?.home; setAway(null); page.current!.unlight(); if (home) await move(home); };
  const stay = () => { setAway(null); save(now.current.place.from); page.current!.unlight(); };

  const put = (m: Mark) => { const note = now.current.marks.find((x) => x.id === m.id)?.note ?? ""; setMarks((all) => all.some((x) => x.id === m.id) ? all.map((x) => x.id === m.id ? m : x) : [...all, m]); outbox.mark(m); record(m.kind === "bookmark" ? "bookmark.save" : m.note !== note ? "note.save" : "highlight.save"); };
  const drop = (m: Mark) => { setMarks((all) => all.filter((x) => x.id !== m.id)); outbox.unmark(m); record(m.kind === "bookmark" ? "bookmark.remove" : "highlight.remove"); };
  const make = (over: Partial<Mark> & Span): Mark => ({ id: newId(), bookId: book.id, kind: "highlight", color: "yellow", quote: "", note: "", noteRev: 0, area: null, createdAt: Date.now(), updatedAt: Date.now(), ...over });
  const select = (s: Selected | null) => { now.current.selected = s; setSelected(s); onChanged(); }, unselect = () => { page.current!.clearSelection(); select(null); };
  const highlight = (color: Color, note = false) => { const s = now.current.selected; if (!s) return; const m = make({ ...s.span, color, quote: s.quote.slice(0, 20000), area: s.area }); put(m); unselect(); if (note) { setPanel("notes"); setEditing(m.id); } };
  const bookmark = marks.find((m) => m.kind === "bookmark" && (m.s === place.from.s ? m.o >= place.from.o && (place.to.s > m.s || m.o <= Math.max(place.from.o, place.to.o - (pdf && !asText ? 0 : 1))) : m.s > place.from.s && (m.s < place.to.s || (m.s === place.to.s && m.o < place.to.o))));
  const toggleBookmark = async () => { if (bookmark) return drop(bookmark); const quote = pdf ? "" : (await api.section(book.id, place.from.s).catch(() => "")); const text = quote ? new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml">${quote}</div>`, "application/xhtml+xml").documentElement.textContent!.slice(place.from.o, place.from.o + 90).replace(/\s+/g, " ").trim() : ""; put(make({ ...place.from, e: place.from.o, kind: "bookmark", quote: text })); };
  const askAbout = () => { if (canAsk()) ask(); else say("Your selection is shared with Relay. Ask about it in the chat."); };

  useImperativeHandle(ref, () => ({
    jump: (p) => jump(p, "e" in p && (p.area || p.e > p.o) ? p : undefined),
    show: (targets, explanation, signal) => tracked("passage.show", async () => {
      await started.current.promise; signal.throwIfAborted();
      setPanel((p) => matchMedia("(max-width: 640px)").matches ? null : p); unselect(); setMoved(null); const home = now.current.away?.home ?? stands.current;
      if (!targets.length) return; const target = targets[0]; setAway({ by: "agent", home, explanation, target }); await land(target, () => page.current!.show(target, signal));
    }, signal),
    context() { const { place: p, selected: s, away: a } = now.current; return { bookId: book.id, title: book.title, author: book.author, format: book.format, page: pager.pageOf(p.from), pages: pager.pages, chapter: chapterAt(book.toc, p.from)?.title ?? "", onScreen: targetId({ ...p.from, e: Math.max(p.from.o + 1, p.to.s === p.from.s ? p.to.o : book.lengths[p.from.s]) }), ...(a ? { readingPage: pager.pageOf(a.home) } : {}), ...(s ? { selectionTarget: targetId({ ...s.span, area: s.area }) } : {}) }; },
    selection: () => now.current.selected?.quote || undefined, target: () => { const l = root.current?.querySelector(".lamp"); return l?.querySelector(".lane") ?? l ?? root.current; },
  }), [book, pager]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "f") { e.preventDefault(); setTab("find"); setPanel("contents"); return; } if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).closest?.("input,textarea,select,[role=dialog]")) return; const back = chinese && (device.vertical[book.id] ?? book.vertical);
      if (e.key === "ArrowRight") back ? page.current!.prev() : page.current!.next(); else if (e.key === "ArrowLeft") back ? page.current!.next() : page.current!.prev(); else if (e.key === "PageDown" || (e.key === " " && !e.shiftKey && !(e.target as Element).closest?.("button"))) page.current!.next(); else if (e.key === "PageUp" || (e.key === " " && !(e.target as Element).closest?.("button"))) page.current!.prev();
      else if (e.key === "Escape") { if (panel) setPanel(null); else if (now.current.selected) unselect(); else if (now.current.away) void goBack(); else return; } else return; e.preventDefault();
    };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });

  const toggle = (p: PanelName) => { setPanel(panel === p ? null : p); setEditing(null); }, chapter = chapterAt(book.toc, place.from), size = SIZES[device.size] ?? 19, spacing = SPACINGS[device.spacing] ?? 1.6, margin = MARGINS[device.margin] ?? 72;
  const vertical = chinese && (device.vertical[book.id] ?? book.vertical), family = chinese ? CHINESE[prefs.chineseFont] : FONTS[prefs.font];
  const left = book.toc.filter((t) => t.s > place.from.s || (t.s === place.from.s && t.o > place.from.o))[0], minutes = pdf ? 0 : Math.max(1, Math.round(((left ? pager.fractionOf(left) : 1) - pager.fractionOf(place.from)) * pager.pages * 1.1));
  const look: TextLook = { convert, lang: chinese ? script === "cn" ? "zh-Hans" : script === "tw" ? "zh-Hant" : asText ? "zh" : book.language : book.language || undefined, layout: { scroll: device.flow === "scroll", vertical, gap: vertical ? 40 : 84 }, turn: device.turn, look: `${size}/${spacing}/${family}/${margin}`, style: { fontSize: size, lineHeight: spacing + (chinese ? 0.25 : 0), fontFamily: family } };
  const events = { onPlace, onSelect: select, onMark: (id: string) => { setPanel("notes"); setEditing(id); }, onLink: (p: Position) => void jump(p), onTap: () => setBars((b) => !b) };
  useEffect(onChanged, [place, panel]);
  const copy = async () => { const s = now.current.selected!; if (s.area) say(await page.current!.copyImage!(s.area) === "copied" ? "Image copied" : "Image opened in a new tab"); else say(await copyText(s.quote) ? "Copied" : "Copying is not allowed here"); unselect(); };

  return <section className={`reader${bars ? " bars" : ""}`} ref={root} aria-label={book.title}>
    <header className="rbar"><IconButton name="back" label="Back to the library" onClick={onClose}>Library</IconButton><IconButton name="list" label="Contents, bookmarks and search" on={panel === "contents"} onClick={() => toggle("contents")} /><p className="rt"><b>{book.title}</b><span>{chapter?.title}</span></p>{pdf && !asText && <IconButton name="box" label="Select a figure" on={boxing} onClick={() => setBoxing(!boxing)} />}<button type="button" className={`ib bmk${bookmark ? " on" : ""}`} aria-label={bookmark ? "Remove bookmark" : "Add bookmark"} title={bookmark ? "Remove bookmark" : "Add bookmark"} aria-pressed={!!bookmark} onClick={toggleBookmark}><Icon name="mark" /></button><IconButton name="note" label="Highlights and notes" on={panel === "notes"} onClick={() => toggle("notes")} /><IconButton name="aa" label={pdf && !asText ? "Page view" : "Text and theme"} on={panel === "look"} onClick={() => toggle("look")} /></header>
    {!link.online && <p className="notice" role="status"><Icon name="off" /><span>No connection. Keep reading{link.waiting ? `: ${link.waiting} ${link.waiting === 1 ? "change is" : "changes are"} saved here and will sync when you are back.` : "."}</span></p>}
    {moved && !away && <p className="notice" role="status"><Icon name="sync" /><span>{moved.text}</span>{moved.go && <button type="button" className="lnk" onClick={() => { const p = moved.go!; setMoved(null); void move(p); remember(`place.${book.id}`, { s: p.s, o: p.o }); }}>Go there</button>}{moved.back && <button type="button" className="lnk" onClick={() => { const p = moved.back!; setMoved(null); void move(p).then(() => save(p)); }}>Back to p. {pager.pageOf(moved.back)}</button>}<IconButton name="x" label="Dismiss" onClick={() => setMoved(null)} /></p>}
    <div className="rmain">
      {panel === "contents" && <Contents book={book} pager={pager} at={place.from} marks={marks} tab={tab} onTab={setTab} onGo={(p, f) => void jump(p, f)} onClose={() => setPanel(null)} />}
      <div className="stage" onContextMenu={(e) => {
        if (asText) return; // There the reader has no tools of its own for a selection yet.
        // The phone can request its menu before the reader reports the settled selection.
        const selection = getSelection(), pointer = (e.nativeEvent as PointerEvent).pointerType;
        if (!selection || selection.isCollapsed || !e.currentTarget.contains(selection.anchorNode)) return;
        if (pointer === "touch" || (!pointer && matchMedia("(pointer: coarse)").matches)) e.preventDefault();
      }}>
        <button type="button" className="turn" aria-label={vertical ? "Next page" : "Previous page"} onClick={() => vertical ? page.current!.next() : page.current!.prev()}><Icon name="back" /></button>
        {pdf && !asText ? PdfPage && <PdfPage ref={page} book={book} marks={marks} view={device.pdfView} asPrinted={device.asPrinted} boxing={boxing} onBoxed={() => setBoxing(false)} events={events} />
          : <div className="page" style={{ "--mg": `${margin}px` } as React.CSSProperties}><style>{book.css}</style>{asText ? <TextPage ref={page} book={book} text={book.text!} asPrinted={device.asPrinted} {...look} events={events} onPage={(t) => { then.current = t; onDevice({ pdfAs: "page" }); }} />
            : <BookPage ref={page} source={{ key: book.id, count: book.lengths.length, load: (s) => api.section(book.id, s) }} marks={marks} {...look} events={events} />}</div>}
        <button type="button" className="turn" aria-label={vertical ? "Previous page" : "Next page"} onClick={() => vertical ? page.current!.prev() : page.current!.next()}><Icon name="fwd" /></button></div>
      {panel === "notes" && <Notes book={book} pager={pager} marks={marks} editing={editing} onEdit={setEditing} onChange={put} onDelete={drop} onGo={(p) => void jump(p)} onClose={() => { setPanel(null); setEditing(null); }} saved={link.online && !link.waiting} />}
      {panel === "look" && <Look book={book} asText={asText} chinese={chinese} prefs={prefs} device={device} onPrefs={onPrefs} onDevice={onDevice} onClose={() => setPanel(null)} />}
    </div>
    {away && <div className={`away ${away.by}`} role="status"><p>{away.by === "agent" ? <><b>Shown by Relay</b> <span>Page {pager.pageOf(place.from)}{chapter ? `, ${chapter.title}` : ""}</span></> : <span>Page {pager.pageOf(place.from)}. You were on page {pager.pageOf(away.home)}.</span>}</p><div>{away.by === "agent" && away.explanation && away.target && <button type="button" className="btn" onClick={async () => { const t = away.target!, quote = t.area ? "" : await passage(book, t); put(make({ ...t, area: t.area ?? null, color: "blue", quote, note: away.explanation })); setAway({ ...away, explanation: "" }); say("Saved to your notes"); }}><Icon name="note" />Save as note</button>}{away.by === "agent" && <button type="button" className="btn" onClick={stay}>Read from here</button>}<button type="button" className="btn solid" onClick={() => void goBack()}><Icon name="back" />Back to p. {pager.pageOf(away.home)}</button></div></div>}
    <footer className="edge"><Strip book={book} pager={pager} at={place.from} marks={marks} onJump={(p) => void jump(p)} /><p className="where"><span>{place.label ? <><Columns side={place.label} />{place.label}</> : pdf ? chapter?.title ?? "" : `${minutes} min left in ${left ? "chapter" : "book"}`}</span><span>Page {pager.pageOf(place.from)} of {pager.pages}</span></p></footer>
    {selected && <SelectionTools selected={selected} within={root.current!} onHighlight={highlight} onNote={() => highlight("yellow", true)} onAsk={inRelay && !selected.area ? askAbout : undefined} onCopy={() => void copy()} />}
    <nav className="thumb" aria-label="Reader"><button type="button" onClick={onClose}><Icon name="books" />Library</button><button type="button" onClick={() => toggle("contents")}><Icon name="list" />Contents</button><button type="button" onClick={toggleBookmark} aria-pressed={!!bookmark} className={bookmark ? "bmk on" : "bmk"}><Icon name="mark" />Bookmark</button><button type="button" onClick={() => toggle("notes")}><Icon name="note" />Notes</button>{pdf && !asText && <button type="button" onClick={() => { setBoxing(true); setBars(false); }}><Icon name="box" />Figure</button>}<button type="button" onClick={() => toggle("look")}><Icon name="aa" />{pdf ? "View" : "Text"}</button></nav>
    {toast && <p className="toast" role="status">{toast}</p>}
  </section>;
}
const Columns = ({ side }: { side: string }) => <svg className="colpos" viewBox="0 0 22 28" aria-hidden="true"><path d="M1 1h20v26H1z" fill="none" stroke="currentColor" /><path d="M3.500 4h7v20h-7z" fill="currentColor" opacity={side.startsWith("Right") ? 0.25 : 1} /><path d="M11.500 4h7v20h-7z" fill="currentColor" opacity={side.startsWith("Left") ? 0.25 : 1} /></svg>;
/** The words of a passage, for a note saved from the agent. */
async function passage(book: BookDetail, s: Span): Promise<string> { const r = await fetch(`/api/books/${book.id}/passage?s=${s.s}&o=${s.o}&e=${s.e}`).catch(() => null); return r?.ok ? ((await r.json()) as { text: string }).text.replace(/\s+/g, " ").trim() : ""; }
