import { strToU8, zipSync } from "fflate";

export const chapter = (title: string, paragraphs: string[]) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link rel="stylesheet" href="../s.css"/></head><body><h2 id="top">${title}</h2>${paragraphs.map((p) => `<p>${p}</p>`).join("\n")}</body></html>`;
const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} is here so the chapter runs over several pages, and so a change of the text size moves every line to a new place on the page.`);
export interface EpubOptions { title?: string; language?: string; chapters?: { title: string; paragraphs: string[] }[]; extra?: Record<string, string> }
export function epub({ title = "The Pond", language = "en", chapters, extra = {} }: EpubOptions = {}): Uint8Array {
  const list = chapters ?? [
    { title: "Morning", paragraphs: ["The pond was <i>still</i> at dawn.", `A heron stood in the shallows; <a href="c1.xhtml#deep">see the deep part</a>.`, ...filler(40)] },
    { title: "Noon", paragraphs: ["By noon the wind had risen.", ...filler(30), `<span id="deep">The deep part of the pond</span> kept its cold all summer.`, ...filler(10)] },
    { title: "Evening", paragraphs: ["The heron came back at dusk.", ...filler(20)] },
  ];
  const items = list.map((_, i) => `<item id="c${i}" href="t/c${i}.xhtml" media-type="application/xhtml+xml"/>`).join("");
  return zipSync(Object.fromEntries(Object.entries({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="O/b.opf"/></rootfiles></container>`,
    "O/b.opf": `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>${title}</dc:title><dc:creator>A. Writer</dc:creator><dc:language>${language}</dc:language></metadata><manifest>${items}<item id="n" href="n.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine>${list.map((_, i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`,
    "O/n.ncx": `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${list.map((c, i) => `<navPoint><navLabel><text>${c.title}</text></navLabel><content src="t/c${i}.xhtml#top"/></navPoint>`).join("")}</navMap></ncx>`,
    "O/s.css": "p { text-indent: 1em; position: fixed; color: red } body { font-size: 4px } h2 { text-align: center; background: url(http://x.test/a.png) }",
    ...Object.fromEntries(list.map((c, i) => [`O/t/c${i}.xhtml`, chapter(c.title, c.paragraphs)])), ...extra,
  }).map(([k, v]) => [k, strToU8(v)])), { mtime: new Date(2000, 0, 1) }); // A zip holds the time, and the same book must give the same bytes.
}
/** A PDF of plain text lines, one list per page. A line with `up` runs up the page from its place, as on a page printed sideways. */
export function pdf(pages: { x: number; y: number; text: string; size?: number; up?: boolean }[][]): Uint8Array {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const text = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count ${pages.length}/Kids[${kids}]>>endobj\n3 0 obj<</Type/Font/Subtype/Type1/BaseFont/Times-Roman>>endobj\n${pages.map((lines, i) => {
    const stream = lines.map((l) => `BT /F ${l.size ?? 10} Tf ${l.up ? "0 1 -1 0" : "1 0 0 1"} ${l.x} ${792 - l.y} Tm (${l.text.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n");
    return `${4 + i * 2} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>endobj\n${5 + i * 2} 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n`;
  }).join("")}`;
  const at = [...text.matchAll(/^(\d+) 0 obj/gm)].map((m) => `${String(m.index).padStart(10, "0")} 00000 n \n`); // Without this table a reader needs the whole file to find a page.
  return strToU8(`${text}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.join("")}trailer<</Size ${at.length + 1}/Root 1 0 R>>\nstartxref\n${text.length}\n%%EOF`);
}
/** A two-column page like a paper's: title, two columns, and a page number. */
export const paperPage = (n: number) => [
  { x: 150, y: 80, size: 18, text: "A Study of Pond Depth in Summer" },
  ...Array.from({ length: 40 }, (_, i) => ({ x: 54, y: 130 + i * 13, text: `Left ${n}.${i} the water keeps its cold below the sunlit` })),
  ...Array.from({ length: 40 }, (_, i) => ({ x: 318, y: 130 + i * 13, text: `Right ${n}.${i} the wind stirs only the upper part here` })),
  { x: 303, y: 750, text: String(n) },
];
/** What Marker writes for some pages: blocks of [page, type, box in points as left, top, right, bottom, HTML]. */
export const marked = (blocks: [number, string, [number, number, number, number], string][], pages = 40) => JSON.stringify({ page_info: Object.fromEntries(Array.from({ length: pages }, (_, p) => [p, { bbox: [0, 0, 612, 792] }])), blocks: blocks.map(([page, type, bbox, html], i) => ({ id: `/page/${page}/${type}/${i}`, block_type: type, html, bbox, page: 99 })) });
