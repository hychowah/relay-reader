import type { ImportedBook } from "./book.ts";
import { cleanHtml } from "./clean.ts";

const HEADING = /^\s*(chapter\s+[\divxlc]+.{0,60}|part\s+[\divxlc]+.{0,60}|第[\d一二三四五六七八九十百千零〇两兩]+[章回卷節节部篇].{0,30})\s*$/i;
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* An older Chinese encoding. */ }
  const tries = ["gb18030", "big5"].map((e) => new TextDecoder(e).decode(bytes));
  const bad = (s: string) => (s.match(/[\ufffd\ue000-\uf8ff]/g)?.length ?? 0) - (s.match(/[的一是不了人在有我他這这]/g)?.length ?? 0);
  return bad(tries[0]) <= bad(tries[1]) ? tries[0] : tries[1];
}
export function importText(bytes: Uint8Array, name: string): ImportedBook {
  const lines = decodeText(bytes).replace(/\r\n?/g, "\n").split("\n"); const chapters: { title: string; lines: string[] }[] = [{ title: "", lines: [] }];
  for (const line of lines) if (HEADING.test(line)) chapters.push({ title: line.trim(), lines: [] }); else chapters.at(-1)!.lines.push(line);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // Lines wrapped at a fixed width belong together; blank lines part paragraphs. Without blank lines each line is one.
  const wrapped = lines.filter((l) => !l.trim()).length > lines.length * 0.08;
  const paragraphs = (ls: string[]) => (wrapped ? ls.join("\n").split(/\n\s*\n/) : ls).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  const clean = chapters.map((c) => ({ title: c.title, ...cleanHtml((c.title ? `<h2>${esc(c.title)}</h2>` : "") + paragraphs(c.lines).map((p) => `<p>${esc(p)}</p>`).join(""), { image: () => null, link: () => null }) })).filter((c) => c.text.trim());
  const sample = clean.map((c) => c.text).join("").slice(0, 4000);
  return { title: name.replace(/\.txt$/i, ""), author: "", language: /[\u4e00-\u9fff]{4}/.test(sample) ? "zh" : "", vertical: false, html: clean.map((c) => c.html), texts: clean.map((c) => c.text), toc: clean.flatMap((c, s) => c.title ? [{ title: c.title, depth: 0, s, o: 0 }] : []), css: "", files: new Map(), cover: null };
}
