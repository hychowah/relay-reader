// Preparing a PDF for the Text view and Relay's search: asking for it, how far it is, and the numbers that need a look.
import { useEffect, useState } from "react";
import { parseTarget } from "../../shared/text.ts";
import type { BookSummary, Doubt, Target } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Dialog, Panel } from "../ui.tsx";

/** The line under a book while it is being prepared, or when that failed. A prepared book has no line: its "PDF" label says "PDF · Text". */
export function PrepareLine({ book: { transcript: t, pages } }: { book: BookSummary }) {
  if (t?.state === "waiting") return <span className="bs">Waiting to be prepared</span>;
  if (t?.state === "working") return <span className="bs">{`Preparing, page ${t.pages} of ${pages}`}</span>;
  return t?.state === "failed" ? <span className="bs bad">Could not be prepared</span> : null;
}
/** What the book's menu offers, or null. */
export const prepareAction = ({ transcript: t }: BookSummary) => t?.state === "none" || t?.state === "failed" ? "Prepare for Relay…" : t?.state === "ready" && t.doubts ? `Numbers to check (${t.doubts})` : null;

export function Prepare({ book, onClose, onStart }: { book: BookSummary; onClose(): void; onStart(): void }) {
  return <Dialog title={`Prepare “${book.title}” for Relay?`} onClose={onClose}>{book.transcript?.reason && <p className="notice">{book.transcript.reason}</p>}<p>Your server reads every page, with its tables and equations, so that you can read this book as text on a phone and Relay can answer questions from it. A long book takes an hour or more, and the server's graphics card is busy meanwhile. You can go on reading.</p>{book.transcript?.state === "none" && <p>If you wait, the server does this by itself at night, unless the PDF is a scan.</p>}<div className="ends"><button type="button" className="btn" onClick={onClose}>Not now</button><button type="button" className="btn solid" data-first onClick={onStart}>Prepare</button></div></Dialog>;
}
/** The places whose numbers may have been misread. Each opens on its page. */
export function Doubts({ book, onClose, onOpen }: { book: BookSummary; onClose(): void; onOpen(at: Target): void }) {
  const [doubts, setDoubts] = useState<Doubt[] | null>(null), [error, setError] = useState(""); useEffect(() => { api.doubts(book.id).then(setDoubts, (e: Error) => setError(e.message)); }, [book.id]);
  return <Panel side="right" title="Numbers to check" onClose={onClose}><p className="hint">These numbers in “{book.title}” may have been misread. Relay is told so, and looks at the page before it uses them.</p>{error && <p className="notice" role="alert">{error}</p>}
    <ol className="toc">{doubts?.map((d) => <li key={d.target}><button type="button" onClick={() => onOpen(parseTarget(d.target)!)}><span>{d.name}<small>{d.doubt}</small></span><span className="pg">{d.page}</span></button></li>)}</ol></Panel>;
}
