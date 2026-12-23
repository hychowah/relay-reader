import type { ReactNode } from "react";
import type { Color } from "../../shared/types.ts";
import type { Selected } from "../surface.ts";
import { Icon, Swatches, type IconName } from "../ui.tsx";

interface Props { selected: Selected; /** The reader, which the tools are placed in. */ within: HTMLElement; onHighlight(c: Color): void; onNote(): void; /** Missing where nothing can be asked. */ onAsk?(): void; onCopy(): void; onCancel(): void; /** Pages follow each other to the left. */ leftwards: boolean }
/** What can be done with the selection. The tools keep clear of the end the user moved last: beside it on a wide screen;
 *  on a touch screen along the top or the bottom, whichever is farther from it. */
export function SelectionTools({ selected, within, onHighlight, onNote, onAsk, onCopy, onCancel, leftwards }: Props) {
  const { at, area, carried } = selected, h = within.getBoundingClientRect(), tall = carried ? 96 : 60; let place = "", style: Record<string, string> = {};
  if (at) {
    const { rect: r, side } = at, below = side === "end" ? r.bottom + tall < h.bottom : r.top - tall < h.top; if ((side === "end" ? r.bottom : r.top) > h.top + h.height / 2) place = "high";
    place += " beside"; style = { "--left": `${Math.max(12, Math.min(h.width - 590, r.right - h.left - 220))}px`, "--top": `${(below ? r.bottom + 10 : r.top - tall) - h.top}px` };
  }
  const { carryOn } = selected, waiting = carried && !at; // Just carried on: only what the next step needs, so the new page stays readable.
  return <div className={`selbar ${place}`} role="toolbar" aria-label={area ? "Selected figure" : "Selected text"} style={style}>
    {carried && <p className="ends-at" role="status">Tap where it should end{waiting && carryOn && <button type="button" className="lnk" onClick={carryOn}>Next page</button>}<button type="button" className="lnk" onClick={onCancel}>Cancel</button></p>}
    {!waiting && <div className="tools"><Swatches onPick={onHighlight} /><span className="div" />
      {carryOn && <Act icon={leftwards ? "back" : "fwd"} onClick={carryOn}>Next page</Act>}<Act icon="note" onClick={onNote}>Note</Act>{onAsk && <Act icon="ask" onClick={onAsk}>Ask</Act>}<Act icon="copy" onClick={onCopy}>{area ? "Copy image" : "Copy"}</Act></div>}
  </div>;
}
/** Pressing a tool leaves the selection as it is. */
const Act = ({ icon, onClick, children }: { icon: IconName; onClick(): void; children: ReactNode }) => <button type="button" className="act" onPointerDown={(e) => e.preventDefault()} onClick={onClick}><Icon name={icon} />{children}</button>;
