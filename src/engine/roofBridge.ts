import type { RoofInputs } from '../types/steel';
import { clipLine, insideSegments } from './roofFree';
import { MERGE, type MemberLine, type P3 } from './roofGeometry';
import { heightOn, inward, roofPlan, type Pt, type RoofPlan } from './roofPlanes';

/**
 * Beams under the middle of long rafters (สะพานรับจันทัน). They run level, parallel to the eave, at heights shared by
 * all slopes so they meet on hips and valleys, and stand on short posts on the tie beams.
 */

export const DEFAULT_RAFTER_MAX = 3;

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const go = (p: Pt, d: Pt, s: number): Pt => ({ x: p.x + s * d.x, y: p.y + s * d.y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const parts = (len: number, max: number) => Math.max(1, Math.ceil(len / max - 0.02));
type Seg = [Pt, Pt];

const sinOf = (tan: number) => tan / Math.hypot(1, tan);

/** Longest rafter between its supports without any beam under it, measured on the slope (m) */
export function longestRafter(inp: RoofInputs): number {
  const plan = roofPlan(inp);
  return Math.max(0, ...plan.planes.map((p, k) => (p.tan ? slopeTop(plan, k, inp) * Math.hypot(1, p.tan) : 0)));
}

/** Highest point of a slope inside the walls, as plan distance from its eave */
function slopeTop(plan: RoofPlan, k: number, inp: RoofInputs): number {
  const walls = plan.corners.map((p, i): Seg => [p, plan.corners[(i + 1) % plan.corners.length]]);
  const p = plan.planes[k];
  const top = Math.max(0, ...plan.faces[k].flat().map((q) => inward(p, q)));
  // Past a high wall the slope is overhang
  return inp.oh ? Math.min(top, Math.max(0, ...walls.flat().map((q) => inward(p, q)))) : top;
}

export function addRafterBeams(inp: RoofInputs, lines: MemberLine[]): MemberLine[] {
  if (!inp.rafterBeam) return lines;
  const max = Math.max(1.2, inp.rafterMax ?? DEFAULT_RAFTER_MAX);
  const plan = roofPlan(inp);
  const { planes, faces, corners } = plan;
  const walls = corners.map((p, i): Seg => [p, corners[(i + 1) % corners.length]]);
  const tops = planes.map((p, k) => (p.tan ? slopeTop(plan, k, inp) * p.tan : 0));

  // Purlins lie on the rafters and the beam under them: keep the levels apart so each has its own joints
  const busy = [...new Set(lines.filter((l) => Math.abs(l.a[2] - l.b[2]) < 1e-3 && l.a[2] > 0.05).map((l) => Math.round(l.a[2] * 1000) / 1000))];
  const clear = (z: number) => Math.min(Infinity, ...busy.map((b) => Math.abs(b - z)));
  /** Nearest height to `want` that stands clear of the purlins */
  const settle = (want: number, sin: number): number => {
    const reach = 0.5 * sin * (inp.enablePurlin ? inp.purSp : 0);
    let best = want;
    for (let q = -20; q <= 20; q++) {
      const v = want + (reach * q) / 20;
      const [a, b] = [Math.min(clear(v), 0.2 * sin), Math.min(clear(best), 0.2 * sin)];
      if (a > b + 1e-9 || (Math.abs(a - b) < 1e-9 && Math.abs(v - want) < Math.abs(best - want) - 1e-9)) best = v;
    }
    return best;
  };
  const zs: number[] = [];
  planes
    .map((p, k) => ({ sin: sinOf(p.tan), z: tops[k] }))
    .filter((p) => p.z > 0.3)
    .sort((a, b) => b.z - a.z || a.sin - b.sin)
    .forEach(({ sin, z }) => {
      const margin = 0.4 * sin;
      const stops = [0, ...zs.filter((v) => v < z - margin).sort((a, b) => a - b), z];
      for (let i = 1; i < stops.length; i++) {
        const gap = stops[i] - stops[i - 1];
        let made: number[] = [];
        // Moving a beam clear of a purlin may stretch the span beside it; then one more beam goes in
        for (let n = parts(gap / sin, max); n < 60; n++) {
          made = Array.from({ length: n - 1 }, (_, j) => settle(stops[i - 1] + (gap * (j + 1)) / n, sin));
          const all = [stops[i - 1], ...made, stops[i]];
          if (all.slice(1).every((v, j) => (v - all[j]) / sin <= max * 1.02)) break;
        }
        zs.push(...made);
      }
    });
  if (!zs.length) return lines;

  const manila = inp.roofType === 'manila';
  // The small gables of a manila roof: above the apron only the long slopes go on, up to the gable
  const apron = manila ? Math.max(0, ...lines.filter((l) => l.group === 'eave' && l.a[2] > 0.05).map((l) => l.a[2])) : Infinity;
  const gableLines = manila ? lines.filter((l) => l.group === 'eave' && l.a[2] > 0.05).map((l): Seg => [{ x: l.a[0], y: l.a[1] }, { x: l.b[0], y: l.b[1] }]) : [];

  const out: MemberLine[] = [];
  const floor = (): Seg[] =>
    [...lines, ...out]
      .filter((l) => l.group === 'eave' && !l.overhang && Math.abs(l.a[2]) < 1e-6 && Math.abs(l.b[2]) < 1e-6)
      .map((l) => [{ x: l.a[0], y: l.a[1] }, { x: l.b[0], y: l.b[1] }]);
  /** Where the line o + s·d meets the segments, as s */
  const hits = (segs: Seg[], o: Pt, d: Pt): number[] =>
    segs.flatMap(([a, b]) => {
      const e = sub(b, a);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-9 * dist(a, b)) return [];
      const t = cross(sub(a, o), d) / den;
      return t > -1e-4 && t < 1 + 1e-4 ? [cross(sub(a, o), e) / den] : [];
    });
  const posts = lines.filter((l) => l.group === 'king').map((l): Pt => ({ x: l.a[0], y: l.a[1] }));

  zs.sort((a, b) => a - b).forEach((z) => {
    planes.forEach((pl, k) => {
      if (!pl.tan || z > tops[k] - 0.3 * sinOf(pl.tan)) return;
      const from = go({ x: 0, y: 0 }, pl.n, pl.c + z / pl.tan);
      let runs = clipLine(faces[k], from, pl.d, false);
      if (z > apron + 1e-6) {
        const ends = hits(gableLines, from, pl.d).sort((p, q) => p - q);
        runs = ends.length > 1 && gableLines.some(([a, b]) => Math.abs(cross(pl.d, sub(b, a))) > 0.5 * dist(a, b)) ? [[ends[0], ends[ends.length - 1]]] : [];
      }
      runs.forEach(([s0, s1]) => {
        if (s1 - s0 < 0.4) return;
        const at = (s: number): P3 => {
          const p = go(from, pl.d, s);
          return [p.x, p.y, heightOn(pl, p)];
        };
        const edge = hits(walls, from, pl.d).filter((s) => s > s0 + 1e-3 && s < s1 - 1e-3);
        const stops = [s0, ...edge, s1].sort((p, q) => p - q);
        for (let i = 1; i < stops.length; i++) {
          const [p, q] = [stops[i - 1], stops[i]];
          if (q - p < 1e-3) continue;
          if (!insideSegments(walls, go(from, pl.d, (p + q) / 2))) {
            // Past a gable wall it runs on to carry the rafter at the verge
            const [f, t] = i === 1 ? [q, p] : [p, q];
            out.push({ group: 'bridge', a: at(f), b: at(t), trib: 0, span: q - p, overhang: true });
            continue;
          }
          out.push({ group: 'bridge', a: at(p), b: at(q), trib: 0 });
          const stand = (s: number) => {
            const c = go(from, pl.d, s);
            if (posts.some((v) => dist(v, c) < 0.3)) return;
            posts.push(c);
            out.push({ group: 'king', a: [c.x, c.y, 0], b: at(s), trib: 0 });
          };
          // Posts where tie beams pass below
          const beams = floor();
          const under = hits(beams, from, pl.d).filter((s) => s > p - 1e-3 && s < q + 1e-3);
          under.sort((u, v) => u - v).forEach(stand);
          // A gap longer than a bay gets a beam of its own, from the wall to the next tie beam
          const held = [p, ...under, q].sort((u, v) => u - v);
          for (let j = 1; j < held.length; j++) {
            const n = parts(held[j] - held[j - 1], Math.max(2, inp.colSp) * 1.25);
            for (let m = 1; m < n; m++) {
              const s = held[j - 1] + ((held[j] - held[j - 1]) * m) / n;
              const c = go(from, pl.d, s);
              const now = floor();
              const onBeam = now.some(([a, b]) => {
                const t = dot(sub(c, a), sub(b, a)) / dist(a, b) ** 2;
                return t > 0 && t < 1 && dist(c, go(a, sub(b, a), t)) < 0.02;
              });
              if (!onBeam) {
                const w = hits(now, c, pl.n).sort((u, v) => u - v);
                const [lo, hi] = [w.filter((v) => v < -MERGE).pop(), w.find((v) => v > MERGE)];
                if (lo === undefined || hi === undefined) continue;
                const [a, b] = [go(c, pl.n, lo), go(c, pl.n, hi)];
                out.push({ group: 'eave', a: [a.x, a.y, 0], b: [b.x, b.y, 0], trib: 0 });
              }
              stand(s);
            }
          }
        }
      });
    });
  });

  // Rafters span between the beams
  const split = lines.flatMap((l) => {
    if (l.group !== 'rafter' || l.overhang) return [l];
    const dz = l.b[2] - l.a[2];
    const cuts = Math.abs(dz) < 1e-6 ? [] : zs.map((z) => (z - l.a[2]) / dz).filter((t) => t > 1e-3 && t < 1 - 1e-3);
    const pt = (t: number): P3 => [l.a[0] + t * (l.b[0] - l.a[0]), l.a[1] + t * (l.b[1] - l.a[1]), l.a[2] + t * dz];
    const held = cuts.filter((t) => {
      const p = pt(t);
      return out.some((b) => {
        if (b.group !== 'bridge' || Math.abs(b.a[2] - p[2]) > 1e-3) return false;
        const [u, v] = [{ x: b.a[0], y: b.a[1] }, { x: b.b[0], y: b.b[1] }];
        const s = dot(sub({ x: p[0], y: p[1] }, u), sub(v, u)) / dist(u, v) ** 2;
        return s > -1e-3 && s < 1 + 1e-3 && dist({ x: p[0], y: p[1] }, go(u, sub(v, u), s)) < 0.01;
      });
    });
    const len = Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1], dz);
    const stops = [0, ...held, 1].sort((p, q) => p - q);
    return stops.slice(1).map((t, i) => ({ ...l, a: pt(stops[i]), b: pt(t), ...(held.length && { span: (t - stops[i]) * len }) }));
  });
  return [...split, ...out];
}
