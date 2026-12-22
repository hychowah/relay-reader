// What every format becomes: cleaned sections with their text, a contents list, one stylesheet and the pictures.
import type { TocItem } from "../../shared/types.ts";

export interface ImportedBook {
  title: string; author: string; language: string; vertical: boolean;
  /** Cleaned, well-formed HTML; empty for a PDF, which the page draws from the original file. */
  html: string[]; texts: string[]; toc: TocItem[]; css: string;
  files: Map<string, Uint8Array>; cover: string | null;
}
/** The reason is shown to the user. */
export class ImportError extends Error {}
