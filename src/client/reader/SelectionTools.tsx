import type { ReactNode } from "react";
import type { Color } from "../../shared/types.ts";
import type { Selected } from "../surface.ts";
import { Icon, Swatches, type IconName } from "../ui.tsx";

interface Props { selected: Selected; /** The reader, which the tools are placed in. */ within: HTMLElement; onHighlight(c: Color): void; onNote(): void; /** Missing where nothing can be asked. */ onAsk?(): void; onCopy(): void }
/** What can be done with the selection. The tools keep clear of the end the user moved last: beside it on a wide screen;
 *  on a touch screen along the top or the bottom, whichever is farther from it. */
export function SelectionTools({ selected, within, onHighlight, onNote, onAsk, onCopy }: Props) {
  const { at, area } = selected, h = within.getBoundingClientRect(); let place = "", style: Record<string, string> = {};
  if (at) {
    const { rect: r, side } = at, below = side === "end" ? r.bottom + 60 < h.bottom : r.top - 60 < h.top; if ((side === "end" ? r.bottom : r.top) > h.top + h.height / 2) place = "high";
    place += " beside"; style = { "--left": `${Math.max(12, Math.min(h.width - 470, r.right - h.left - 220))}px`, "--top": `${(below ? r.bottom + 10 : r.top - 60) - h.top}px` };
  }
  return <div className={`selbar ${place}`} role="toolbar" aria-label={area ? "Selected figure" : "Selected text"} style={style}>
    <Swatches onPick={onHighlight} /><span className="div" />
    <Act icon="note" onClick={onNote}>Note</Act>{onAsk && <Act icon="ask" onClick={onAsk}>Ask</Act>}<Act icon="copy" onClick={onCopy}>{area ? "Copy image" : "Copy"}</Act>
  </div>;
}
/** Pressing a tool leaves the selection as it is. */
const Act = ({ icon, onClick, children }: { icon: IconName; onClick(): void; children: ReactNode }) => <button type="button" className="act" onPointerDown={(e) => e.preventDefault()} onClick={onClick}><Icon name={icon} />{children}</button>;
