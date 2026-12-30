import type { RoofInputs, TrussInputs, TrussModel } from '../types/steel';
import { roofHOverL, type RoofModel } from './fem3dSolver';
import { heightOn, roofPlan, type Pt, type RoofPlane } from './roofPlanes';
import type { V3 } from './sectionOutline';
import { trussHOverL } from './truss2dSolver';
import { netCoefficient, ROOF_WIND_CASES, TRUSS_WIND_CASES, UNIFORM_PRESSURE, UNIFORM_SUCTION, type WindCase } from './wind';

/** The loads as a skin over the roof: which part of the surface carries what, for the 3D view. Coordinates are z-up. */

export type LoadKind = 'dead' | 'live' | 'press' | 'lift';
export interface LoadCaseView {
  id: string;
  th: string;
  en: string;
  /** Vertical load on the slope (D), vertical load on plan (Lr), or wind along the normal */
  acts: 'slope' | 'plan' | 'normal';
  wind?: WindCase;
}
export interface LoadFace {
  /** Flat pieces with three or four corners that cover this slope */
  pieces: V3[][];
  /** Outward normal, upwards */
  normal: V3;
  /** Area on the slope (m²) */
  area: number;
  /** Point on the face for the value */
  label: V3;
}
export interface FaceLoad {
  kind: LoadKind;
  /** Value typed in or found for the case (kg/m²), positive towards the roof */
  value: number;
  /** Direction of the arrows */
  dir: V3;
  /** Force on the whole face (kgf) */
  total: V3;
}

/** Same hue for the same kind of load everywhere: arrows, skin and legend */
export const LOAD_COLOR: Record<LoadKind, string> = { dead: '#b45309', live: '#16a34a', press: '#2563eb', lift: '#e11d48' };

export function loadCaseViews(inp: RoofInputs | TrussInputs): LoadCaseView[] {
  const truss = 'span' in inp;
  const wind = inp.windByFace === false ? [] : truss ? TRUSS_WIND_CASES : ROOF_WIND_CASES;
  return [
    { id: 'DL', th: 'น้ำหนักคงที่ (D)', en: 'Dead load (D)', acts: 'slope' },
    { id: 'Lr', th: 'น้ำหนักจร (Lr)', en: 'Roof live load (Lr)', acts: 'plan' },
    { id: 'Wp', th: 'ลมกดเท่ากันทุกผืน (W+)', en: 'Uniform wind pressure (W+)', acts: 'normal' },
    { id: 'Wm', th: 'ลมยกเท่ากันทุกผืน (W−)', en: 'Uniform wind uplift (W−)', acts: 'normal' },
    ...wind.map((w): LoadCaseView => ({ id: w.id, th: w.th, en: `Wind ${w.id.slice(0, 2)}, largest ${w.effect === 'down' ? 'pressure' : 'suction'}`, acts: 'normal', wind: w })),
  ];
}

export function faceLoad(c: LoadCaseView, face: Pick<LoadFace, 'normal' | 'area'>, inp: RoofInputs | TrussInputs, hOverL: (dir: readonly number[]) => number): FaceLoad {
  const { normal: n, area } = face;
  if (c.acts === 'normal') {
    const k = c.wind ? netCoefficient(n, c.wind, hOverL(c.wind.dir)) : c.id === 'Wp' ? UNIFORM_PRESSURE : -UNIFORM_SUCTION;
    const value = inp.wl * k;
    const s = value >= 0 ? -1 : 1;
    return { kind: value >= 0 ? 'press' : 'lift', value, dir: n.map((v) => s * v) as V3, total: n.map((v) => -value * area * v) as V3 };
  }
  const value = c.acts === 'slope' ? inp.dlRoof + inp.dlCeil : inp.ll;
  return { kind: c.acts === 'slope' ? 'dead' : 'live', value, dir: [0, 0, -1], total: [0, 0, -value * area * (c.acts === 'plan' ? n[2] : 1)] };
}

const areaOf = (p: V3[]) => {
  let s = 0;
  for (let i = 2; i < p.length; i++) {
    const [u, v] = [1, 2].map((k) => p[k === 1 ? i - 1 : i].map((c, j) => c - p[0][j]));
    s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return s;
};
const centre = (p: V3[]): V3 => [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length) as V3;

function face(pieces: V3[][], normal: V3): LoadFace | null {
  const areas = pieces.map(areaOf);
  const area = areas.reduce((a, b) => a + b, 0);
  if (area < 1e-3) return null;
  return { pieces, normal, area, label: centre(pieces[areas.indexOf(Math.max(...areas))]) };
}

const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;

/** Cuts a slope, given by the lines around it, into strips across its eave where every edge is straight */
function strips(pl: RoofPlane, around: Array<[Pt, Pt]>): V3[][] {
  const stops = [...new Set(around.flat().map((p) => Math.round(dot(pl.d, p) * 1e5) / 1e5))].sort((a, b) => a - b);
  const lift = (u: number, w: number): V3 => {
    const p = { x: pl.d.x * u + pl.n.x * w, y: pl.d.y * u + pl.n.y * w };
    return [p.x, p.y, heightOn(pl, p)];
  };
  return stops.slice(1).flatMap((u1, i) => {
    const u0 = stops[i];
    if (u1 - u0 < 1e-3) return [];
    const mid = (u0 + u1) / 2;
    const hits = around
      .filter(([a, b]) => dot(pl.d, a) > mid !== dot(pl.d, b) > mid)
      .map(([a, b]) => {
        const [ua, ub, wa, wb] = [dot(pl.d, a), dot(pl.d, b), dot(pl.n, a), dot(pl.n, b)];
        const at = (u: number) => wa + ((u - ua) / (ub - ua)) * (wb - wa);
        return { mid: at(mid), w0: at(u0), w1: at(u1) };
      })
      .sort((a, b) => a.mid - b.mid);
    const out: V3[][] = [];
    for (let k = 0; k + 1 < hits.length; k += 2) {
      const [lo, hi] = [hits[k], hits[k + 1]];
      const ring = [lift(u0, lo.w0), lift(u1, lo.w1), lift(u1, hi.w1), lift(u0, hi.w0)];
      out.push(ring.filter((p, j) => Math.hypot(...p.map((c, m) => c - ring[(j + 3) % 4][m])) > 1e-4));
    }
    return out.filter((p) => p.length > 2);
  });
}

/** A manila roof is a hip roof whose ends stop at a small gable, so its long slopes run on up to the ridge there */
function manilaFaces(inp: RoofInputs): Array<{ pl: RoofPlane; around: Array<[Pt, Pt]> }> {
  const { W, L } = inp;
  const rot = W > L;
  const [B, D] = rot ? [L, W] : [W, L];
  const [H, o, tan] = [B / 2, inp.oh > 0.05 ? inp.oh : 0, Math.tan((inp.slopeDeg * Math.PI) / 180)];
  const hip = Math.min(H * Math.max(0.3, Math.min(0.8, (inp.manilaRatio ?? 55) / 100)), D * 0.35);
  const P = (u: number, v: number): Pt => (rot ? { x: v, y: u } : { x: u, y: v });
  const make = (n: [number, number], c: number, ring: Array<[number, number]>) => {
    const pts = ring.map(([u, v]) => P(u, v));
    return { pl: { d: P(-n[1], n[0]), n: P(...n), c, tan, oh: o }, around: pts.map((p, i): [Pt, Pt] => [p, pts[(i + 1) % pts.length]]) };
  };
  return [
    make([1, 0], 0, [[-o, -o], [hip, hip], [H, hip], [H, D - hip], [hip, D - hip], [-o, D + o]]),
    make([-1, 0], -B, [[B + o, -o], [B - hip, hip], [H, hip], [H, D - hip], [B - hip, D - hip], [B + o, D + o]]),
    make([0, 1], 0, [[-o, -o], [hip, hip], [B - hip, hip], [B + o, -o]]),
    make([0, -1], -D, [[-o, D + o], [hip, D - hip], [B - hip, D - hip], [B + o, D + o]]),
  ];
}

export function roofLoadFaces(inp: RoofInputs): LoadFace[] {
  const plan = inp.roofType === 'manila' ? null : roofPlan(inp);
  const slopes = plan ? plan.planes.map((pl, k) => ({ pl, around: plan.faces[k] })) : manilaFaces(inp);
  return slopes.flatMap(({ pl, around }) => {
    if (!pl.tan) return [];
    const len = Math.hypot(1, pl.tan);
    return face(strips(pl, around), [(-pl.n.x * pl.tan) / len, (-pl.n.y * pl.tan) / len, 1 / len]) ?? [];
  });
}

/** Every panel of the top chord from the first truss to the last; neighbours with one slope are one face */
export function trussLoadFaces(model: TrussModel): LoadFace[] {
  const { inp, nodes, members } = model;
  const [y0, y1] = inp.nBays > 1 ? [0, (inp.nBays - 1) * inp.spacing] : [-inp.spacing / 2, inp.spacing / 2];
  const panels = members
    .filter((m) => m.group === 'tc' && m.tribH > 0)
    .map((m) => [nodes[m.n1], nodes[m.n2]].sort((a, b) => a.x - b.x))
    .sort((a, b) => a[0].x - b[0].x);
  const runs: Array<{ slope: number; list: typeof panels }> = [];
  panels.forEach((p) => {
    const slope = (p[1].z - p[0].z) / (p[1].x - p[0].x);
    const last = runs[runs.length - 1];
    if (last && Math.abs(last.slope - slope) < 1e-6) last.list.push(p);
    else runs.push({ slope, list: [p] });
  });
  return runs.flatMap(({ slope, list }) => {
    const [a, b] = [list[0][0], list[list.length - 1][1]];
    const len = Math.hypot(1, slope);
    return face([[[a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z]]], [-slope / len, 0, 1 / len]) ?? [];
  });
}

/** Points for the arrows, evenly spread over a face: `step` apart, at least one on every face */
export function arrowPoints(f: LoadFace, step: number): V3[] {
  const out: V3[] = [];
  f.pieces.forEach((p) => {
    const [x0, x1] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))];
    const [yA, yB] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
    const inside = (x: number, y: number) => {
      const side = p.map((q, i) => {
        const r = p[(i + 1) % p.length];
        return (r[0] - q[0]) * (y - q[1]) - (r[1] - q[1]) * (x - q[0]);
      });
      return side.every((s) => s >= 0) || side.every((s) => s <= 0);
    };
    for (let i = Math.ceil(x0 / step - 0.5); (i + 0.5) * step <= x1; i++) {
      for (let j = Math.ceil(yA / step - 0.5); (j + 0.5) * step <= yB; j++) {
        const [x, y] = [(i + 0.5) * step, (j + 0.5) * step];
        if (!inside(x, y)) continue;
        const [n, q] = [f.normal, p[0]];
        out.push([x, y, q[2] - (n[0] * (x - q[0]) + n[1] * (y - q[1])) / n[2]]);
      }
    }
  });
  return out.length ? out : [f.label];
}

export interface Cladding { faces: LoadFace[]; cases: LoadCaseView[]; load: (c: LoadCaseView, f: LoadFace) => FaceLoad }

export const roofCladding = (model: RoofModel): Cladding => {
  const hL = roofHOverL(model);
  return { faces: roofLoadFaces(model.inp), cases: loadCaseViews(model.inp), load: (c, f) => faceLoad(c, f, model.inp, hL) };
};
export const trussCladding = (model: TrussModel): Cladding => {
  const hL = trussHOverL(model);
  return { faces: trussLoadFaces(model), cases: loadCaseViews(model.inp), load: (c, f) => faceLoad(c, f, model.inp, hL) };
};
