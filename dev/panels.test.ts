// Margin and panel detection on drawn pages: node --test dev/panels.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzePixels, orderPanels, panelAt, type Rect } from "../src/lib/panels.ts";

const W = 600;
const H = 900;
type Color = [number, number, number];
const WHITE: Color = [252, 252, 250];
const BLACK: Color = [5, 5, 5];

function page(bg: Color) {
  const px = new Uint8ClampedArray(W * H * 4);
  const dot = (x: number, y: number, c: Color) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    px.set([...c, 255], (y * W + x) * 4);
  };
  const fill = (x0: number, y0: number, x1: number, y1: number, c: Color) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) dot(x, y, c);
  };
  fill(0, 0, W, H, bg);
  return {
    px,
    fill,
    /** A panel: dark outline, half of it as blank as the gutter. */
    panel(x0: number, y0: number, x1: number, y1: number, art: Color = [120, 90, 160]) {
      const line: Color = bg[0] > 128 ? [10, 10, 10] : [200, 200, 200];
      fill(x0, y0, x1, y1, line);
      fill(x0 + 3, y0 + 3, x1 - 3, y1 - 3, bg);
      fill(x0 + 3, (y0 + y1) >> 1, x1 - 3, y1 - 3, art);
    },
    run: () => analyzePixels(px, W, H),
  };
}
const near = (r: Rect, x0: number, y0: number, x1: number, y1: number, tol = 6) =>
  assert.ok(
    Math.abs(r.x * W - x0) <= tol && Math.abs(r.y * H - y0) <= tol && Math.abs((r.x + r.w) * W - x1) <= tol && Math.abs((r.y + r.h) * H - y1) <= tol,
    `${JSON.stringify(r)} is not ${[x0, y0, x1, y1]}`,
  );

for (const [name, bg] of [["white", WHITE], ["black", BLACK], ["cream", [240, 228, 200]]] as [string, Color][]) {
  test(`2x3 grid on ${name} paper`, () => {
    const p = page(bg);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) p.panel(40 + c * 265, 50 + r * 270, 295 + c * 265, 310 + r * 270);
    const a = p.run();
    near(a.crop, 40, 50, 560, 850);
    const ltr = orderPanels(a.panels, false);
    assert.equal(ltr.length, 6);
    near(ltr[0], 40, 50, 295, 310);
    near(ltr[1], 305, 50, 560, 310);
    near(ltr[5], 305, 590, 560, 850);
    const rtl = orderPanels(a.panels, true);
    near(rtl[0], 305, 50, 560, 310);
    near(rtl[1], 40, 50, 295, 310);
    assert.equal(panelAt(ltr, 0.2, 0.45), 2);
  });
}

test("tall panel beside two stacked ones", () => {
  const p = page(WHITE);
  p.panel(30, 30, 290, 870);
  p.panel(302, 30, 570, 440);
  p.panel(302, 452, 570, 870);
  const o = orderPanels(p.run().panels, false);
  assert.equal(o.length, 3);
  near(o[0], 30, 30, 290, 870);
  near(o[1], 302, 30, 570, 440);
});

test("pinwheel layout with no gutter running straight across", () => {
  const p = page(WHITE);
  p.panel(30, 30, 390, 300);
  p.panel(400, 30, 570, 590);
  p.panel(210, 600, 570, 870);
  p.panel(30, 310, 200, 870);
  p.panel(210, 310, 390, 590);
  assert.equal(p.run().panels.length, 5);
});

test("full-bleed art with white gutters inside", () => {
  const p = page(WHITE);
  p.fill(0, 0, W, 440, [60, 90, 140]);
  p.fill(0, 455, 295, H, [140, 60, 60]);
  p.fill(307, 455, W, H, [60, 130, 70]);
  const a = p.run();
  near(a.crop, 0, 0, W, H);
  assert.equal(a.panels.length, 3);
});

test("splash pages and blank pages are left whole", () => {
  const splash = page([70, 110, 160]);
  splash.fill(200, 300, 400, 700, [200, 80, 60]);
  assert.deepEqual(splash.run().panels, []);
  near(splash.run().crop, 0, 0, W, H);
  const blank = page(WHITE).run();
  assert.deepEqual(blank.panels, []);
  near(blank.crop, 0, 0, W, H);
});

test("a caption sitting in the gutter doesn't get lost", () => {
  const p = page(WHITE);
  p.panel(30, 30, 570, 400);
  p.fill(200, 412, 330, 432, [20, 20, 20]);
  p.panel(30, 444, 570, 870);
  const o = orderPanels(p.run().panels, false);
  assert.equal(o.length, 2);
  assert.ok(o.some((r) => r.y * H <= 413 && (r.y + r.h) * H >= 431));
});
