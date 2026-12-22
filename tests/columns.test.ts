import assert from "node:assert/strict";
import { test } from "node:test";
import { pageRegions, type TextRun } from "../src/client/pdf/columns.ts";
import { paperPage } from "./fixtures.ts";

const page = { w: 612, h: 792 };
const runs = (lines: { x: number; y: number; text: string; size?: number }[]): TextRun[] => lines.map((l) => ({ text: l.text, x: l.x, y: l.y - (l.size ?? 10), w: l.text.length * (l.size ?? 10) * 0.46, h: l.size ?? 10 }));
const ink = (boxes: { x: number; y: number; w: number; h: number }[]) => (x0: number, y0: number, x1: number, y1: number) => boxes.some((b) => b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0);
const kinds = (rs: TextRun[], extra: { x: number; y: number; w: number; h: number }[] = []) => pageRegions(rs, page, ink([...rs, ...extra])).map((r) => r.kind);

test("a paper's page reads title, left column, right column", () => assert.deepEqual(kinds(runs(paperPage(1))), ["full", "left", "right"]));
test("a figure across the page parts the columns above and below it", () => {
  const rs = runs(paperPage(1)).filter((r) => r.y < 270 || r.y > 420);
  assert.deepEqual(kinds(rs, [{ x: 60, y: 285, w: 490, h: 120 }]), ["full", "left", "right", "full", "left", "right"]);
});
test("a contents list and one-column text stay whole", () => {
  assert.deepEqual(kinds(runs(Array.from({ length: 30 }, (_, i) => [{ x: 80, y: 100 + i * 14, text: `Chapter ${i}` }, { x: 520, y: 100 + i * 14, text: String(i * 7) }]).flat())), ["full"]);
  assert.deepEqual(kinds(runs(Array.from({ length: 30 }, (_, i) => ({ x: 80, y: 100 + i * 14, text: "One column of text that runs over the whole width of this page, line after line" })))), ["full"]);
});
