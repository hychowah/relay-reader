// Inside Relay: tells the agent what is on screen, and shows what the agent asks for.
// Intent: viewId "reader", state {bookId}, targetIds as `targetId` in shared/text.ts writes them; or viewId "library" or "notebook".
import { parseTarget } from "../shared/text.ts";
import type { Target } from "../shared/types.ts";

export interface Intent { viewId: string; state?: { bookId?: unknown; [k: string]: unknown }; targetIds?: string[]; explanation?: string }
export interface Context { viewId: "library" | "notebook" | "reader"; state: Record<string, unknown>; selection?: string }
interface Bridge { updateContext(c: Context): void; ask?(): void; recordActivity?(name: string, outcome: { phase: "started" | "succeeded" | "failed"; code?: string }): void }
declare global { interface Window { RelayApp?: { connect(o: { token: string; parentOrigin: string; getContext(): Context; getExplanationTarget(i: Intent): Element | null; present(i: Intent, o: { signal: AbortSignal }): Promise<Context> }): Bridge } } }
export interface Presenter { context(): Context; open(view: "library" | "notebook"): Promise<void>; show(bookId: string, targets: Target[], explanation: string, signal: AbortSignal): Promise<void>; target(): Element | null }

const params = new URLSearchParams(location.search), origin = params.get("parentOrigin"), token = params.get("token");
export const inRelay = location.pathname === "/_relay/view" && window.parent !== window && !!origin && !!token;
let bridge: Bridge | null = null, presenter: Presenter | null = null, presenting = false, timer = 0, last = "";
export function setPresenter(p: Presenter) { presenter = p; }
export const canAsk = () => !!bridge?.ask;
/** Opens Relay's chat, ready to type. The selection goes with the question as part of the context. */
export const ask = () => bridge?.ask?.();

/** Everything a Relay bug recording can say about the reader. Fixed names only: never titles, searches or note text.
 *  `book.open` ends when the reader is up, `book.render` when its first page shows. Marks count once they are applied
 *  on this device; trouble in sending them shows as `change.send` or `connection`. */
type Activity = "book.open" | "book.render" | "book.import" | "page.turn" | "page.jump" | "passage.show" | "book.search" | "library.search" | "notebook.load"
  | "highlight.save" | "highlight.remove" | "note.save" | "bookmark.save" | "bookmark.remove" | "change.send" | "connection";
/** The reason for a failure, from the error's HTTP status if it has one. The message stays here: it can hold book data. */
function reason(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status; if (typeof status !== "number") return "unexpected";
  return status === 0 ? "unreachable" : status >= 500 ? "server-error" : status >= 400 ? "refused" : "unexpected";
}
const failed = (name: Activity, code: string) => bridge?.recordActivity?.(name, { phase: "failed", code });
/** An action that has been applied or, given the error, a failure the reader handled. */
export function record(name: Activity, error?: unknown) { if (error === undefined) bridge?.recordActivity?.(name, { phase: "succeeded" }); else failed(name, reason(error)); }
/** Slow work: records its start and its end, and passes on its result or error unchanged. It ends as
 *  `interrupted` as soon as its signal is aborted, since work that was given up may never settle. */
export async function tracked<T>(name: Activity, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const stop = () => failed(name, "interrupted"); bridge?.recordActivity?.(name, { phase: "started" });
  if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
  try { const result = await work(); if (!signal?.aborted) record(name); return result; }
  catch (error) { if (!signal?.aborted) failed(name, reason(error)); throw error; }
  finally { signal?.removeEventListener("abort", stop); }
}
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
          const targets = (intent.targetIds ?? []).map((t) => { const s = parseTarget(t); if (!s) throw new Error(`'${t}' is not a target. Use one that an operation returned.`); return s; });
          const current = presenter!.context().state.bookId, id = intent.state?.bookId ?? current; if (typeof id !== "string") throw new Error("Pass state.bookId; no book is open."); await presenter!.show(id, targets, intent.explanation ?? "", signal);
        } else throw new Error("Use viewId 'reader', 'library' or 'notebook'.");
        const c = presenter!.context(); last = JSON.stringify(c); return c;
      } finally { presenting = false; }
    },
  }); };
  document.head.append(script);
}
