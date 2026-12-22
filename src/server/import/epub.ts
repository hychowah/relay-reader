import { DOMParser, type Element } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import { posix } from "node:path";
import type { TocItem } from "../../shared/types.ts";
import { ImportError, type ImportedBook } from "./book.ts";
import { cleanCss, cleanHtml, type Clean } from "./clean.ts";

const FONT_ONLY = /idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/;
const all = (node: { getElementsByTagNameNS(ns: string, name: string): ArrayLike<unknown> }, name: string) => Array.from(node.getElementsByTagNameNS("*", name)) as Element[];
const decode = (path: string) => { try { return decodeURIComponent(path); } catch { return path; } };

/** Joins cleaned sections into a book, once every link's target is known. Links wait as `data-to="path#id"`. */
export function finish(sections: { path: string; clean: Clean }[]): { html: string[]; texts: string[]; at(href: string): { s: number; o: number } | null } {
  const index = new Map(sections.map((x, i) => [x.path, i]));
  const at = (href: string) => { const [path, id] = href.split("#"); const s = index.get(path); return s === undefined ? null : { s, o: (id && sections[s].clean.ids.get(id)) || 0 }; };
  return { at, texts: sections.map((x) => x.clean.text), html: sections.map((x) => x.clean.html.replace(/ data-to="([^"]*)"/g, (_, href: string) => { const to = at(href.replace(/&amp;/g, "&")); return to ? ` data-to="${to.s}:${to.o}"` : ""; })) };
}

export function importEpub(bytes: Uint8Array): ImportedBook {
  let zip: Record<string, Uint8Array>; let size = 0;
  try { zip = unzipSync(bytes, { filter: (f) => { size += f.originalSize; if (size > 1.5e9) throw new ImportError("This file unpacks to more than 1.5 GB."); return true; } }); }
  catch (error) { if (error instanceof ImportError) throw error; throw new ImportError("This file is damaged: it cannot be unpacked."); }
  const read = (path: string) => { const f = zip[path] ?? zip[decode(path)]; return f ? strFromU8(f).replace(/^\ufeff/, "") : null; };
  const xml = (path: string) => { const s = read(path); if (s === null) return null; try { return new DOMParser({ onError: () => {} }).parseFromString(s.replace(/&(?!(amp|lt|gt|quot|apos|#\w+);)/g, "&amp;"), "text/xml"); } catch { return null; } };
  const enc = xml("META-INF/encryption.xml");
  if (zip["META-INF/rights.xml"] || (enc && all(enc, "EncryptionMethod").some((m) => !FONT_ONLY.test(m.getAttribute("Algorithm") ?? "")))) throw new ImportError("This book is copy-protected by the store it came from, so it cannot be opened here.");
  const container = xml("META-INF/container.xml"); const opfPath = container && all(container, "rootfile")[0]?.getAttribute("full-path"); const opf = opfPath ? xml(opfPath) : null;
  if (!opfPath || !opf) throw new ImportError("This is not a readable EPUB: its book description is missing.");
  const base = posix.dirname(opfPath); const join = (from: string, href: string) => posix.normalize(posix.join(from, decode(href)));
  const meta = (name: string) => all(opf, name).map((e) => e.textContent?.replace(/\s+/g, " ").trim() ?? "").filter(Boolean);
  const items = new Map(all(opf, "item").map((e) => [e.getAttribute("id") ?? "", { path: join(base, e.getAttribute("href") ?? ""), type: e.getAttribute("media-type") ?? "", props: (e.getAttribute("properties") ?? "").split(/\s+/) }]));
  const spine = all(opf, "itemref").flatMap((e) => { const item = items.get(e.getAttribute("idref") ?? ""); return item && read(item.path) !== null ? [item.path] : []; });
  if (!spine.length) throw new ImportError("This EPUB has no chapters.");

  const files = new Map<string, Uint8Array>(); const names = new Map<string, string>();
  const keep = (path: string) => { const data = zip[path]; const ext = /\.(jpe?g|png|gif|webp|svg)$/i.exec(path)?.[1].toLowerCase(); if (!data || !ext) return null; if (!names.has(path)) { const name = `${names.size}.${ext}`; names.set(path, name); files.set(name, data); } return names.get(path)!; };
  const css: string[] = []; const seen = new Set<string>(); let vertical = false;
  const addCss = (source: string) => { const c = cleanCss(source); css.push(c.css); vertical ||= c.vertical; };
  const sections = spine.map((path) => {
    const source = read(path)!, dir = posix.dirname(path);
    for (const m of source.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi)) { const p = join(dir, m[1]); if (/\.css$/i.test(p) && !seen.has(p)) { seen.add(p); addCss(read(p) ?? ""); } }
    for (const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) addCss(m[1]);
    return { path, clean: cleanHtml(source, {
      image: (src) => /^\w+:/.test(src) ? null : keep(join(dir, src.split("#")[0])),
      link: (href) => /^\w+:/.test(href) ? null : ((h) => `${h[0] ? join(dir, h[0]) : path}${h[1] ? "#" + decode(h[1]) : ""}`)(href.split("#")),
    }) };
  });
  const { html, texts, at } = finish(sections);

  const toc: TocItem[] = []; const add = (title: string | null | undefined, href: string | null, from: string, depth: number) => { const to = href ? at(((h) => `${h[0] ? join(from, h[0]) : ""}${h[1] ? "#" + decode(h[1]) : ""}`)(href.split("#"))) : null; const t = title?.replace(/\s+/g, " ").trim(); if (to && t) toc.push({ title: t, depth, ...to }); };
  const nav = [...items.values()].find((i) => i.props.includes("nav")), navDoc = nav && xml(nav.path);
  const children = (e: Element, name: string) => Array.from(e.childNodes).filter((n) => (n as Element).localName === name) as Element[];
  if (nav && navDoc) {
    const list = (ol: Element, depth: number): void => { for (const li of children(ol, "li")) { const a = children(li, "a")[0]; add(a?.textContent, a?.getAttribute("href") ?? null, posix.dirname(nav.path), depth); children(li, "ol").forEach((o) => list(o, depth + 1)); } };
    const el = all(navDoc, "nav").find((n) => /\btoc\b/.test(n.getAttribute("epub:type") ?? n.getAttribute("role") ?? "")) ?? all(navDoc, "nav")[0]; if (el) all(el, "ol").slice(0, 1).forEach((o) => list(o, 0));
  }
  const ncx = [...items.values()].find((i) => i.type === "application/x-dtbncx+xml"), ncxDoc = !toc.length && ncx ? xml(ncx.path) : null;
  if (ncx && ncxDoc) { const point = (e: Element, depth: number): void => { for (const p of children(e, "navPoint")) { add(all(p, "text")[0]?.textContent, all(p, "content")[0]?.getAttribute("src") ?? null, posix.dirname(ncx.path), depth); point(p, depth + 1); } }; all(ncxDoc, "navMap").forEach((m) => point(m, 0)); }
  if (!toc.length) sections.forEach((x, s) => { if (x.clean.heading) toc.push({ title: x.clean.heading, depth: 0, s, o: 0 }); });

  const coverId = all(opf, "meta").find((m) => m.getAttribute("name") === "cover")?.getAttribute("content");
  const coverItem = [...items.values()].find((i) => i.props.includes("cover-image")) ?? items.get(coverId ?? "");
  const cover = coverItem?.type.startsWith("image/") ? keep(coverItem.path) : null;
  return { title: meta("title")[0] || "Untitled", author: meta("creator").join(", "), language: meta("language")[0] ?? "", vertical, html, texts, toc, css: css.join("\n"), files, cover };
}
