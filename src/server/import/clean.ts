// Turns a book's HTML and CSS into the small safe part the reader shows: no scripts, no outside addresses, no styles
// that fight the reader's own theme and page layout.
import { parse } from "parse5";
import postcss from "postcss";

const BLOCK = new Set("address article aside blockquote center dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul caption".split(" "));
const INLINE = new Set("a abbr b bdi bdo big br cite code del dfn em i img ins kbd mark q rp rt ruby s samp small span strong sub sup tt u var wbr font".split(" "));
const MATH = new Set("math mi mo mn ms mtext mspace mrow mfrac msqrt mroot mstyle mpadded mphantom msub msup msubsup munder mover munderover mmultiscripts mprescripts mtable mtr mtd menclose semantics".split(" "));
/** What formulas need to look right; meaningless on other elements. */
const MATH_KEEP = "display displaystyle scriptlevel mathvariant stretchy symmetric fence separator form largeop movablelimits accent accentunder lspace rspace minsize maxsize width height depth voffset linethickness columnalign rowalign columnspacing rowspacing columnlines rowlines columnspan".split(" ");
const DROP = new Set("script style head title iframe object embed form input button select textarea video audio source template noscript link meta base annotation annotation-xml".split(" "));
const VOID = new Set(["br", "hr", "img", "wbr"]);
const RENAME: Record<string, string> = { center: "div", tt: "code", font: "span", main: "div", nav: "div", header: "div", footer: "div" };
const KEEP = ["title", "lang", "dir", "colspan", "rowspan", "start", "alt"];

interface Node { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[] }
export interface Clean { html: string; text: string; ids: Map<string, number>; heading: string }
export interface CleanOptions {
  /** The address to show for a picture, or null to leave it out. */
  image(src: string): string | null;
  /** The marker to keep for a link inside the book, or null for an address outside it. */
  link(href: string): string | null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string) => esc(s).replace(/"/g, "&quot;");
// Not allowed in XML, which the page parses this as.
const legal = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/\r/g, "");
/** XHTML closes empty elements in place; HTML would leave them open around what follows. */
const openClosed = (html: string) => html.replace(/<([a-zA-Z][\w:-]*)((?:\s[^<>]*?)?)\/>/g, (all, tag: string, rest: string) => VOID.has(tag.toLowerCase()) || /^(meta|link|input|col|image|path|rect|use|mspace|mprescripts)$/i.test(tag) ? all : `<${tag}${rest}></${tag}>`);

export function cleanHtml(source: string, options: CleanOptions): Clean {
  const out: string[] = []; const text: string[] = []; const ids = new Map<string, number>();
  let length = 0, spaced = true, heading = "";
  const say = (s: string) => { if (!s) return; out.push(esc(s)); text.push(s); length += s.length; };
  const words = (value: string, pre: boolean) => {
    let s = legal(value);
    if (!pre) { s = s.replace(/[ \t\n\f]+/g, " "); if (spaced && s.startsWith(" ")) s = s.slice(1); }
    if (s) { spaced = /\s$/.test(s); say(s); }
  };
  const endBlock = () => { if (length && text.at(-1) !== "\n") say("\n"); spaced = true; };
  const walk = (node: Node, pre: boolean) => {
    if (node.nodeName === "#text") return words(node.value ?? "", pre);
    const tag = node.tagName?.toLowerCase();
    if (!tag) { node.childNodes?.forEach((n) => walk(n, pre)); return; }
    if (DROP.has(tag)) return;
    const get = (name: string) => node.attrs?.find((a) => a.name.toLowerCase() === name)?.value;
    const id = get("id") ?? (tag === "a" ? get("name") : undefined);
    if (id && !ids.has(id)) ids.set(id, length);
    if (tag === "img" || tag === "image") {
      const src = options.image(get("src") ?? get("href") ?? get("xlink:href") ?? "");
      if (src) { const size = (n: string) => /^\d+$/.test(get(n) ?? "") ? ` ${n}="${get(n)}"` : ""; out.push(`<img src="${attr(src)}" alt="${attr(legal(get("alt") ?? ""))}"${size("width")}${size("height")}/>`); }
      return;
    }
    if (!BLOCK.has(tag) && !INLINE.has(tag) && !MATH.has(tag)) { node.childNodes?.forEach((n) => walk(n, pre)); return; }
    const block = BLOCK.has(tag), name = RENAME[tag] ?? tag;
    if (block) endBlock();
    const attrs: string[] = tag === "math" ? ['xmlns="http://www.w3.org/1998/Math/MathML"'] : [];
    if (id) attrs.push(`id="b-${attr(legal(id))}"`);
    const cls = [get("class") ?? "", tag === "center" || get("align") === "center" ? "al-center" : get("align") === "right" ? "al-right" : ""].join(" ").trim();
    if (cls) attrs.push(`class="${attr(legal(cls))}"`);
    for (const k of KEEP) { const v = get(k); if (v !== undefined) attrs.push(`${k}="${attr(legal(v))}"`); }
    if (MATH.has(tag)) for (const k of MATH_KEEP) { const v = get(k); if (v !== undefined && /^[\w.%+ -]*$/.test(v)) attrs.push(`${k}="${attr(v)}"`); }
    if (get("xml:lang") && !get("lang")) attrs.push(`lang="${attr(get("xml:lang")!)}"`);
    const style = cleanDeclarations(get("style") ?? ""); if (style) attrs.push(`style="${attr(style)}"`);
    const href = tag === "a" ? get("href") ?? get("data-out") : undefined; // The second is what this file itself makes of an outside address.
    if (href) { const inside = options.link(href); if (inside !== null) attrs.push(`data-to="${attr(inside)}"`); else if (/^https?:/i.test(href)) attrs.push(`data-out="${attr(legal(href))}"`); }
    const open = `<${name}${attrs.length ? " " + attrs.join(" ") : ""}`;
    if (VOID.has(tag)) { out.push(open + "/>"); if (tag === "br") spaced = true; if (block) endBlock(); return; }
    out.push(open + ">"); const from = text.length;
    node.childNodes?.forEach((n) => walk(n, pre || tag === "pre"));
    out.push(`</${name}>`);
    if (/^h[1-4]$/.test(tag) && !heading) heading = text.slice(from).join("").replace(/\s+/g, " ").trim().slice(0, 120);
    if (block) endBlock();
  };
  const doc = parse(openClosed(source.replace(/<\?xml[^>]*\?>/, ""))) as unknown as Node;
  walk(doc, false);
  return { html: out.join(""), text: text.join(""), ids, heading };
}

const REFUSED = /^(position|top|left|right|bottom|z-index|font-family|font|line-height|color|background.*|writing-mode|-.*|hyphens|transform.*|animation.*|transition.*|opacity|visibility|overflow.*|height|max-height|min-height|min-width|columns|column-.*|cursor|content|filter|widows|orphans|letter-spacing|word-spacing|white-space|user-select|pointer-events|direction|unicode-bidi)$/;
function keepDeclaration(prop: string, value: string): boolean {
  if (REFUSED.test(prop) || /url\(|expression|var\(|env\(|@|\\/i.test(value)) return false;
  if (prop === "text-align") return /^(center|right|end)$/.test(value); // The reader decides between ragged and justified.
  if (prop === "font-size") return /^[\d.]+(em|rem|%)$|^(small|smaller|large|larger|x-large|x-small)$/.test(value);
  if (prop === "display") return !/flex|grid|fixed/.test(value);
  if (/^(margin|padding|text-indent|width|max-width)/.test(prop)) return !/-?\d{3,}(px|pt)|\d(vw|vh|cm|in)/.test(value);
  return true;
}
function cleanDeclarations(style: string): string {
  if (!style) return "";
  try { const kept: string[] = []; postcss.parse(style).walkDecls((d) => { if (keepDeclaration(d.prop.toLowerCase(), d.value)) kept.push(`${d.prop}:${d.value}`); }); return kept.join(";"); } catch { return ""; }
}
/** Every rule is held inside `.bk`, the element the reader puts the text in. */
export function cleanCss(source: string): { css: string; vertical: boolean } {
  let root: postcss.Root;
  try { root = postcss.parse(source); } catch { return { css: "", vertical: false }; }
  const vertical = /writing-mode\s*:\s*(vertical-rl|tb-rl)/.test(source); const out: string[] = [];
  root.walkRules((rule) => {
    if (rule.parent?.type !== "root") return;
    const selectors = rule.selectors.filter((s) => /^[\w\s.#>+~:*()[\]="'-]+$/.test(s) && !/(^|[\s>+~])(html|body|:root)\b/i.test(s));
    const kept = rule.nodes.flatMap((d) => d.type === "decl" && keepDeclaration(d.prop.toLowerCase(), d.value) ? [`${d.prop}:${d.value}`] : []);
    if (selectors.length && kept.length) out.push(`${selectors.map((s) => `.bk ${s.replace(/#([\w-]+)/g, "#b-$1")}`).join(",")}{${kept.join(";")}}`);
  });
  return { css: out.join("\n"), vertical };
}
