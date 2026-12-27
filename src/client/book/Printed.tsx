import { useEffect, useRef, useState } from "react";
import { parseTarget } from "../../shared/text.ts";
import type { BookDetail } from "../../shared/types.ts";
import { api } from "../api.ts";
import { IconButton } from "../ui.tsx";

/** Part of a PDF's page as it is printed, over the whole reader. A tap on it makes it large, and back. */
export function Printed({ book, target, doubt, onClose, onPage }: { book: BookDetail; target: string; doubt?: string; onClose(): void; onPage(): void }) {
  const [large, setLarge] = useState(false), ref = useRef<HTMLDivElement>(null); useEffect(() => { ref.current!.focus({ preventScroll: true }); }, []);
  return <div className="part" role="dialog" aria-modal="true" aria-label={`Page ${parseTarget(target)!.s + 1} as printed`} ref={ref} tabIndex={-1} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") onClose(); }}>
    <header><span>Page {parseTarget(target)!.s + 1}</span><button type="button" className="btn" onClick={onPage}>Open the page</button><IconButton name="x" label="Close" onClick={onClose} /></header>
    {doubt && <p role="note">Compare with the page. {doubt}</p>}
    <div className={large ? "large" : ""} onClick={() => setLarge(!large)}><img src={api.part(book.id, target)} alt="Part of the printed page" /></div>
  </div>;
}
