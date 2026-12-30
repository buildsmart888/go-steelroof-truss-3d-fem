import type { RoofEdge, RoofInputs } from '../types/steel';
import { clampNum, MAX_CORNERS, outlineBox, ROOF_LIMITS } from './projectSchema';
import type { RoofModel } from './roofGeometry';
import { canBeGable, cleanOutline, isReflex, isSimple, presetOutline } from './roofPlanes';
import { supportKey } from './roofSupports';

/** Drawing the roof outline and its columns on the plan. Positions are metres from the lower left column corner. */

export interface PlanPoint {
  x: number;
  y: number;
}
export type PlanColumn = NonNullable<RoofInputs['customSupports']>[number];
export const SNAP_STEPS = [0.05, 0.1, 0.25, 0.5, 1];

const cm = (v: number) => Math.round(v * 100) / 100;
export const snapTo = (v: number, step: number) => cm(Math.round(v / step) * step);
export const hasWing = (inp: RoofInputs) => inp.roofType === 'L' || inp.roofType === 'T';

/** Lines of the plan that matter: edges of the body and, with a wing, its sides and end. The same rules as buildRoofModel. */
export function planLines(inp: RoofInputs): { xs: number[]; ys: number[]; wing?: { x0: number; x1: number; y0: number; y1: number } } {
  const { W, L } = inp;
  if (inp.roofType === 'free' && inp.outline) {
    const all = (f: (p: RoofEdge) => number) => [...new Set(inp.outline!.map(f))].sort((a, b) => a - b);
    return { xs: all((p) => p.x), ys: all((p) => p.y) };
  }
  if (!hasWing(inp)) return { xs: [0, W], ys: [0, L] };
  const w = Math.min(Math.max(2.5, inp.wingW ?? 4), W, L);
  const y0 = inp.roofType === 'T' ? (L - w) / 2 : 0;
  const x1 = W + Math.max(3, inp.wingL ?? 5);
  return { xs: [0, W, x1], ys: [0, y0, y0 + w, L], wing: { x0: W, x1, y0, y1: y0 + w } };
}

/** Outline of the column lines, counter-clockwise */
export function planOutline(inp: RoofInputs): PlanPoint[] {
  if (inp.roofType === 'free' && inp.outline) return cleanOutline(inp.outline).map(({ x, y }) => ({ x, y }));
  const { W, L } = inp;
  const { wing } = planLines(inp);
  const pts = !wing
    ? [[0, 0], [W, 0], [W, L], [0, L]]
    : [[0, 0], [W, 0], [W, wing.y0], [wing.x1, wing.y0], [wing.x1, wing.y1], [W, wing.y1], [W, L], [0, L]];
  return pts.map(([x, y]) => ({ x, y })).filter((p, i, a) => {
    // Drop doubled corners and corners on a straight line
    const [q, r] = [a[(i + a.length - 1) % a.length], a[(i + 1) % a.length]];
    return Math.abs((p.x - q.x) * (r.y - p.y) - (p.y - q.y) * (r.x - p.x)) > 1e-6;
  });
}

export function insidePlan(inp: RoofInputs, p: PlanPoint): boolean {
  const e = 1e-6;
  if (inp.roofType === 'free' && inp.outline) return insideOutline(inp.outline, p);
  const { wing } = planLines(inp);
  return (p.x >= -e && p.x <= inp.W + e && p.y >= -e && p.y <= inp.L + e) ||
    (!!wing && p.x >= wing.x0 - e && p.x <= wing.x1 + e && p.y >= wing.y0 - e && p.y <= wing.y1 + e);
}

/** Inside a free outline or on its edge */
export function insideOutline(pts: PlanPoint[], p: PlanPoint): boolean {
  let odd = false;
  for (let i = 0; i < pts.length; i++) {
    const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
    if (toEdge(a, b, p).off < 1e-3) return true;
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) odd = !odd;
  }
  return odd;
}

/** Distance of p from the edge a–b and how far along it lies (0..1) */
export function toEdge(a: PlanPoint, b: PlanPoint, p: PlanPoint): { off: number; t: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { off: Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y), t };
}

/** Body drawn by dragging from one corner to the other; null while it is too small to be a roof */
export function bodyFromDrag(a: PlanPoint, b: PlanPoint, step: number): { W: number; L: number } | null {
  const [w, l] = [snapTo(Math.abs(b.x - a.x), step), snapTo(Math.abs(b.y - a.y), step)];
  if (w < ROOF_LIMITS.W.min || l < ROOF_LIMITS.L.min) return null;
  return { W: clampNum(w, ROOF_LIMITS.W), L: clampNum(l, ROOF_LIMITS.L) };
}

/** Wing drawn to the right of the body. It becomes an L or a T, whichever is closer to where it was drawn. */
export function wingFromDrag(inp: RoofInputs, a: PlanPoint, b: PlanPoint, step: number): Pick<RoofInputs, 'roofType' | 'wingW' | 'wingL'> | null {
  const [y0, y1] = [Math.max(0, Math.min(a.y, b.y)), Math.min(inp.L, Math.max(a.y, b.y))];
  const long = snapTo(Math.max(a.x, b.x) - inp.W, step);
  const wide = snapTo(y1 - y0, step);
  if (wide < 1 || long < 1) return null;
  const wingW = Math.min(clampNum(wide, ROOF_LIMITS.wingW), inp.W, inp.L);
  const mid = (y0 + y1) / 2;
  const roofType = Math.abs(mid - wingW / 2) <= Math.abs(mid - inp.L / 2) ? 'L' : 'T';
  return { roofType, wingW, wingL: clampNum(long, ROOF_LIMITS.wingL) };
}

/** Columns as they stand now, whether typed, imported or placed by the column spacing */
export function planColumns(inp: RoofInputs, model: RoofModel): PlanColumn[] {
  if (inp.customSupports?.length) return inp.customSupports;
  return [
    ...model.supports.map((s) => ({ id: s.label ?? s.id, label: s.label ?? s.id, x: cm(s.srcX ?? s.x), y: cm(s.srcY ?? s.y) })),
    ...(model.idle ?? []).map((c, i) => ({ id: c.label ?? `X${i + 1}`, label: c.label ?? `X${i + 1}`, x: cm(c.x), y: cm(c.y) })),
  ];
}

const near = (v: number, lines: number[], reach: number) =>
  lines.reduce<number | null>((b, l) => (Math.abs(l - v) <= reach && (b === null || Math.abs(l - v) < Math.abs(b - v)) ? l : b), null);

/** Where a column lands for a pointer position: on an edge or in line with another column when close, else on the grid */
export function columnSpot(inp: RoofInputs, cols: PlanColumn[], p: PlanPoint, step: number, reach = 0.3): PlanPoint | null {
  const { xs, ys } = planLines(inp);
  const x = near(p.x, xs, reach) ?? near(p.x, cols.map((c) => c.x), reach / 2) ?? snapTo(p.x, step);
  const y = near(p.y, ys, reach) ?? near(p.y, cols.map((c) => c.y), reach / 2) ?? snapTo(p.y, step);
  return insidePlan(inp, { x, y }) ? { x: cm(x), y: cm(y) } : null;
}

const taken = (cols: PlanColumn[], p: PlanPoint, except?: string) => cols.some((c) => c.id !== except && Math.hypot(c.x - p.x, c.y - p.y) < 0.3);

export function addColumn(cols: PlanColumn[], p: PlanPoint): PlanColumn[] | null {
  if (taken(cols, p)) return null;
  const used = new Set(cols.flatMap((c) => [c.id, c.label]));
  let n = 1;
  while (used.has(`C${n}`)) n++;
  return [...cols, { id: `C${n}`, label: `C${n}`, x: p.x, y: p.y }];
}

/** New columns together with the restraints set for single columns, which are stored by position */
type Moved = Pick<RoofInputs, 'customSupports' | 'supportOverrides'>;
function rekey(inp: RoofInputs, from: PlanColumn[], to: PlanColumn[]): Moved {
  const old = inp.supportOverrides ?? {};
  const next: NonNullable<RoofInputs['supportOverrides']> = {};
  to.forEach((c) => {
    const was = from.find((f) => f.id === c.id);
    const type = was && old[supportKey(was.x, was.y)];
    if (type) next[supportKey(c.x, c.y)] = type;
  });
  return { customSupports: to, supportOverrides: next };
}

export function moveColumn(inp: RoofInputs, cols: PlanColumn[], id: string, p: PlanPoint): Moved | null {
  if (taken(cols, p, id)) return null;
  return rekey(inp, cols, cols.map((c) => (c.id === id ? { ...c, x: p.x, y: p.y } : c)));
}

/** A roof needs three columns to stand, so the last three stay */
export function removeColumn(inp: RoofInputs, cols: PlanColumn[], id: string): Moved | null {
  return cols.length <= 3 ? null : rekey(inp, cols, cols.filter((c) => c.id !== id));
}

/** New outline. Columns placed by hand stretch with it, so those on an edge stay on that edge; imported ones never move. */
export function reshapeRoof(inp: RoofInputs, patch: Partial<Pick<RoofInputs, 'W' | 'L' | 'wingW' | 'wingL' | 'roofType'>>): RoofInputs {
  const type = patch.roofType ?? inp.roofType;
  if (type === 'free') {
    const from = presetOutline(inp);
    if (inp.roofType !== 'free') return withOutline(inp, from);
    // A new overall size stretches the outline
    const [x0, y0] = [Math.min(...from.map((p) => p.x)), Math.min(...from.map((p) => p.y))];
    const [kx, ky] = [(patch.W ?? inp.W) / inp.W, (patch.L ?? inp.L) / inp.L];
    return withOutline(inp, from.map((p) => ({ ...p, x: cm(x0 + (p.x - x0) * kx), y: cm(y0 + (p.y - y0) * ky) })));
  }
  if (inp.roofType === 'free') {
    // Back to a ready-made shape: columns placed on the old outline do not fit it
    const size = { W: clampNum(inp.W, ROOF_LIMITS.W), L: clampNum(inp.L, ROOF_LIMITS.L) };
    return { ...inp, ...size, ...patch, floorEdits: undefined, ...(!inp.importedFromLabel && { customSupports: undefined, supportOverrides: {} }) };
  }
  const next = { ...inp, ...patch };
  if (!inp.customSupports?.length || inp.importedFromLabel) return next;
  const [a, b] = [planLines(inp), planLines(next)];
  /** Key lines of the old plan paired with those of the new one; without a wing on both sides only the body counts */
  const both = a.wing && b.wing;
  const map = (v: number, from: number[], to: number[]) => {
    for (let i = 1; i < from.length; i++) {
      if (v <= from[i] + 1e-6 || i === from.length - 1) {
        const d = from[i] - from[i - 1];
        return cm(d < 1e-6 ? to[i] : to[i - 1] + ((v - from[i - 1]) / d) * (to[i] - to[i - 1]));
      }
    }
    return v;
  };
  const [fx, tx] = both ? [a.xs, b.xs] : [[0, inp.W], [0, next.W]];
  const [fy, ty] = both ? [a.ys, b.ys] : [[0, inp.L], [0, next.L]];
  const seen: PlanColumn[] = [];
  inp.customSupports.forEach((c) => {
    if (!both && c.x > inp.W + 1e-6) return; // stood under a wing that is gone
    const p = { ...c, x: map(c.x, fx, tx), y: map(c.y, fy, ty) };
    if (insidePlan(next, p) && !taken(seen, p)) seen.push(p);
  });
  // A new wing gets columns at its outer corners
  if (b.wing && !a.wing) {
    [b.wing.y0, b.wing.y1].forEach((y) => {
      const more = addColumn(seen, { x: b.wing!.x1, y: cm(y) });
      if (more) seen.splice(0, seen.length, ...more);
    });
  }
  return { ...next, ...rekey(inp, inp.customSupports, seen) };
}

/** Largest gap between neighbouring columns along the outline (m): what the eave beam has to span */
export function longestEdgeSpan(inp: RoofInputs, cols: PlanColumn[]): number {
  const pts = planOutline(inp);
  return Math.max(...pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const on = cols.flatMap((c) => {
      const t = ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / len;
      const off = Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / len;
      return off < 0.16 && t > -0.16 && t < len + 0.16 ? [Math.min(len, Math.max(0, t))] : [];
    });
    const stops = [0, ...on, len].sort((p, q) => p - q);
    return Math.max(...stops.slice(1).map((s, k) => s - stops[k]));
  }));
}


// ── Free outline: every edge slopes at its own angle or is a gable ──────────────────────────────

const lengthOf = (pts: PlanPoint[], i: number) => {
  const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
  return Math.hypot(b.x - a.x, b.y - a.y);
};
export const edgeLength = lengthOf;
const MIN_EDGE = 0.3;
/** An outline the program can roof over */
export const usableOutline = (pts: RoofEdge[]): boolean => {
  if (pts.length < 3 || pts.length > MAX_CORNERS || !isSimple(pts) || pts.some((_, i) => lengthOf(pts, i) < MIN_EDGE)) return false;
  const { W, L } = outlineBox(pts);
  return W >= 2 && L >= 2 && W <= 120 && L <= 120;
};

/** Takes over an outline. Columns placed by hand follow the edge or corner they stand on. */
export function withOutline(inp: RoofInputs, to: RoofEdge[]): RoofInputs {
  const from = presetOutline(inp);
  const outline = to.map((p, i) => {
    const edge: RoofEdge = { x: cm(p.x), y: cm(p.y) };
    if (p.gable && canBeGable(to, i)) edge.gable = true;
    if (p.slopeDeg !== undefined) edge.slopeDeg = p.slopeDeg;
    return edge;
  });
  const next: RoofInputs = { ...inp, roofType: 'free', outline, ...outlineBox(outline) };
  if (!inp.customSupports?.length || inp.importedFromLabel) return next;
  const same = from.length === outline.length;
  const seen: PlanColumn[] = [];
  inp.customSupports.forEach((c) => {
    let p: PlanPoint = c;
    if (same) {
      const on = from.map((a, i) => ({ i, ...toEdge(a, from[(i + 1) % from.length], c) })).filter((h) => h.off < 0.16).sort((a, b) => a.off - b.off)[0];
      if (on) {
        const [a, b] = [outline[on.i], outline[(on.i + 1) % outline.length]];
        p = { x: a.x + on.t * (b.x - a.x), y: a.y + on.t * (b.y - a.y) };
      }
    }
    const col = { ...c, x: cm(p.x), y: cm(p.y) };
    if (insideOutline(outline, col) && !taken(seen, col)) seen.push(col);
  });
  // New corners get a column
  outline.forEach((p) => {
    if (from.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.01) || same) return;
    const more = addColumn(seen, p);
    if (more) seen.splice(0, seen.length, ...more);
  });
  return { ...next, ...rekey(inp, inp.customSupports, seen) };
}

/** Moves edge i square to itself by `by` metres outwards; the edges next to it get longer or shorter */
export function moveEdge(pts: RoofEdge[], i: number, by: number): RoofEdge[] | null {
  const n = pts.length;
  const [a, b] = [pts[i], pts[(i + 1) % n]];
  const len = lengthOf(pts, i);
  const out: PlanPoint = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
  const slide = (p: PlanPoint, far: PlanPoint): PlanPoint => {
    // Along the neighbouring edge, as far as it takes to move `by` outwards
    const [dx, dy] = [p.x - far.x, p.y - far.y];
    const l = Math.hypot(dx, dy) || 1;
    const c = (dx * out.x + dy * out.y) / l;
    return Math.abs(c) < 0.05 ? { x: p.x + out.x * by, y: p.y + out.y * by } : { x: p.x + (dx / l) * (by / c), y: p.y + (dy / l) * (by / c) };
  };
  const [p, q] = [slide(a, pts[(i + n - 1) % n]), slide(b, pts[(i + 2) % n])];
  const next = pts.map((e, k) => (k === i ? { ...e, x: cm(p.x), y: cm(p.y) } : k === (i + 1) % n ? { ...e, x: cm(q.x), y: cm(q.y) } : e));
  const flips = next.some((_, k) => {
    const [u, v, r, s] = [pts[k], pts[(k + 1) % n], next[k], next[(k + 1) % n]];
    return (v.x - u.x) * (s.x - r.x) + (v.y - u.y) * (s.y - r.y) <= 0;
  });
  return !flips && usableOutline(next) ? next : null;
}

/** Sets the length of edge i by moving the edge after it */
export function setEdgeLength(pts: RoofEdge[], i: number, len: number): RoofEdge[] | null {
  const n = pts.length;
  const j = (i + 1) % n;
  const [a, b, c] = [pts[i], pts[j], pts[(i + 2) % n]];
  const [l, m] = [lengthOf(pts, i), lengthOf(pts, j)];
  const across = ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) / (l * m);
  return Math.abs(across) < 0.05 ? null : moveEdge(pts, j, (len - l) * across);
}

export function moveCorner(pts: RoofEdge[], i: number, p: PlanPoint): RoofEdge[] | null {
  const next = pts.map((e, k) => (k === i ? { ...e, x: cm(p.x), y: cm(p.y) } : e));
  return usableOutline(next) ? next : null;
}

export function removeCorner(pts: RoofEdge[], i: number): RoofEdge[] | null {
  const next = pts.filter((_, k) => k !== i);
  return next.length >= 3 && usableOutline(next) ? next : null;
}

export const setEdge = (pts: RoofEdge[], i: number, patch: Partial<Pick<RoofEdge, 'gable' | 'slopeDeg'>>): RoofEdge[] =>
  pts.map((e, k) => {
    if (k !== i) return e;
    const next = { ...e, ...patch };
    if (!next.gable) delete next.gable;
    if (next.slopeDeg === undefined) delete next.slopeDeg;
    return next;
  });

/** Porch with a gable front built out from edge i, centred on `t` (0..1 along the edge) */
export function addPorch(pts: RoofEdge[], i: number, t = 0.5, depth = 2): RoofEdge[] | null {
  const len = lengthOf(pts, i);
  if (len < 3) return null;
  const wide = Math.max(1.5, Math.min(4, Math.round((len / 3) * 4) / 4));
  const s0 = Math.round(Math.min(len - wide - 0.5, Math.max(0.5, t * len - wide / 2)) * 4) / 4;
  const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
  const [d, o] = [{ x: (b.x - a.x) / len, y: (b.y - a.y) / len }, { x: (b.y - a.y) / len, y: -(b.x - a.x) / len }];
  const at = (s: number, out: number) => ({ x: cm(a.x + d.x * s + o.x * out), y: cm(a.y + d.y * s + o.y * out) });
  // The wall beside a porch meets an inner corner, so it has to slope
  const { gable: _gable, ...wall } = a;
  const slope = a.slopeDeg === undefined ? {} : { slopeDeg: a.slopeDeg };
  const next: RoofEdge[] = [
    ...pts.slice(0, i), wall,
    { ...at(s0, 0), ...slope }, { ...at(s0, depth), gable: true }, { ...at(s0 + wide, depth), ...slope }, { ...wall, ...at(s0 + wide, 0) },
    ...pts.slice(i + 1),
  ];
  return usableOutline(next) ? next : null;
}

/** The part that edge i closes off, when it stands out from one straight wall */
export function removePorch(pts: RoofEdge[], i: number): RoofEdge[] | null {
  const n = pts.length;
  if (n < 8) return null;
  const at = (k: number) => (i + k + n) % n;
  const [p, q] = [pts[at(-1)], pts[at(2)]];
  if (!isReflex(pts, at(-1)) || !isReflex(pts, at(2)) || isReflex(pts, at(0)) || isReflex(pts, at(1))) return null;
  const before = pts[at(-2)];
  const straight = Math.abs((p.x - before.x) * (q.y - p.y) - (p.y - before.y) * (q.x - p.x)) < 1e-3 * Math.max(1, Math.hypot(q.x - p.x, q.y - p.y));
  if (!straight) return null;
  const gone = new Set([at(-1), at(0), at(1), at(2)]);
  const next = cleanOutline(pts.filter((_, k) => !gone.has(k)));
  return usableOutline(next) ? next : null;
}

export type TemplateId = 'rect' | 'L' | 'T' | 'U' | 'C' | 'Z' | 'plus' | 'H' | 'porch';
/** Ready-made outlines to start from, sized to an ordinary house and changed on the plan afterwards */
export function outlineTemplate(id: TemplateId): RoofEdge[] {
  const g = (x: number, y: number): RoofEdge => ({ x, y, gable: true });
  const s = (x: number, y: number): RoofEdge => ({ x, y });
  switch (id) {
    case 'rect': return [s(0, 0), s(12, 0), s(12, 8), s(0, 8)];
    case 'L': return [s(0, 0), s(12, 0), s(12, 5), s(5, 5), s(5, 12), s(0, 12)];
    case 'T': return [s(0, 6), s(5, 6), s(5, 0), s(10, 0), s(10, 6), s(15, 6), s(15, 12), s(0, 12)];
    case 'U': return [s(0, 0), s(4, 0), s(4, 6), s(10, 6), s(10, 0), s(14, 0), s(14, 11), s(0, 11)];
    case 'C': return [s(0, 0), s(11, 0), s(11, 4), s(5, 4), s(5, 10), s(11, 10), s(11, 14), s(0, 14)];
    case 'Z': return [s(0, 0), s(8, 0), s(8, 5), s(14, 5), s(14, 11), s(5, 11), s(5, 6), s(0, 6)];
    case 'plus': return [s(5, 0), s(10, 0), s(10, 5), s(15, 5), s(15, 10), s(10, 10), s(10, 15), s(5, 15), s(5, 10), s(0, 10), s(0, 5), s(5, 5)];
    case 'H': return [s(0, 0), s(5, 0), s(5, 4), s(10, 4), s(10, 0), s(15, 0), s(15, 13), s(10, 13), s(10, 9), s(5, 9), s(5, 13), s(0, 13)];
    case 'porch': return [s(0, 0), s(2, 0), g(2, -2), s(6, -2), s(6, 0), s(10, 0), g(10, -1.5), s(13, -1.5), s(13, 0), s(16, 0), s(16, 9), s(0, 9)];
  }
}

/** Next corner while drawing: square to the last edge unless `free`, in line with the first corner when close */
export function nextCorner(done: PlanPoint[], p: PlanPoint, step: number, free: boolean, reach: number): PlanPoint {
  const q = { x: snapTo(p.x, step), y: snapTo(p.y, step) };
  const last = done[done.length - 1];
  if (!last) return q;
  if (!free) {
    if (Math.abs(p.x - last.x) >= Math.abs(p.y - last.y)) q.y = last.y;
    else q.x = last.x;
  }
  const first = done[0];
  if (Math.abs(q.x - first.x) < reach && q.x !== last.x) q.x = first.x;
  if (Math.abs(q.y - first.y) < reach && q.y !== last.y) q.y = first.y;
  return q;
}
