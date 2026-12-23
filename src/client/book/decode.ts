// The "Decode" page turn: a canvas over the page plays the change, and the page under it has already turned.
const SPREAD = 470, STAGE = 70; // Milliseconds: for the wave to cross the page, and each of the four stages a letter goes through behind it.
const FINE = 1 / 9, COARSE = 1 / 5; // The sides of the squares, as parts of the text size.

/** A drawing of a page, or of its squares, and the size it has on the page. */
interface Sheet { canvas: HTMLCanvasElement; w: number; h: number }
interface Glyph { char: string; of: Element; x: number; y: number; w: number; h: number }

/** The page turn where words break into pixels and settle as the next page's words, in a wave from the top left to the
 *  bottom right. Call it before the page changes, and what it returns once the new page is in place.
 *  It covers the page and never touches its text, so places, highlights and a selection being dragged are not affected.
 *  Cancelling the animation uncovers the page at once. */
export function decode(host: HTMLElement): () => Animation {
  const text = parseFloat(getComputedStyle(host).fontSize), old = picture(host, devicePixelRatio);
  return () => {
    const next = picture(host, 1) /* Only ever shown in squares. */, W = next.w, H = next.h, paper = getComputedStyle(host).getPropertyValue("--page");
    // From the newest behind the wave to the oldest before it. Behind the first, the page itself shows.
    const stages = [squares(next, text * FINE), squares(next, text * COARSE), squares(old, text * COARSE), squares(old, text * FINE), old];
    const cover = document.createElement("canvas"), pen = penFor(cover, W, H, devicePixelRatio); cover.className = "decode"; cover.setAttribute("aria-hidden", "true");
    Object.assign(cover.style, { left: `${host.scrollLeft}px`, top: `${host.scrollTop}px`, width: `${W}px`, height: `${H}px` }); pen.imageSmoothingEnabled = false; pen.fillStyle = paper;
    const paint = (ms: number) => {
      pen.clearRect(0, 0, W, H);
      stages.forEach((s, i) => {
        // On the wave's way, 0 is the top left corner and 1 the bottom right. Each stage lies a little over the next, or a seam shows.
        const from = (ms - (stages.length - 1 - i) * STAGE) / SPREAD, to = i < stages.length - 1 ? from + STAGE / SPREAD + 0.01 : 2; if (from >= 1 || to <= 0) return;
        pen.save(); pen.beginPath(); for (const [x, y] of [[2 * from + 1, -1], [2 * to + 1, -1], [-1, 2 * to + 1], [-1, 2 * from + 1]]) pen.lineTo(x * W, y * H); pen.clip();
        pen.fillRect(0, 0, W, H); pen.drawImage(s.canvas, 0, 0, s.w, s.h); pen.restore();
      });
    };
    paint(0); const clock = cover.animate(null, { duration: SPREAD + (stages.length - 1) * STAGE }); host.append(cover); // Last, so that an error leaves no cover behind.
    const frame = () => { if (!cover.isConnected) return; try { paint(Number(clock.currentTime)); requestAnimationFrame(frame); } catch (e) { console.warn("The page turn's effect failed.", e); clock.cancel(); } }; requestAnimationFrame(frame);
    const uncover = () => cover.remove(); clock.finished.then(uncover, uncover); return clock;
  };
}

/** Sizes a canvas to hold `sharpness` pixels for each of the page's, and to be drawn on in the page's. */
function penFor(canvas: HTMLCanvasElement, w: number, h: number, sharpness: number) { canvas.width = Math.round(w * sharpness); canvas.height = Math.round(h * sharpness); const pen = canvas.getContext("2d")!; pen.scale(sharpness, sharpness); return pen; }

/** A page in squares, one pixel each. Every square is full, half or empty, because finer shades look blurred and not like pixels. */
function squares(page: Sheet, side: number): Sheet {
  const canvas = document.createElement("canvas"); canvas.width = Math.ceil(page.w / side); canvas.height = Math.ceil(page.h / side); const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  pen.imageSmoothingQuality = "high"; pen.drawImage(page.canvas, 0, 0, page.w / side, page.h / side); const dots = pen.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < dots.data.length; i += 4) dots.data[i] = dots.data[i] > 107 ? 255 : dots.data[i] > 43 ? 115 : 0; pen.putImageData(dots, 0, 0); return { canvas, w: canvas.width * side, h: canvas.height * side };
}

/** A copy of the page shown, on no background: its highlights, characters and pictures, each where it stands. Underlines,
 *  list markers and rules are left out on purpose: it shows for well under a second. */
function picture(host: HTMLElement, sharpness: number): Sheet {
  const canvas = document.createElement("canvas"), w = host.clientWidth, h = host.clientHeight, pen = penFor(canvas, w, h, sharpness), page = host.getBoundingClientRect(); let of: Element | null = null, ascent = 0, down = false;
  for (const [name, marked] of CSS.highlights ?? []) {
    pen.fillStyle = getComputedStyle(host, `::highlight(${name})`).backgroundColor;
    for (const r of marked) if (r instanceof Range) for (const b of r.getClientRects()) pen.fillRect(b.left - page.left, b.top - page.top, b.width, b.height);
  }
  for (const g of glyphs(host)) {
    if (g.of !== of) { of = g.of; const s = getComputedStyle(of); pen.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; pen.fillStyle = s.color; ascent = pen.measureText("x").fontBoundingBoxAscent; down = s.writingMode.startsWith("vertical"); }
    if (!down) { pen.fillText(g.char, g.x, g.y + ascent); continue; }
    const m = pen.measureText(g.char); pen.save(); pen.translate(g.x + g.w / 2, g.y + g.h / 2); if (!/[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}]/u.test(g.char) || /[\p{Ps}\p{Pe}\p{Pd}]/u.test(g.char)) pen.rotate(Math.PI / 2);
    pen.fillText(g.char, -m.width / 2, (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2); pen.restore();
  }
  for (const img of host.querySelectorAll("img")) { const b = img.getBoundingClientRect(); if (!img.naturalWidth || b.right <= page.left || b.left >= page.right || b.bottom <= page.top || b.top >= page.bottom) continue; pen.filter = getComputedStyle(img).filter; pen.drawImage(img, b.left - page.left, b.top - page.top, b.width, b.height); }
  return { canvas, w, h };
}

/** The characters on the page shown, with their boxes measured from its top left. */
function glyphs(host: HTMLElement): Glyph[] {
  const page = host.getBoundingClientRect(), W = host.clientWidth, H = host.clientHeight, out: Glyph[] = [], r = document.createRange(), walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const seen = (b: DOMRect) => b.width > 0 && b.height > 0 && b.right > page.left && b.left < page.left + W && b.bottom > page.top && b.top < page.top + H;
  while (walk.nextNode()) {
    const n = walk.currentNode as Text; r.selectNodeContents(n); if (!seen(r.getBoundingClientRect())) continue; let at = 0, hyphen: DOMRect | undefined;
    const add = (char: string, b: DOMRect | undefined) => { if (b && seen(b)) out.push({ char, of: n.parentElement!, x: b.left - page.left, y: b.top - page.top, w: b.width, h: b.height }); };
    for (const char of n.data) {
      const from = at; at += char.length; if (!char.trim()) continue; r.setStart(n, from); r.setEnd(n, at); const [a, b] = r.getClientRects();
      // Where the browser hyphenates a word, the hyphen's box comes after that of the letter before it, and again before that of the letter after it.
      if (b && hyphen && a.left === hyphen.left && a.top === hyphen.top) { add(char, b); continue; }
      add(char, a); if (b) { hyphen = b; add("-", b); }
    }
  }
  return out;
}
