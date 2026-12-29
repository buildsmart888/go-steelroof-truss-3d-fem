import type { ModelIssue, RoofEdge, RoofInputs } from '../types/steel';

/**
 * Roof planes over any footprint. Every edge of the outline either slopes (its plane rises from the edge at its own
 * angle) or is a gable (a vertical wall up to the roof). Ridges, hips and valleys are where the planes meet, found by
 * raising a level line around the outline and following its corners (the weighted straight skeleton).
 */

export interface Pt {
  x: number;
  y: number;
}
export interface RoofPlane {
  /** Unit direction of the edge (outline is counter-clockwise) and the normal pointing into the building */
  d: Pt;
  n: Pt;
  /** n·p = c on the wall line, so the distance in from the eave is n·p − c */
  c: number;
  /** Tangent of the slope; 0 marks a gable */
  tan: number;
  /** Overhang measured on plan */
  oh: number;
}
export interface RoofNode extends Pt {
  z: number;
}
/** Line where two planes meet. `verge` is the end of a sloping plane at a gable. */
export interface RoofArc {
  a: RoofNode;
  b: RoofNode;
  planes: [number, number];
  kind: 'ridge' | 'hip' | 'valley' | 'verge';
}
export interface RoofPlan {
  /** Corners of the wall line, counter-clockwise; edge i runs from corner i to the next one */
  corners: Pt[];
  /** Plane of every edge; edges in one line with one slope share a plane */
  planeOf: number[];
  planes: RoofPlane[];
  arcs: RoofArc[];
  /** Boundary of each plane on plan, overhang included */
  faces: Array<Array<[Pt, Pt]>>;
  /** Area on plan inside the eave line, overhang included (m²) */
  area: number;
  /** Area on the slopes (m²) */
  surface: number;
  issues: ModelIssue[];
}

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

export const outlineArea = (pts: Pt[]) => pts.reduce((s, p, i) => s + cross(p, pts[(i + 1) % pts.length]), 0) / 2;

/** Distance of point p in from the eave of a plane */
export const inward = (pl: RoofPlane, p: Pt) => dot(pl.n, p) - pl.c;
export const heightOn = (pl: RoofPlane, p: Pt) => inward(pl, p) * pl.tan;

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const [ab, cd] = [sub(b, a), sub(d, c)];
  const den = cross(ab, cd);
  if (Math.abs(den) < 1e-9) {
    // Parallel: they only clash when they lie on top of each other
    if (Math.abs(cross(ab, sub(c, a))) > 1e-6 * Math.hypot(ab.x, ab.y)) return false;
    const len2 = dot(ab, ab);
    const [s, t] = [dot(sub(c, a), ab) / len2, dot(sub(d, a), ab) / len2];
    return Math.max(s, t) > 1e-6 && Math.min(s, t) < 1 - 1e-6;
  }
  const s = cross(sub(c, a), cd) / den;
  const t = cross(sub(c, a), ab) / den;
  return s > -1e-9 && s < 1 + 1e-9 && t > -1e-9 && t < 1 + 1e-9;
}

/** True when no two edges cross or touch, except neighbours at their shared corner */
export function isSimple(pts: Pt[]): boolean {
  const n = pts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    if (dist(pts[i], pts[(i + 1) % n]) < 1e-3) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return false;
    }
    // A neighbour may not fold back over this edge
    const [d1, d2] = [sub(pts[(i + 1) % n], pts[i]), sub(pts[(i + 2) % n], pts[(i + 1) % n])];
    if (Math.abs(cross(d1, d2)) < 1e-9 && dot(d1, d2) < 0) return false;
  }
  return true;
}

/** Counter-clockwise outline without doubled corners or corners in the middle of a straight wall */
export function cleanOutline(edges: RoofEdge[]): RoofEdge[] {
  let list = edges.map((e) => ({ ...e }));
  if (outlineArea(list) < 0) {
    // Reversing the corners moves each edge setting to the corner it now starts from
    const n = list.length;
    list = list.map((_, i) => ({ ...edges[(n - 1 - i + n - 1 + n) % n], x: edges[n - 1 - i].x, y: edges[n - 1 - i].y }));
  }
  for (let i = 0; list.length > 3 && i < list.length; ) {
    const n = list.length;
    const [p, q, r] = [list[(i + n - 1) % n], list[i], list[(i + 1) % n]];
    const len = dist(p, r);
    if (dist(q, r) < 5e-3) list.splice(i, 1);
    else if (Math.abs(cross(sub(q, p), sub(r, p))) < 1e-4 * Math.max(1, len) && dot(sub(q, p), sub(r, q)) > 0) list.splice(i, 1);
    else i++;
  }
  return list;
}

export const isReflex = (pts: Pt[], i: number) => {
  const n = pts.length;
  return cross(sub(pts[i], pts[(i + n - 1) % n]), sub(pts[(i + 1) % n], pts[i])) < -1e-9;
};

/** Gables only work between two outer corners; next to an inner corner the wall would stand inside the roof */
export const canBeGable = (pts: Pt[], edge: number) => !isReflex(pts, edge) && !isReflex(pts, (edge + 1) % pts.length);

interface Line {
  n: Pt;
  c: number;
  v: number;
}
interface Corner {
  p: Pt;
  t: number;
}

/** Corner between two moving lines, as position A + t·B */
function meet(a: Line, b: Line): { A: Pt; B: Pt } {
  const det = cross(a.n, b.n);
  const at = (ca: number, cb: number): Pt => ({ x: (ca * b.n.y - cb * a.n.y) / det, y: (cb * a.n.x - ca * b.n.x) / det });
  return { A: at(a.c, b.c), B: at(a.v, b.v) };
}

/** Fixed pseudo-random numbers in −1..1, so results never change between runs */
const jitter = (i: number) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return 2 * (s - Math.floor(s)) - 1;
};

/** Follows the corners of the rising outline until it closes. Lines are turned by a millionth so no two events coincide. */
function skeleton(lines: Line[], start: number[]): Array<{ a: Corner; b: Corner; planes: [number, number] }> | null {
  const arcs: Array<{ a: Corner; b: Corner; planes: [number, number] }> = [];
  type Loop = { ids: number[]; born: Corner[] };
  // born[k] belongs to the corner between ids[k] and the next one
  const pos = (l: Loop, k: number, t: number): Pt => {
    const { A, B } = meet(lines[l.ids[k]], lines[l.ids[(k + 1) % l.ids.length]]);
    return { x: A.x + t * B.x, y: A.y + t * B.y };
  };
  const first: Loop = { ids: start, born: [] };
  first.born = start.map((_, k) => ({ p: pos(first, k, 0), t: 0 }));
  const queue: Array<{ loop: Loop; t: number }> = [{ loop: first, t: 0 }];
  for (let guard = 0; queue.length; guard++) {
    if (guard > 2000) return null;
    const { loop, t: now } = queue.pop()!;
    const { ids, born } = loop;
    const n = ids.length;
    const close = (k: number, p: Pt, t: number) => arcs.push({ a: born[k], b: { p, t }, planes: [ids[k], ids[(k + 1) % n]] });
    const m = ids.map((_, k) => meet(lines[ids[k]], lines[ids[(k + 1) % n]]));
    const all = ids.map((_, k) => pos(loop, k, now));
    if (all.every((p) => dist(p, all[0]) < 1e-5)) {
      // Several events in one point leave a loop without size
      ids.forEach((_, k) => close(k, all[0], now));
      continue;
    }
    let best: { t: number; edge?: number; corner?: number; onto?: number } | null = null;
    for (let k = 0; k < n; k++) {
      // Edge k shrinks to nothing
      const ln = lines[ids[k]];
      const d: Pt = { x: ln.n.y, y: -ln.n.x };
      const p = m[(k + n - 1) % n];
      const q = m[k];
      const [a, b] = [dot(sub(q.A, p.A), d), dot(sub(q.B, p.B), d)];
      if (b < -1e-12) {
        const t = Math.max(now, -a / b);
        if (!best || t < best.t) best = { t, edge: k };
      }
    }
    for (let k = 0; k < n && n > 3; k++) {
      // An inner corner runs into an edge on the other side
      const [i, j] = [lines[ids[k]], lines[ids[(k + 1) % n]]];
      if (cross(i.n, j.n) > -1e-9) continue;
      for (let e = 0; e < n; e++) {
        if (e === k || e === (k + 1) % n) continue;
        const ln = lines[ids[e]];
        const f0 = dot(ln.n, m[k].A) - ln.c;
        const f1 = dot(ln.n, m[k].B) - ln.v;
        if (f1 > -1e-12 || f0 + f1 * now < -1e-7) continue;
        const t = Math.max(now, -f0 / f1);
        if (best && t >= best.t) continue;
        const at = (c: { A: Pt; B: Pt }): Pt => ({ x: c.A.x + t * c.B.x, y: c.A.y + t * c.B.y });
        const d: Pt = { x: ln.n.y, y: -ln.n.x };
        const s = dot(at(m[k]), d);
        if (s > dot(at(m[(e + n - 1) % n]), d) - 1e-9 && s < dot(at(m[e]), d) + 1e-9) best = { t, corner: k, onto: e };
      }
    }
    if (!best) return null;
    const t = best.t;
    const next = (idsIn: number[], bornIn: Corner[]) => {
      const l: Loop = { ids: [...idsIn], born: [...bornIn] };
      // Two parts of one plane that meet again become one edge
      for (let k = 0; k < l.ids.length && l.ids.length > 1; ) {
        if (l.ids[k] === l.ids[(k + 1) % l.ids.length]) {
          l.ids.splice(k, 1);
          l.born.splice(k, 1);
        } else k++;
      }
      if (l.ids.length < 3) {
        if (l.ids.length === 2) l.ids.forEach((id, k) => arcs.push({ a: l.born[k], b: { p: point, t }, planes: [id, l.ids[1 - k]] }));
        return;
      }
      queue.push({ loop: l, t });
    };
    let point: Pt;
    if (best.edge !== undefined) {
      const k = best.edge;
      const prev = (k + n - 1) % n;
      point = pos(loop, prev, t);
      if (n === 3) {
        ids.forEach((_, i) => close(i, point, t));
        continue;
      }
      close(prev, point, t);
      close(k, point, t);
      const keep = ids.map((_, i) => i).filter((i) => i !== k);
      next(keep.map((i) => ids[i]), keep.map((i) => (i === prev ? { p: point, t } : born[i])));
    } else {
      const k = best.corner!;
      const e = best.onto!;
      point = pos(loop, k, t);
      close(k, point, t);
      const walk = (from: number, to: number) => {
        const out: number[] = [];
        for (let i = from % n; ; i = (i + 1) % n) {
          out.push(i);
          if (i === to) return out;
        }
      };
      const here = { p: point, t };
      const one = walk(k + 1, e);
      const two = walk(e, k);
      next(one.map((i) => ids[i]), one.map((i, x) => (x === one.length - 1 ? here : born[i])));
      next(two.map((i) => ids[i]), two.map((i, x) => (x === two.length - 1 ? here : born[i])));
    }
  }
  return arcs;
}

/** Outline of the preset shapes, so that they can be opened as a free outline and changed edge by edge */
export function presetOutline(inp: RoofInputs): RoofEdge[] {
  const { W, L, roofType } = inp;
  if (roofType === 'free' && inp.outline?.length) return inp.outline;
  const w = Math.min(Math.max(2.5, inp.wingW ?? 4), W, L);
  const y0 = roofType === 'T' ? (L - w) / 2 : 0;
  const x1 = W + Math.max(3, inp.wingL ?? 5);
  const g = { gable: true };
  switch (roofType) {
    case 'gable':
      return [{ x: 0, y: 0, ...g }, { x: W, y: 0 }, { x: W, y: L, ...g }, { x: 0, y: L }];
    case 'leanto':
      return [{ x: 0, y: 0, ...g }, { x: W, y: 0, ...g }, { x: W, y: L, ...g }, { x: 0, y: L }];
    case 'L':
    case 'T':
      return cleanOutline([
        { x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: y0 }, { x: x1, y: y0, ...g }, { x: x1, y: y0 + w }, { x: W, y: y0 + w }, { x: W, y: L }, { x: 0, y: L },
      ].filter((p, i, a) => dist(p, a[(i + 1) % a.length]) > 5e-3));
    default:
      return [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: L }, { x: 0, y: L }];
  }
}

const HOLD = new WeakMap<RoofEdge[], Map<string, RoofPlan>>();

/** Planes, ridges, hips and valleys of a free outline. The last results are kept, since many parts of the app ask for them. */
export function solveRoofPlan(outline: RoofEdge[], slopeDeg: number, overhang: number): RoofPlan {
  const key = `${slopeDeg}|${overhang}`;
  const held = HOLD.get(outline)?.get(key);
  if (held) return held;
  const plan = solve(outline, slopeDeg, overhang);
  if (!HOLD.has(outline)) HOLD.set(outline, new Map());
  HOLD.get(outline)!.set(key, plan);
  return plan;
}

export const roofPlan = (inp: RoofInputs): RoofPlan => solveRoofPlan(presetOutline(inp), inp.slopeDeg, inp.oh);

function solve(outline: RoofEdge[], slopeDeg: number, overhang: number): RoofPlan {
  const issues: ModelIssue[] = [];
  const err = (th: string, en: string) => issues.push({ level: 'error', th, en });
  let edges = cleanOutline(outline);
  if (!isSimple(edges)) {
    err('เส้นขอบเขตตัดกันเองหรือมีมุมซ้อนกัน จึงใช้กรอบสี่เหลี่ยมแทนชั่วคราว กรุณาแก้ขอบเขต', 'The outline crosses itself, so a rectangle around it is used for now. Please correct the outline.');
    const [xs, ys] = [outline.map((p) => p.x), outline.map((p) => p.y)];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs, Math.min(...xs) + 3), Math.min(...ys), Math.max(...ys, Math.min(...ys) + 3)];
    edges = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  }
  const n = edges.length;
  const gable = edges.map((e, i) => {
    if (!e.gable) return false;
    if (canBeGable(edges, i)) return true;
    err(`ด้าน ${i + 1} ติดมุมเว้า ทำเป็นจั่วไม่ได้ จึงคิดเป็นด้านลาด`, `Side ${i + 1} touches an inner corner and cannot be a gable, so it is taken as sloping.`);
    return false;
  });
  if (gable.every(Boolean)) {
    err('ทุกด้านเป็นจั่ว ต้องมีด้านลาดอย่างน้อยหนึ่งด้าน', 'Every side is a gable. At least one side has to slope.');
    const len = (i: number) => dist(edges[i], edges[(i + 1) % n]);
    gable[edges.reduce((b, _, i) => (len(i) > len(b) ? i : b), 0)] = false;
  }

  const o = overhang > 0.05 ? overhang : 0;
  const planes: RoofPlane[] = [];
  const planeOf = edges.map((e, i) => {
    const q = edges[(i + 1) % n];
    const len = dist(e, q);
    const d: Pt = { x: (q.x - e.x) / len, y: (q.y - e.y) / len };
    const nn: Pt = { x: -d.y, y: d.x };
    const tan = gable[i] ? 0 : Math.tan(((e.slopeDeg ?? slopeDeg) * Math.PI) / 180);
    const c = dot(nn, e);
    const same = planes.findIndex((p) => Math.abs(p.tan - tan) < 1e-9 && dist(p.d, d) < 1e-7 && Math.abs(p.c - c) < 1e-4);
    if (same >= 0) return same;
    planes.push({ d, n: nn, c, tan, oh: o });
    return planes.length - 1;
  });
  // The eave line is level all round, so a steeper side reaches out less than a flatter one
  const flattest = Math.min(...planes.filter((p) => p.tan > 0).map((p) => p.tan));
  planes.forEach((p) => {
    if (p.tan > 0) p.oh = (o * flattest) / p.tan;
  });
  const z0 = -o * flattest;

  const attempt = (over: boolean, seed: number): RoofPlan | null => {
    const lines: Line[] = planes.map((p, k) => {
      const turn = jitter(k + 131 * seed) * 1e-6;
      const nn: Pt = { x: p.n.x - turn * p.n.y, y: p.n.y + turn * p.n.x };
      const i = planeOf.indexOf(k);
      const mid: Pt = { x: (edges[i].x + edges[(i + 1) % n].x) / 2, y: (edges[i].y + edges[(i + 1) % n].y) / 2 };
      return { n: nn, c: dot(nn, mid) - (over ? p.oh : 0), v: p.tan > 0 ? (1 / p.tan) * (1 + jitter(k + 57 + 131 * seed) * 1e-6) : 0 };
    });
    // The overhang must not close up a narrow court
    const eave = planeOf.map((_, i) => {
      const { A } = meet(lines[planeOf[(i + n - 1) % n]], lines[planeOf[i]]);
      return A;
    });
    if (!isSimple(eave) || eave.some((p, i) => dot(sub(eave[(i + 1) % n], p), planes[planeOf[i]].d) <= 0)) return null;
    const raw = skeleton(lines, planeOf);
    if (!raw) return null;

    // Points that differ only by the small turn of the lines become one
    const nodes: RoofNode[] = [];
    const nodeOf = (c: Corner): RoofNode => {
      const z = (over ? z0 : 0) + c.t;
      const hit = nodes.find((q) => Math.hypot(q.x - c.p.x, q.y - c.p.y, q.z - z) < 2e-3);
      if (hit) return hit;
      const q = { x: round(c.p.x), y: round(c.p.y), z: round(z) };
      nodes.push(q);
      return q;
    };
    const arcs: RoofArc[] = [];
    const ends = raw.map(({ a, b }): [RoofNode, RoofNode] => [nodeOf(a), nodeOf(b)]);
    raw.forEach(({ planes: [i, j] }, r) => {
      const [p, q] = ends[r];
      if (p === q || i === j) return;
      // Other ridges may end on the way; every piece between such points stands on its own
      const len = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      const on = nodes
        .map((m) => {
          const t = ((m.x - p.x) * (q.x - p.x) + (m.y - p.y) * (q.y - p.y) + (m.z - p.z) * (q.z - p.z)) / (len * len);
          const off = Math.hypot(p.x + t * (q.x - p.x) - m.x, p.y + t * (q.y - p.y) - m.y, p.z + t * (q.z - p.z) - m.z);
          return { m, t: m === p ? 0 : m === q ? 1 : off < 2e-3 ? t : -1 };
        })
        .filter((v) => v.t >= 0 && v.t <= 1)
        .sort((v, w) => v.t - w.t);
      for (let k = 1; k < on.length; k++) {
        const [u, w] = [on[k - 1].m, on[k].m];
        const at = arcs.findIndex((x) => (x.a === u && x.b === w) || (x.a === w && x.b === u));
        if (at < 0) {
          arcs.push({ a: u, b: w, planes: [i, j], kind: 'hip' });
          continue;
        }
        // Two traces with a plane of no width between them: its neighbours meet here
        const same = arcs[at];
        if (same.planes[1] === i) same.planes = [same.planes[0], j];
        else if (same.planes[0] === j) same.planes = [i, same.planes[1]];
        if (same.planes[0] === same.planes[1]) arcs.splice(at, 1);
      }
    });
    arcs.forEach((x) => {
      const [i, j] = x.planes.map((k) => planes[k]);
      // The planes are listed in the order of the outline, so a left turn between them is an outer corner
      const turn = cross(i.n, j.n);
      x.kind = !i.tan || !j.tan ? 'verge' : Math.abs(x.a.z - x.b.z) < 2e-3 ? 'ridge' : turn < 0 ? 'valley' : 'hip';
    });
    const faces: RoofPlan['faces'] = planes.map(() => []);
    arcs.forEach((x) => x.planes.forEach((k) => planes[k].tan && faces[k].push([x.a, x.b])));
    eave.forEach((p, i) => {
      if (planes[planeOf[i]].tan) faces[planeOf[i]].push([nodeOf({ p, t: 0 }), nodeOf({ p: eave[(i + 1) % n], t: 0 })]);
    });
    // Area by strips between the boundary points along the eave, where every width is a straight line
    const faceArea = (k: number): number => {
      const { d, n: nn } = planes[k];
      const stops = [...new Set(faces[k].flat().map((p) => dot(d, p)))].sort((p, q) => p - q);
      const width = (at: number) => {
        const hits = faces[k].flatMap(([p, q]) => {
          const [u, v] = [dot(d, p) - at, dot(d, q) - at];
          return u > 0 !== v > 0 ? [dot(nn, p) + (u / (u - v)) * (dot(nn, q) - dot(nn, p))] : [];
        }).sort((p, q) => p - q);
        return hits.reduce((s, h, i) => s + (i % 2 ? h : -h), 0);
      };
      return stops.slice(1).reduce((s, v, i) => s + width((v + stops[i]) / 2) * (v - stops[i]), 0);
    };
    const areas = planes.map((p, k) => (p.tan ? faceArea(k) : 0));
    const area = areas.reduce((s, a) => s + a, 0);
    // The planes together must cover the outline exactly
    if (Math.abs(area - outlineArea(eave)) > 0.01) return null;
    const surface = areas.reduce((s, a, k) => s + a * Math.hypot(1, planes[k].tan), 0);
    return { area, surface, corners: edges.map(({ x, y }) => ({ x, y })), planeOf, planes, arcs, faces, issues };
  };
  const run = (over: boolean): RoofPlan | null => {
    for (let seed = 0; seed < 6; seed++) {
      const got = attempt(over, seed);
      if (got) return got;
    }
    return null;
  };
  let plan = run(true);
  if (!plan && o) {
    err('ชายคายื่นชนกันในช่องแคบ จึงคิดแบบไม่มีชายคา กรุณาลดชายคาหรือขยายช่อง', 'The overhangs run into each other in a narrow court, so no overhang is used. Reduce it or widen the court.');
    planes.forEach((p) => (p.oh = 0));
    plan = run(false);
  }
  if (plan) return plan;
  const [xs, ys] = [edges.map((p) => p.x), edges.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const boxed = solve([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], slopeDeg, overhang);
  err('หาระนาบหลังคาของขอบเขตนี้ไม่ได้ จึงใช้กรอบสี่เหลี่ยมแทนชั่วคราว กรุณาขยับมุมหรือความชันเล็กน้อย', 'No roof planes were found for this outline, so a rectangle around it is used for now. Move a corner or change a slope slightly.');
  return { ...boxed, issues };
}

/** Slopes in use, from flattest to steepest (degrees) */
export function roofSlopes(inp: RoofInputs): number[] {
  if (inp.roofType !== 'free') return [inp.slopeDeg];
  const used = roofPlan(inp).planes.filter((p) => p.tan > 0).map((p) => Math.round((Math.atan(p.tan) * 1800) / Math.PI) / 10);
  return [...new Set(used)].sort((a, b) => a - b);
}
/** Slopes as text, e.g. "20 / 30" */
export const slopeText = (inp: RoofInputs) => roofSlopes(inp).join(' / ');
/** Slope of a member read from its own two ends (degrees) */
export const slopeOf = (run: number, rise: number) => Math.round((Math.atan2(Math.abs(rise), Math.abs(run)) * 1800) / Math.PI) / 10;
