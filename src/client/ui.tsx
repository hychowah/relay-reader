import { useEffect, useRef, type ReactNode } from "react";
import { COLORS, type Color } from "../shared/types.ts";
import { colorName } from "./surface.ts";

const PATHS = {
  more: <><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>, back: <path d="M15 5l-7 7 7 7" />, fwd: <path d="M9 5l7 7-7 7" />, list: <path d="M4 6h16M4 12h10M4 18h13" />, search: <><circle cx="11" cy="11" r="6" /><path d="M16 16l4.5 4.5" /></>, mark: <path d="M7 4h10v16l-5-4-5 4z" />, note: <path d="M5 4h14v11l-5 5H5zM14 20v-5h5M8.500 9h7" />, aa: <><path d="M2.500 18L8 5l5.500 13M4.500 13.500h7" /><circle cx="18" cy="15" r="3" /><path d="M21 11.500V18" /></>, plus: <path d="M12 5v14M5 12h14" />, books: <path d="M4 4h4v16H4zM8 4h4v16H8zM13 5l4-1 3.500 15.500-4 1z" />, copy: <path d="M9 9h11v11H9zM5 15H4V4h11v1" />, x: <path d="M6 6l12 12M18 6L6 18" />, sync: <path d="M5 12a7 7 0 0112-5l2 2M19 4v5h-5M19 12a7 7 0 01-12 5l-2-2M5 20v-5h5" />, off: <path d="M4 4l16 16M8.500 15.500a5 5 0 017 0M5 12a10 10 0 014-2.500M19 12a10 10 0 00-6-3" />, check: <path d="M5 12.500l4.500 4.500L19 7.500" />, ask: <path d="M4 5h16v11h-9l-5 4v-4H4zM8.500 10.500h7" />, box: <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z" />,
};
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;
export const IconButton = ({ name, label, onClick, on, children }: { name: IconName; label: string; onClick(): void; on?: boolean; children?: ReactNode }) => <button type="button" className={`ib${on ? " on" : ""}${children ? " txt" : ""}`} aria-label={label} title={label} aria-pressed={on} onClick={onClick}><Icon name={name} />{children}</button>;
export const Swatches = ({ value, onPick }: { value?: Color; onPick(c: Color): void }) => <>{COLORS.map((c) => <button type="button" key={c} className={`sw ${colorName[c]}${value === c ? " on" : ""}`} aria-label={value === undefined ? `Highlight ${c}` : `Make it ${c}`} aria-pressed={value === undefined ? undefined : value === c} onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(c)} />)}</>;
export function Choice<T extends string | number>({ legend, value, options, onPick, className = "seg" }: { legend: string; value: T; options: { value: T; label: ReactNode; className?: string }[]; onPick(v: T): void; className?: string }) {
  return <fieldset className={className}><legend>{legend}</legend><div className="row">{options.map((o) => <button type="button" key={o.value} className={`opt ${o.className ?? ""}${o.value === value ? " on" : ""}`} aria-pressed={o.value === value} onClick={() => onPick(o.value)}>{o.label}</button>)}</div></fieldset>;
}
export function Panel({ side, title, onClose, children, tools }: { side: "left" | "right"; title: ReactNode; onClose(): void; children: ReactNode; tools?: ReactNode }) {
  const ref = useRef<HTMLElement>(null); useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <aside className={`panel ${side}`} ref={ref} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}><header>{typeof title === "string" ? <h2>{title}</h2> : title}{tools}<IconButton name="x" label="Close" onClick={onClose} /></header><div className="pbody">{children}</div></aside>;
}
/** Asks in the page, because Relay's frame does not show the browser's own dialogs. */
export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null); useEffect(() => { const before = document.activeElement as HTMLElement | null; (ref.current?.querySelector<HTMLElement>("input,[data-first]") ?? ref.current)?.focus(); return () => before?.focus?.(); }, []);
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}><h2>{title}</h2>{children}</div></div>;
}
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Not allowed without HTTPS; the older way still works. */ }
  const t = document.createElement("textarea"); t.value = text; t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); t.select(); const ok = document.execCommand("copy"); t.remove(); return ok;
}
export const ago = (at: number) => { const d = new Date(at), today = new Date().setHours(0, 0, 0, 0), time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); return at >= today ? `today at ${time}` : at >= today - 864e5 ? `yesterday at ${time}` : d.toLocaleDateString([], { day: "numeric", month: "long" }); };
