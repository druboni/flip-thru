// Finds the blank margins and the panels of a comic page from its pixels.
// Pure functions only (no DOM), so dev/panels.test.ts can run them in Node.

/** A rectangle in fractions (0–1) of the page. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageAnalysis {
  /** The page without its blank margins (the whole page if it has none). */
  crop: Rect;
  /** Panels in no particular order; empty when the page can't be split. */
  panels: Rect[];
}

/** Integer pixel box, right/bottom exclusive. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const COLOR_TOLERANCE = 36;
/** Share of stray pixels (dust, JPEG noise) allowed in a "blank" line. */
const MARGIN_NOISE = 0.006;
const GUTTER_NOISE = 0.012;
const MAX_MARGIN = 0.3;
const MAX_PANELS = 24;

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const union = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});
const overlap = (a: Box, b: Box) =>
  area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });

type RGB = [number, number, number];

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];

/** Paper-like (bright) or solid black; anything else is artwork, not a margin. */
function isPaper([r, g, b]: RGB) {
  const lo = Math.min(r, g, b);
  const hi = Math.max(r, g, b);
  return (lo > 165 && hi - lo < 70) || hi < 42;
}

export function analyzePixels(px: Uint8ClampedArray, w: number, h: number): PageAnalysis {
  const at = (x: number, y: number): RGB => {
    const o = (y * w + x) * 4;
    return [px[o], px[o + 1], px[o + 2]];
  };
  const near = (x: number, y: number, c: RGB) => {
    const o = (y * w + x) * 4;
    return (
      Math.abs(px[o] - c[0]) <= COLOR_TOLERANCE &&
      Math.abs(px[o + 1] - c[1]) <= COLOR_TOLERANCE &&
      Math.abs(px[o + 2] - c[2]) <= COLOR_TOLERANCE
    );
  };

  // ---------- margins ----------

  const lineColor = (horizontal: boolean, i: number): RGB => {
    const n = horizontal ? w : h;
    const step = Math.max(1, n >> 6);
    const r: number[] = [];
    const g: number[] = [];
    const b: number[] = [];
    for (let k = step >> 1; k < n; k += step) {
      const c = horizontal ? at(k, i) : at(i, k);
      r.push(c[0]);
      g.push(c[1]);
      b.push(c[2]);
    }
    return [median(r), median(g), median(b)];
  };
  const margin = (horizontal: boolean, fromEnd: boolean): number => {
    const n = horizontal ? h : w;
    const len = horizontal ? w : h;
    // The outermost line is often a scan artefact, so take the colour just inside it.
    const color = lineColor(horizontal, fromEnd ? n - 3 : 2);
    if (!isPaper(color)) return 0;
    const limit = Math.floor(n * MAX_MARGIN);
    let d = 0;
    for (; d < limit; d++) {
      const i = fromEnd ? n - 1 - d : d;
      let off = 0;
      for (let k = 0; k < len; k++) if (!(horizontal ? near(k, i, color) : near(i, k, color))) off++;
      if (off > len * MARGIN_NOISE && d > 2) break;
    }
    // Blank to the limit: a mostly empty page, so leave that side alone.
    if (d >= limit) return 0;
    return Math.max(0, d - 2);
  };
  const content: Box = { x0: margin(false, false), y0: margin(true, false), x1: w - margin(false, true), y1: h - margin(true, true) };
  const toRect = (b: Box): Rect => ({ x: b.x0 / w, y: b.y0 / h, w: (b.x1 - b.x0) / w, h: (b.y1 - b.y0) / h });

  // ---------- panels ----------

  // The gutter colour is whatever the page edge is made of; if the art runs to
  // the edge, try both white and black gutters and keep the better split.
  const edges = [lineColor(true, 2), lineColor(true, h - 3), lineColor(false, 2), lineColor(false, w - 3)];
  const paper = edges.filter(isPaper);
  const candidates: RGB[] =
    paper.length >= 2 ? [paper[0], ...paper.filter((c) => c.some((v, i) => Math.abs(v - paper[0][i]) > COLOR_TOLERANCE))] : [
      [250, 250, 250],
      [6, 6, 6],
    ];

  let best: Box[] = [];
  for (const color of candidates.slice(0, 2)) {
    const found = findPanels(content, w, h, (x, y) => near(x, y, color));
    const covered = found.reduce((n, b) => n + area(b), 0) / Math.max(1, area(content));
    if (found.length >= 2 && found.length <= MAX_PANELS && covered > 0.5 && found.length > best.length) best = found;
  }
  return { crop: toRect(content), panels: best.map(toRect) };
}

function findPanels(content: Box, w: number, h: number, blank: (x: number, y: number) => boolean): Box[] {
  const ink = new Uint8Array(w * h);
  for (let y = content.y0; y < content.y1; y++) for (let x = content.x0; x < content.x1; x++) if (!blank(x, y)) ink[y * w + x] = 1;

  const minGutter = Math.max(2, Math.round(Math.min(w, h) * 0.005));
  const pageArea = area(content);

  const trim = (b: Box): Box | null => {
    const rowInk = (y: number) => {
      let n = 0;
      for (let x = b.x0; x < b.x1; x++) n += ink[y * w + x];
      return n > (b.x1 - b.x0) * GUTTER_NOISE;
    };
    const colInk = (x: number) => {
      let n = 0;
      for (let y = b.y0; y < b.y1; y++) n += ink[y * w + x];
      return n > (b.y1 - b.y0) * GUTTER_NOISE;
    };
    let { x0, y0, x1, y1 } = b;
    while (y0 < y1 && !rowInk(y0)) y0++;
    while (y1 > y0 && !rowInk(y1 - 1)) y1--;
    while (x0 < x1 && !colInk(x0)) x0++;
    while (x1 > x0 && !colInk(x1 - 1)) x1--;
    return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
  };

  /** Splits a box at blank bands running all the way across it. */
  const cut = (b: Box, horizontal: boolean): Box[] => {
    const [from, to] = horizontal ? [b.y0, b.y1] : [b.x0, b.x1];
    const [a0, a1] = horizontal ? [b.x0, b.x1] : [b.y0, b.y1];
    const parts: Box[] = [];
    let start = from;
    let run = 0;
    const push = (s: number, e: number) => {
      if (e > s) parts.push(horizontal ? { ...b, y0: s, y1: e } : { ...b, x0: s, x1: e });
    };
    /** A panel border running right through the band means it isn't a gutter. */
    const crossed = (s: number, e: number) => {
      for (let k = a0; k < a1; k++) {
        let n = 0;
        for (let i = s; i < e; i++) n += horizontal ? ink[i * w + k] : ink[k * w + i];
        if (n >= (e - s) * 0.9) return true;
      }
      return false;
    };
    for (let i = from; i < to; i++) {
      let n = 0;
      for (let k = a0; k < a1; k++) n += horizontal ? ink[i * w + k] : ink[k * w + i];
      if (n <= (a1 - a0) * GUTTER_NOISE) {
        run++;
        continue;
      }
      if (run >= minGutter && !crossed(i - run, i)) {
        push(start, i - run);
        start = i;
      }
      run = 0;
    }
    push(start, to);
    return parts;
  };

  const tooSmall = (b: Box) => area(b) < pageArea * 0.012 || b.x1 - b.x0 < w * 0.05 || b.y1 - b.y0 < h * 0.035;

  const out: Box[] = [];
  const scraps: Box[] = [];
  const split = (box: Box, depth: number) => {
    const b = trim(box);
    if (!b) return;
    if (tooSmall(b)) {
      scraps.push(b);
      return;
    }
    if (depth < 8) {
      for (const horizontal of [true, false]) {
        const parts = cut(b, horizontal)
          .map(trim)
          .filter((p): p is Box => !!p);
        // Splitting off only scraps (a caption, a bubble) isn't a panel split.
        if (parts.filter((p) => !tooSmall(p)).length >= 2) {
          parts.forEach((p) => split(p, depth + 1));
          return;
        }
      }
      const pieces = components(b, ink, w, pageArea);
      if (pieces.length >= 2) {
        out.push(...pieces);
        return;
      }
    }
    out.push(b);
  };
  split(content, 0);

  // Captions and bubbles that fell outside every panel join the nearest one.
  for (const s of scraps) {
    if (area(s) < pageArea * 0.0015 || out.length === 0) continue;
    const gap = (b: Box) =>
      Math.hypot(Math.max(0, b.x0 - s.x1, s.x0 - b.x1), Math.max(0, b.y0 - s.y1, s.y0 - b.y1));
    const i = out.reduce((bi, b, j) => (gap(b) < gap(out[bi]) ? j : bi), 0);
    if (gap(out[i]) < Math.min(w, h) * 0.06) out[i] = union(out[i], s);
  }
  return out;
}

/** Panels whose gutters don't run straight across: separate connected shapes. */
function components(b: Box, ink: Uint8Array, w: number, pageArea: number): Box[] {
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const seen = new Uint8Array(bw * bh);
  const stack: number[] = [];
  const found: Box[] = [];
  for (let sy = 0; sy < bh; sy++) {
    for (let sx = 0; sx < bw; sx++) {
      const s = sy * bw + sx;
      if (seen[s] || !ink[(sy + b.y0) * w + sx + b.x0]) continue;
      const box: Box = { x0: sx, y0: sy, x1: sx + 1, y1: sy + 1 };
      seen[s] = 1;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % bw;
        const y = (i - x) / bw;
        if (x < box.x0) box.x0 = x;
        if (x >= box.x1) box.x1 = x + 1;
        if (y < box.y0) box.y0 = y;
        if (y >= box.y1) box.y1 = y + 1;
        const visit = (nx: number, ny: number) => {
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) return;
          const n = ny * bw + nx;
          if (seen[n] || !ink[(ny + b.y0) * w + nx + b.x0]) return;
          seen[n] = 1;
          stack.push(n);
        };
        visit(x - 1, y);
        visit(x + 1, y);
        visit(x, y - 1);
        visit(x, y + 1);
      }
      if (area(box) > 12) found.push({ x0: box.x0 + b.x0, y0: box.y0 + b.y0, x1: box.x1 + b.x0, y1: box.y1 + b.y0 });
    }
  }
  const big = found.filter((f) => area(f) >= pageArea * 0.03).sort((p, q) => area(q) - area(p));
  const keep: Box[] = [];
  for (const f of big) {
    const host = keep.findIndex((k) => overlap(k, f) > area(f) * 0.5);
    if (host >= 0) keep[host] = union(keep[host], f);
    // Shapes that half-overlap aren't clean panels: give up and show the area whole.
    else if (keep.some((k) => overlap(k, f) > area(f) * 0.2)) return [];
    else keep.push(f);
  }
  const covered = keep.reduce((n, k) => n + area(k), 0);
  return keep.length >= 2 && covered > bw * bh * 0.55 ? keep : [];
}

/** Reading order: rows top to bottom, then across each row (right to left for manga). */
export function orderPanels(panels: Rect[], rtl: boolean): Rect[] {
  if (panels.length < 2) return panels;
  const slack = 0.015;
  const groups = (list: Rect[], lo: (r: Rect) => number, hi: (r: Rect) => number): Rect[][] => {
    const sorted = [...list].sort((a, b) => lo(a) - lo(b));
    const out: Rect[][] = [[sorted[0]]];
    let end = hi(sorted[0]);
    for (const r of sorted.slice(1)) {
      if (lo(r) >= end - slack) out.push([r]);
      else out[out.length - 1].push(r);
      end = Math.max(end, hi(r));
    }
    return out;
  };
  const rows = groups(panels, (r) => r.y, (r) => r.y + r.h);
  if (rows.length > 1) return rows.flatMap((g) => orderPanels(g, rtl));
  const cols = groups(panels, (r) => r.x, (r) => r.x + r.w);
  if (cols.length > 1) return (rtl ? cols.reverse() : cols).flatMap((g) => orderPanels(g, rtl));
  return [...panels].sort((a, b) => a.y - b.y || (rtl ? b.x - a.x : a.x - b.x));
}

/** The panel at a point of the page, or the nearest one. */
export function panelAt(panels: Rect[], x: number, y: number): number {
  const dist = (r: Rect) => Math.hypot(Math.max(0, r.x - x, x - r.x - r.w), Math.max(0, r.y - y, y - r.y - r.h));
  return panels.reduce((best, r, i) => (dist(r) < dist(panels[best]) ? i : best), 0);
}
