// What the server and the page agree on. A position is a section (a chapter file, or a PDF page) and an offset into
// that section's text: the text nodes of its cleaned HTML joined, or `pageText` for a PDF page.
export interface Position { s: number; o: number }
export interface Span { s: number; o: number; e: number }
/** A part of a PDF page, in points from its top left. */
export interface Area { x: number; y: number; w: number; h: number }
/** What can be shown: words, or with `area` a part of a PDF page, such as a table or a figure. */
export interface Target extends Span { area?: Area | null }

export type Format = "epub" | "mobi" | "azw3" | "txt" | "pdf";
export interface TocItem { title: string; depth: number; s: number; o: number }
export type ReadingState = "new" | "reading" | "done";

/** How far a PDF is with the better text that Relay's agent searches: `pages` counts those read so far, `doubts` the places whose numbers need a look. */
export interface TranscriptState { state: "none" | "waiting" | "working" | "ready" | "failed"; pages?: number; doubts?: number; reason?: string }
/** A place whose numbers may have been misread. */
export interface Doubt { target: string; page: number; name: string; doubt: string }

export interface BookSummary {
  id: string; title: string; author: string; language: string; format: Format; addedAt: number; cover: boolean;
  /** Pages of a PDF, or pages counted from the length of the text, so the number is the same on every device. */
  pages: number; page: number; fraction: number; finished: boolean; state: ReadingState; collections: string[];
  readAt: number | null; device: string | null; marks: number;
  /** Left out for a book that cannot have a transcript. */
  transcript?: TranscriptState;
}
export interface Progress extends Position { device: string; deviceName: string; at: number }
export interface BookDetail extends BookSummary {
  /** Length of each section's text. */
  lengths: number[]; toc: TocItem[]; css: string; vertical: boolean; progress: Progress | null; quote: string;
  /** For a PDF that is prepared: how to read it as text. */
  text?: TextView;
}
/** `starts` has the page on which each chapter starts. `version` names what the chapters hold: it changes when they do. */
export interface TextView { version: number; starts: number[]; language: "zh" | "" }

export const COLORS = ["yellow", "blue", "pink", "orange"] as const;
export type Color = (typeof COLORS)[number];
export interface Mark extends Span {
  id: string; bookId: string; kind: "highlight" | "bookmark"; color: Color; quote: string; note: string; area: Area | null;
  /** Grows with each change of the note, so two devices' changes can be told apart. */
  noteRev: number; createdAt: number; updatedAt: number;
}
export interface MarkInput extends Span { bookId: string; kind: Mark["kind"]; color: Color; quote: string; note: string; area: Area | null; noteRev: number }
export interface Hit extends Span { before: string; match: string; after: string; page: number; chapter: string }
export interface Prefs { theme: "paper" | "sepia" | "dusk" | "black"; font: "charter" | "palatino" | "sans"; chineseFont: "song" | "hei" | "kai" }
export const DEFAULT_PREFS: Prefs = { theme: "paper", font: "charter", chineseFont: "song" };
export type ServerEvent = { type: "library" } | { type: "marks"; bookId: string } | { type: "progress"; bookId: string; progress: Progress } | { type: "prefs"; prefs: Prefs };
