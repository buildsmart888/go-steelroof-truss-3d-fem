import type { RoofInputs } from '../types/steel';
import { clampNum, ROOF_LIMITS } from './projectSchema';
import type { RoofModel } from './roofGeometry';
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
  if (!hasWing(inp)) return { xs: [0, W], ys: [0, L] };
  const w = Math.min(Math.max(2.5, inp.wingW ?? 4), W, L);
  const y0 = inp.roofType === 'T' ? (L - w) / 2 : 0;
  const x1 = W + Math.max(3, inp.wingL ?? 5);
  return { xs: [0, W, x1], ys: [0, y0, y0 + w, L], wing: { x0: W, x1, y0, y1: y0 + w } };
}

/** Outline of the column lines, counter-clockwise */
export function planOutline(inp: RoofInputs): PlanPoint[] {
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
  const { wing } = planLines(inp);
  return (p.x >= -e && p.x <= inp.W + e && p.y >= -e && p.y <= inp.L + e) ||
    (!!wing && p.x >= wing.x0 - e && p.x <= wing.x1 + e && p.y >= wing.y0 - e && p.y <= wing.y1 + e);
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
  return model.supports.map((s) => ({ id: s.label ?? s.id, label: s.label ?? s.id, x: cm(s.srcX ?? s.x), y: cm(s.srcY ?? s.y) }));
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

