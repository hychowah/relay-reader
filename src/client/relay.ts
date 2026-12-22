// Inside Relay: tells the agent what is on screen, and shows what the agent asks for.
// Intent: viewId "reader", state {bookId}, targetIds ["<section>:<from>-<to>"]; or viewId "library" or "notebook".
import { parseTarget } from "../shared/text.ts";
import type { Span } from "../shared/types.ts";

export interface Intent { viewId: string; state?: { bookId?: unknown; [k: string]: unknown }; targetIds?: string[]; explanation?: string }
export interface Context { viewId: "library" | "notebook" | "reader"; state: Record<string, unknown>; selection?: string }
interface Bridge { updateContext(c: Context): void; ask?(): void; recordActivity?(name: string, outcome: { phase: "started" | "succeeded" | "failed"; code?: string }): void }
declare global { interface Window { RelayApp?: { connect(o: { token: string; parentOrigin: string; getContext(): Context; getExplanationTarget(i: Intent): Element | null; present(i: Intent, o: { signal: AbortSignal }): Promise<Context> }): Bridge } } }
export interface Presenter { context(): Context; open(view: "library" | "notebook"): Promise<void>; show(bookId: string, spans: Span[], explanation: string, signal: AbortSignal): Promise<void>; target(): Element | null }

const params = new URLSearchParams(location.search), origin = params.get("parentOrigin"), token = params.get("token");
export const inRelay = location.pathname === "/_relay/view" && window.parent !== window && !!origin && !!token;
let bridge: Bridge | null = null, presenter: Presenter | null = null, presenting = false, timer = 0, last = "";
export function setPresenter(p: Presenter) { presenter = p; }
export const canAsk = () => !!bridge?.ask;
/** Opens Relay's chat, ready to type. The selection goes with the question as part of the context. */
export const ask = () => bridge?.ask?.();
export const record = (name: string, phase: "started" | "succeeded" | "failed", code?: string) => bridge?.recordActivity?.(name, { phase, ...(code ? { code } : {}) });
/** Relay takes every update as the user taking over, so only the user's own changes are published. */
export function publish() {
  if (!bridge || presenting) return; clearTimeout(timer);
  timer = window.setTimeout(() => { if (presenting || !presenter || !bridge) return; const c = presenter.context(), now = JSON.stringify(c); if (now !== last) { last = now; bridge.updateContext(c); } }, 250);
}
export function connectRelay() {
  if (!inRelay) return; const script = document.createElement("script"); script.src = `${origin}/app-bridge.js`;
  script.onload = () => { bridge = window.RelayApp!.connect({
    token: token!, parentOrigin: origin!, getContext: () => presenter!.context(), getExplanationTarget: () => presenter!.target(),
    async present(intent, { signal }) {
      clearTimeout(timer); presenting = true;
      try {
        if (intent.viewId === "library" || intent.viewId === "notebook") await presenter!.open(intent.viewId);
        else if (intent.viewId === "reader") {
          const spans = (intent.targetIds ?? []).map((t) => { const s = parseTarget(t); if (!s) throw new Error(`'${t}' is not a target. Use one from book.search, book.read or book.passage.`); return s; });
          const current = presenter!.context().state.bookId, id = intent.state?.bookId ?? current; if (typeof id !== "string") throw new Error("Pass state.bookId; no book is open."); await presenter!.show(id, spans, intent.explanation ?? "", signal);
        } else throw new Error("Use viewId 'reader', 'library' or 'notebook'.");
        const c = presenter!.context(); last = JSON.stringify(c); return c;
      } finally { presenting = false; }
    },
  }); };
  document.head.append(script);
}
