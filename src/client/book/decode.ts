// The "Decode" page turn: a canvas over the page plays the change, and the page under it has already turned.
const SPREAD = 520, SCRAMBLE = 130; // Milliseconds: for the wave to cross the page, and each character's time as noise before and again after it changes.
const FLICKER = 45; // Milliseconds a noise character stays the same.
const NOISE = [..."ABCDEFGHKLMNPRSTUVXYZ0123456789#$%&@*+=?<>/▚▞▒"], CELL = { w: 6, h: 8 }; // Drawn this small and then enlarged, so its pixels show.
/** Which noise character stands at a place for now: jumbled, or neighbours would show the list in its order. */
const pick = (i: number, tick: number) => { const h = Math.imul(i ^ Math.imul(tick + 1, 0x9e3779b1), 0x85ebca6b); return ((h ^ (h >>> 15)) >>> 0) % NOISE.length; };

interface Glyph { char: string; of: Element; x: number; y: number; w: number; h: number }

/** The page turn where words break into scrambled characters and settle as the next page's words, in a wave from the top
 *  left to the bottom right. Call it before the page changes, and what it returns once the new page is in place.
 *  It covers the page and never touches its text, so places, highlights and a selection being dragged are not affected.
 *  Cancelling the animation uncovers the page at once. */
export function decode(host: HTMLElement): () => Animation {
  const before = glyphs(host), copy = picture(host, before);
  return () => {
    const after = glyphs(host), noise = noiseSheet(host), paper = colour(host, "--page"), W = host.clientWidth, H = host.clientHeight;
    const cover = document.createElement("canvas"), pen = penFor(cover, W, H); cover.className = "decode"; cover.setAttribute("aria-hidden", "true");
    Object.assign(cover.style, { left: `${host.scrollLeft}px`, top: `${host.scrollTop}px`, width: `${W}px`, height: `${H}px` }); pen.imageSmoothingEnabled = false;
    /** How far along the wave's way a point is: 0 at the top left, 1 at the bottom right. */
    const along = (g: Glyph) => ((g.x + g.w / 2) / W + (g.y + g.h / 2) / H) / 2;
    /** Keeps the drawing to the part of the page the wave has not reached, when it has come as far as `d`. */
    const clipPast = (d: number) => { pen.beginPath(); for (const [x, y] of [[2 * d + 1, -1], [4, -1], [4, 4], [-1, 4], [-1, 2 * d + 1]]) pen.lineTo(x * W, y * H); pen.clip(); };
    const paint = (ms: number) => {
      const gone = ms / SPREAD, changed = (ms - SCRAMBLE) / SPREAD, settled = (ms - 2 * SCRAMBLE) / SPREAD, tick = Math.floor(ms / FLICKER);
      const scramble = (list: Glyph[], from: number, to: number) => list.forEach((g, i) => {
        const d = along(g); if (d <= from || d > to) return; const w = g.w > g.h ? g.w * 0.7 : g.w, h = g.w > g.h ? g.h : g.h * 0.7; // A box is as deep as its line, and a letter is not.
        pen.drawImage(noise, pick(i, tick) * CELL.w, 0, CELL.w, CELL.h, g.x + (g.w - w) / 2, g.y + (g.h - h) / 2, w, h);
      });
      pen.clearRect(0, 0, W, H); pen.save(); clipPast(settled); pen.fillStyle = paper; pen.fillRect(0, 0, W, H);
      scramble(after, settled, changed); scramble(before, changed, gone);
      clipPast(gone); pen.fillRect(0, 0, W, H); pen.drawImage(copy, 0, 0, copy.width / devicePixelRatio, copy.height / devicePixelRatio); pen.restore();
    };
    paint(0); host.append(cover); const clock = cover.animate(null, { duration: SPREAD + 2 * SCRAMBLE });
    const frame = () => { if (!cover.isConnected) return; paint(Number(clock.currentTime)); requestAnimationFrame(frame); }; requestAnimationFrame(frame);
    const uncover = () => cover.remove(); clock.finished.then(uncover, uncover); return clock;
  };
}

const colour = (host: HTMLElement, name: string) => getComputedStyle(host).getPropertyValue(name);
/** Sizes a canvas for the screen's own pixels, to be drawn on in the page's. */
function penFor(canvas: HTMLCanvasElement, w: number, h: number) { canvas.width = Math.round(w * devicePixelRatio); canvas.height = Math.round(h * devicePixelRatio); const pen = canvas.getContext("2d")!; pen.scale(devicePixelRatio, devicePixelRatio); return pen; }

/** The characters on the page shown, with their boxes measured from its top left. */
function glyphs(host: HTMLElement): Glyph[] {
  const page = host.getBoundingClientRect(), W = host.clientWidth, H = host.clientHeight, out: Glyph[] = [], r = document.createRange(), walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const seen = (b: DOMRect) => b.width > 0 && b.height > 0 && b.right > page.left && b.left < page.left + W && b.bottom > page.top && b.top < page.top + H;
  while (walk.nextNode()) {
    const n = walk.currentNode as Text; r.selectNodeContents(n); if (!seen(r.getBoundingClientRect())) continue; let at = 0;
    for (const char of n.data) {
      const from = at; at += char.length; if (!char.trim()) continue; r.setStart(n, from); r.setEnd(n, at); const b = r.getBoundingClientRect();
      if (seen(b)) out.push({ char, of: n.parentElement!, x: b.left - page.left, y: b.top - page.top, w: b.width, h: b.height });
    }
  }
  return out;
}

/** A copy of the page shown: its characters and pictures, each where it stands. Highlights, underlines, list markers and
 *  rules are left out on purpose: it shows for well under a second. */
function picture(host: HTMLElement, list: Glyph[]): HTMLCanvasElement {
  const canvas = document.createElement("canvas"), pen = penFor(canvas, host.clientWidth, host.clientHeight), page = host.getBoundingClientRect(); let of: Element | null = null, ascent = 0, down = false;
  for (const g of list) {
    if (g.of !== of) { of = g.of; const s = getComputedStyle(of); pen.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; pen.fillStyle = s.color; ascent = pen.measureText("x").fontBoundingBoxAscent; down = s.writingMode.startsWith("vertical"); }
    if (!down) { pen.fillText(g.char, g.x, g.y + ascent); continue; }
    const m = pen.measureText(g.char); pen.save(); pen.translate(g.x + g.w / 2, g.y + g.h / 2); if (!/[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}]/u.test(g.char) || /[\p{Ps}\p{Pe}\p{Pd}]/u.test(g.char)) pen.rotate(Math.PI / 2);
    pen.fillText(g.char, -m.width / 2, (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2); pen.restore();
  }
  for (const img of host.querySelectorAll("img")) { const b = img.getBoundingClientRect(); if (!img.naturalWidth || b.right <= page.left || b.left >= page.right || b.bottom <= page.top || b.top >= page.bottom) continue; pen.filter = getComputedStyle(img).filter; pen.drawImage(img, b.left - page.left, b.top - page.top, b.width, b.height); }
  return canvas;
}

/** Every noise character side by side, in the colour of the text and in whole pixels. */
function noiseSheet(host: HTMLElement): HTMLCanvasElement {
  const sheet = document.createElement("canvas"); sheet.width = NOISE.length * CELL.w; sheet.height = CELL.h; const pen = sheet.getContext("2d")!;
  pen.font = "bold 10px ui-monospace, Consolas, monospace"; pen.textAlign = "center"; pen.fillStyle = colour(host, "--ink"); NOISE.forEach((c, i) => pen.fillText(c, (i + 0.5) * CELL.w, CELL.h - 0.5, CELL.w));
  const dots = pen.getImageData(0, 0, sheet.width, sheet.height); for (let i = 3; i < dots.data.length; i += 4) dots.data[i] = dots.data[i] > 100 ? 255 : 0; pen.putImageData(dots, 0, 0); return sheet;
}
