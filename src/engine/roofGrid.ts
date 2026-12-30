import type { RoofInputs } from '../types/steel';
import { clipLine, keepApart } from './roofFree';
import type { MemberLine, RoofLayout } from './roofGeometry';
import { insideOutline, planLines, planOutline, type PlanColumn, type PlanPoint } from './roofSketch';

/**
 * Column grid of a house: columns where the grid lines cross, inside as well as on the walls, and level beams (อเส)
 * along every line in both directions.
 */

const cm = (v: number) => Math.round(v * 100) / 100 + 0;

/** Grid lines from `from` to `to`: the given bays, or equal bays no longer than the column spacing between the walls */
function linesOf(keys: number[], bays: number[] | undefined, colSp: number): number[] {
  const [from, to] = [Math.min(...keys), Math.max(...keys)];
  if (bays?.length) {
    const out = [from];
    for (const b of bays) {
      const v = out[out.length - 1] + b;
      if (v > to - 0.3) break;
      out.push(cm(v));
    }
    return [...out, to];
  }
  const fixed = keepApart([from, to, ...keys], Math.min(1, 0.35 * colSp));
  return fixed.flatMap((v, i) => {
    if (!i) return [v];
    const gap = v - fixed[i - 1];
    const n = Math.max(1, Math.ceil(gap / colSp - 0.02));
    return Array.from({ length: n }, (_, k) => cm(fixed[i - 1] + (gap * (k + 1)) / n));
  });
}

export function gridLines(inp: RoofInputs): { xs: number[]; ys: number[] } {
  const { xs, ys } = planLines(inp);
  const colSp = Math.max(2, inp.colSp);
  return { xs: linesOf(xs, inp.gridX, colSp), ys: linesOf(ys, inp.gridY, colSp) };
}

/** Columns on every corner, wherever a grid line meets a wall, and at the crossings inside */
export function gridColumns(inp: RoofInputs): PlanColumn[] {
  const { xs, ys } = gridLines(inp);
  const ring = planOutline(inp);
  const out: PlanColumn[] = [];
  const put = (p: PlanPoint) => {
    if (out.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 0.5)) return;
    const id = `C${out.length + 1}`;
    out.push({ id, label: id, x: cm(p.x), y: cm(p.y) });
  };
  ring.forEach(put);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const at = [
      ...xs.map((x) => (x - a.x) / (b.x - a.x)),
      ...ys.map((y) => (y - a.y) / (b.y - a.y)),
    ].filter((t) => Number.isFinite(t) && t > 0 && t < 1).sort((p, q) => p - q);
    at.forEach((t) => put({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }));
  });
  ys.forEach((y) => xs.forEach((x) => insideOutline(ring, { x, y }) && put({ x, y })));
  return out;
}

/** Level beams along every line of columns, where the frame has none yet */
export function gridBeams(inp: RoofInputs, { lines, supports }: RoofLayout): MemberLine[] {
  const ring = planOutline(inp);
  const walls = ring.map((p, i): [PlanPoint, PlanPoint] => [p, ring[(i + 1) % ring.length]]);
  const inside = (p: PlanPoint) => walls.every(([a, b]) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y) > 0.05 || !between(a, b, p));
  const between = (a: PlanPoint, b: PlanPoint, p: PlanPoint) => {
    const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    return t > -0.01 && t < 1.01;
  };
  const level = lines.filter((l) => l.group === 'eave' && !l.overhang && Math.abs(l.a[2]) < 1e-6 && Math.abs(l.b[2]) < 1e-6);
  const out: MemberLine[] = [];
  ([0, 1] as const).forEach((k) => {
    const other = k === 0 ? 1 : 0;
    const pos = (c: PlanPoint) => (k === 0 ? c.x : c.y);
    const run = (c: PlanPoint) => (k === 0 ? c.y : c.x);
    // Columns nearly in line share one beam
    const used: number[] = [];
    supports.map(pos).forEach((v) => used.every((u) => Math.abs(u - v) > 0.02) && used.push(v));
    used.forEach((v) => {
      const on = supports.filter((c) => Math.abs(pos(c) - v) <= 0.02);
      const [o, d] = k === 0 ? [{ x: v, y: 0 }, { x: 0, y: 1 }] : [{ x: 0, y: v }, { x: 1, y: 0 }];
      // Pieces of this line that already carry a beam
      const have = level
        .filter((l) => Math.abs(l.a[k] - v) < 0.02 && Math.abs(l.b[k] - v) < 0.02)
        .map((l) => [Math.min(l.a[other], l.b[other]), Math.max(l.a[other], l.b[other])]);
      clipLine(walls, o, d, false).forEach(([s, e]) => {
        const mine = on.filter((c) => run(c) > s - 0.02 && run(c) < e + 0.02);
        // From wall to wall only: the corner of a porch does not send a beam through the house
        const ends = [s, e].every((v2) => mine.some((c) => Math.abs(run(c) - v2) < 0.02));
        if (!ends && !mine.some(inside)) return;
        const free = have.reduce<Array<[number, number]>>(
          (list, [p, q]) => list.flatMap(([a, b]): Array<[number, number]> => (q <= a || p >= b ? [[a, b]] : [[a, Math.max(a, p)], [Math.min(b, q), b]])),
          [[s, e]]
        );
        free.filter(([a, b]) => b - a > 0.05).forEach(([a, b]) => {
          const at = (r: number): [number, number, number] => (k === 0 ? [v, r, 0] : [r, v, 0]);
          out.push({ group: 'eave', a: at(a), b: at(b), trib: 0 });
        });
      });
    });
  });
  return out;
}
