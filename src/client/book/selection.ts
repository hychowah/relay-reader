// What is selected in the open chapter. The browser holds a selection made on one page. Once it is carried over a page it
// is held here as text offsets, because the phone's own handles need both ends on the screen.
import { endOnScreen, selections } from "../selecting.ts";
import type { MovedEnd, Selected } from "../surface.ts";
import type { Flow } from "./flow.ts";

/** The rest of a word written with letters. A Chinese or Japanese character stands by itself. */
const WORD = /^(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}])[\p{L}\p{N}\p{M}]|(?<=\p{L})['’-](?=\p{L}))+/u;

export class BookSelection {
  readonly #host: HTMLElement; readonly #flow: Flow; readonly #report: (s: Selected | null) => void; readonly #stop: () => void; #carried: { s: number; o: number; e: number } | null = null;
  constructor(host: HTMLElement, flow: Flow, report: (s: Selected | null) => void) {
    this.#host = host; this.#flow = flow; this.#report = report;
    this.#stop = selections(host, (sel) => {
      if (this.#carried) return; const o = sel && flow.offset(sel.range.startContainer, sel.range.startOffset), e = sel && flow.offset(sel.range.endContainer, sel.range.endOffset), quote = getSelection()!.toString().trim();
      report(!sel || o === null || e === null || e <= o || !quote ? null : this.#selected(o, e, quote, sel.at));
    });
  }
  destroy() { this.#stop(); this.#drop(); }
  clear() { getSelection()?.removeAllRanges(); this.#drop(); }
  /** Sets the end of a carried selection. False when none is carried, so the tap means what it always does. */
  tap(x: number, y: number): boolean {
    const c = this.#carried; if (!c) return false; let e = this.#flow.endAt(x, y); if (e === null || e <= c.o) return true;
    e += Math.max(0, (WORD.exec(this.#flow.text(e - 1, e + 60))?.[0].length ?? 0) - 1); c.e = e; this.#show(); return true;
  }
  /** Call whenever the page has moved or been laid out again. A carried selection ends with its chapter. */
  placed() { if (!this.#carried) return; if (this.#carried.s === this.#flow.section) this.#show(); else { this.#drop(); this.#report(null); } }

  #selected(o: number, e: number, quote: string, at: MovedEnd | null): Selected { return { span: { s: this.#flow.section, o, e }, quote, area: null, at, carried: !!this.#carried, ...(this.#flow.pageFollows ? { carryOn: () => this.#carryOn(o, e) } : {}) }; }
  #carryOn(o: number, e: number) {
    this.#carried = { s: this.#flow.section, o, e: Math.max(e, this.#flow.place().to.o) }; getSelection()?.removeAllRanges(); this.#flow.body.classList.add("carrying");
    if (this.#flow.pageFollows) void this.#flow.turn(1); else this.#show();
  }
  #show() { const { o, e } = this.#carried!, range = this.#flow.range(o, e)!; if (CSS.highlights) { const drawn = new Highlight(range); drawn.priority = 1; CSS.highlights.set("carried", drawn); } this.#report(this.#selected(o, e, this.#flow.text(o, e).trim(), endOnScreen(range, "end", this.#host))); }
  #drop() { this.#carried = null; CSS.highlights?.delete("carried"); this.#flow.body.classList.remove("carrying"); }
}
