import { initKf8File, initMobiFile } from "@lingo-reader/mobi-parser";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { TocItem } from "../../shared/types.ts";
import { ImportError, type ImportedBook } from "./book.ts";
import { cleanCss, cleanHtml } from "./clean.ts";
import { finish } from "./epub.ts";

interface Parsed { getSpine(): { id: string }[]; loadChapter(id: string): { html: string; css: { href: string }[] } | undefined; getToc(): Toc[]; getCoverImage(): string; getMetadata(): { title: string; author: string[]; language: string }; resolveHref(href: string): { id: string; selector: string } | undefined; destroy(): void }
interface Toc { label: string; href: string; children?: Toc[] }

export async function importMobi(bytes: Uint8Array): Promise<ImportedBook> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const record = bytes.length > 82 ? view.getUint32(78) : 0;
  if (record && record + 14 < bytes.length && view.getUint16(record + 12) !== 0) throw new ImportError("This book is copy-protected by the store it came from, so it cannot be opened here.");
  const dir = await mkdtemp(join(tmpdir(), "relay-reader-"));
  try {
    let book: Parsed | null = null;
    // A file can hold the newer KF8 form, the older one, or both.
    for (const init of [initKf8File, initMobiFile]) if (!book) try {
      const b = await init(bytes, dir) as unknown as Parsed & { replace?(s: string): unknown };
      if (init === initKf8File) { const replace = b.replace!.bind(b); b.replace = (s) => replace(s.replace(/<link(?![^>]*kindle:)[^>]*>/gi, "")); } // The parser fails on any other link.
      if (b.getSpine().length && b.loadChapter(b.getSpine()[0].id)) book = b;
    } catch { /* Try the other form. */ }
    if (!book) throw new ImportError("This MOBI or AZW3 file cannot be read. It may be damaged, or a newer Kindle format.");
    const parsed = book, files = new Map<string, Uint8Array>(), wanted = new Set<string>(), sheets = new Set<string>(); const css: string[] = []; let vertical = false;
    const image = (src: string) => { if (!src.startsWith(dir)) return null; const name = basename(src); if (!/^[\w.-]+\.(jpe?g|png|gif|webp|svg)$/i.test(name)) return null; wanted.add(name); return name; };
    const idOf = (selector: string) => /\[(?:id|name|aid)="?([^"\]]+)"?\]|^#(.+)$/.exec(selector)?.slice(1).find(Boolean) ?? "";
    const link = (href: string) => { if (/^(https?|mailto):/i.test(href)) return null; try { const to = parsed.resolveHref(href); return to ? `${to.id}#${idOf(to.selector)}` : null; } catch { return null; } };
    const sections = [];
    for (const { id } of parsed.getSpine()) {
      const chapter = parsed.loadChapter(id); if (!chapter) continue;
      for (const { href } of chapter.css) if (href.startsWith(dir) && !sheets.has(href)) { sheets.add(href); const c = cleanCss(await readFile(href, "utf8").catch(() => "")); css.push(c.css); vertical ||= c.vertical; }
      sections.push({ path: String(id), clean: cleanHtml(chapter.html, { image, link }) });
    }
    const { html, texts, at } = finish(sections); const toc: TocItem[] = [];
    const walk = (list: Toc[], depth: number): void => { for (const t of list) { const href = link(t.href), to = href ? at(href) : null; if (to && t.label.trim()) toc.push({ title: t.label.trim(), depth, ...to }); walk(t.children ?? [], depth + 1); } };
    walk(parsed.getToc() ?? [], 0);
    if (!toc.length) sections.forEach((x, s) => { if (x.clean.heading) toc.push({ title: x.clean.heading, depth: 0, s, o: 0 }); });
    const coverPath = parsed.getCoverImage(), cover = coverPath ? image(coverPath) : null;
    for (const name of wanted) { const data = await readFile(join(dir, name)).catch(() => null); if (data) files.set(name, data); }
    const meta = parsed.getMetadata();
    return { title: meta.title || "Untitled", author: meta.author.join(", "), language: meta.language, vertical, html, texts, toc, css: css.join("\n"), files, cover };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
