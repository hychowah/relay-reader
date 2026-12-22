import { useMemo } from "react";
import { type Pager } from "../../shared/text.ts";
import type { BookDetail, Mark, Position } from "../../shared/types.ts";
import { colorName } from "../surface.ts";

/** The book's edge: chapters by length, your place, highlights and bookmarks. Tap it to jump. */
export function Strip({ book, pager, at, marks, onJump }: { book: BookDetail; pager: Pager; at: Position; marks: Mark[]; onJump(p: Position): void }) {
  const here = pager.fractionOf(at);
  const chapters = useMemo(() => { const top = book.toc.filter((t) => t.depth === 0), marksAt = [...new Set([0, ...top.map((t) => pager.fractionOf(t))])].sort((a, b) => a - b).filter((f) => f < 1); return marksAt.slice(0, 80).map((f, i, all) => ({ from: f, to: all[i + 1] ?? 1 })).filter((c) => c.to - c.from > 0.0005); }, [book.toc, pager]);
  const jump = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); onJump(pager.at((e.clientX - r.left) / r.width)); };
  return <div className="strip" role="slider" tabIndex={0} aria-label="Place in the book" aria-valuemin={1} aria-valuemax={pager.pages} aria-valuenow={pager.pageOf(at)} aria-valuetext={`Page ${pager.pageOf(at)} of ${pager.pages}`} onClick={jump}
    onKeyDown={(e) => { const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (step) { e.preventDefault(); e.stopPropagation(); onJump(pager.at(here + step * 0.01)); } }}>
    <div className="segs">{chapters.map((c) => <i key={c.from} style={{ flex: c.to - c.from, background: here >= c.to ? "var(--soft)" : here > c.from ? `linear-gradient(90deg, var(--soft) ${((here - c.from) / (c.to - c.from)) * 100}%, var(--line) 0)` : undefined }} />)}</div>
    {marks.map((m) => <b key={m.id} className={m.kind === "bookmark" ? "bm" : `m ${colorName[m.color]}`} style={{ left: `${pager.fractionOf(m) * 100}%` }} />)}
    <b className="here" style={{ left: `${here * 100}%` }} />
  </div>;
}
