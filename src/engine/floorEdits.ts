import type { FloorEdits, RoofInputs } from '../types/steel';
import { joinRuns, without } from './roofFloor';
import type { RoofModel } from './roofGeometry';
import { insidePlan, moveColumn, planOutline, toEdge, type PlanColumn, type PlanPoint } from './roofSketch';

/** Picking, taking out, moving and drawing level beams (อเส) and king posts (เสาดั้ง) on the plan */

type Seg = [PlanPoint, PlanPoint];
type Quad = [number, number, number, number];
export interface PlanBeam {
  a: PlanPoint;
  b: PlanPoint;
  /** Pieces between columns and crossing beams */
  spans: Seg[];
  /** On a wall line: it carries the roof edge and stays */
  wall: boolean;
}
export interface PlanPost extends PlanPoint {
  /** Height (m) */
  h: number;
}

const cm = (v: number) => Math.round(v * 100) / 100 + 0;
const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;
const dist = (a: PlanPoint, b: PlanPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const EMPTY: FloorEdits = { cut: [], add: [], postOff: [], postOn: [] };
const quad = ([a, b]: Seg): Quad => [mm(a.x), mm(a.y), mm(b.x), mm(b.y)];
const seg = ([a, b, c, d]: Quad): Seg => [{ x: a, y: b }, { x: c, y: d }];

/** Level beams as they stand in the model, whole lines with the joints that divide them */
export function planBeams(model: RoofModel): PlanBeam[] {
  const { nodes, elems, supports } = model;
  const ring = planOutline(model.inp);
  const onWall = (p: PlanPoint) => ring.some((a, i) => toEdge(a, ring[(i + 1) % ring.length], p).off < 0.03);
  const pieces = elems
    .filter((e) => e.group === 'eave' && !e.isOverhang && nodes[e.n1].z < 0.01 && nodes[e.n2].z < 0.01)
    .map((e): Seg => [nodes[e.n1], nodes[e.n2]].map(({ x, y }) => ({ x, y })) as Seg);
  const mid = ([a, b]: Seg) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return [true, false].flatMap((wall) => joinRuns(pieces.filter((s) => onWall(mid(s)) === wall)).map(([a, b]) => ({ a, b, wall }))).map((run) => {
    const len = dist(run.a, run.b);
    const d = { x: (run.b.x - run.a.x) / len, y: (run.b.y - run.a.y) / len };
    const across = pieces.filter(([a, b]) => Math.abs(d.x * (b.y - a.y) - d.y * (b.x - a.x)) > 0.05 * dist(a, b)).flat();
    const stops = [run.a, run.b, ...supports, ...across]
      .filter((p) => toEdge(run.a, run.b, p).off < 0.03)
      .map((p) => (p.x - run.a.x) * d.x + (p.y - run.a.y) * d.y)
      .sort((p, q) => p - q)
      .filter((v, i, all) => !i || v - all[i - 1] > 0.05);
    stops[stops.length - 1] = len;
    const at = (s: number) => ({ x: run.a.x + d.x * s, y: run.a.y + d.y * s });
    return { ...run, spans: stops.slice(1).map((s, i): Seg => [at(stops[i]), at(s)]) };
  });
}

export function planPosts(model: RoofModel): PlanPost[] {
  const out: PlanPost[] = [];
  model.elems.filter((e) => e.group === 'king').forEach((e) => {
    const [p, q] = [model.nodes[e.n1], model.nodes[e.n2]];
    const h = Math.max(p.z, q.z);
    const known = out.find((o) => dist(o, p) < 0.02);
    if (known) known.h = Math.max(known.h, h);
    else out.push({ x: p.x, y: p.y, h });
  });
  return out;
}

const editsOf = (inp: RoofInputs): FloorEdits => inp.floorEdits ?? EMPTY;
const withEdits = (inp: RoofInputs, e: FloorEdits): RoofInputs => ({ ...inp, floorEdits: Object.values(e).some((l) => l.length) ? e : undefined });
const same = (p: PlanPoint) => ([x, y]: [number, number]) => Math.hypot(p.x - x, p.y - y) < 0.12;
const less = (list: Quad[], s: Seg) => list.flatMap((q) => without(seg(q), [s]).map(quad));

export function cutBeam(inp: RoofInputs, s: Seg): RoofInputs {
  const e = editsOf(inp);
  return withEdits(inp, {
    ...e,
    cut: joinRuns([...e.cut.map(seg), s]).map(quad),
    add: less(e.add, s),
    // Posts placed by hand on that beam go with it
    postOn: e.postOn.filter(([x, y]) => toEdge(s[0], s[1], { x, y }).off > 0.03),
  });
}

export function addBeam(inp: RoofInputs, s: Seg): RoofInputs {
  const e = editsOf(inp);
  return withEdits(inp, { ...e, cut: less(e.cut, s), add: joinRuns([...e.add.map(seg), s]).map(quad) });
}

/** Moves a beam square to itself. With `cols` the columns on it go along, except those on the corners of the outline. */
export function moveBeam(inp: RoofInputs, s: Seg, by: number, cols: PlanColumn[] = []): RoofInputs | null {
  const len = dist(...s);
  const d = { x: (-(s[1].y - s[0].y) / len) * by, y: ((s[1].x - s[0].x) / len) * by };
  const to = s.map((p) => ({ x: p.x + d.x, y: p.y + d.y })) as Seg;
  const ring = planOutline(inp);
  let next = inp;
  if (!inp.importedFromLabel) {
    let now = cols;
    for (const c of cols) {
      if (toEdge(s[0], s[1], c).off > 0.03 || ring.some((p) => dist(p, c) < 0.02)) continue;
      const at = { x: cm(c.x + d.x), y: cm(c.y + d.y) };
      const moved = insidePlan(inp, at) ? moveColumn(next, now, c.id, at) : null;
      if (!moved) return null;
      next = { ...next, ...moved };
      now = moved.customSupports!;
    }
  }
  // Posts placed by hand on the beam go along where the ridge runs that way; the model finds the exact spot
  const ride = editsOf(inp).postOn.filter(([x, y]) => toEdge(s[0], s[1], { x, y }).off < 0.03);
  next = addBeam(cutBeam(next, s), to);
  const e = editsOf(next);
  return withEdits(next, { ...e, postOn: [...e.postOn, ...ride.map(([x, y]): [number, number] => [mm(x + d.x), mm(y + d.y)])] });
}

export function removePost(inp: RoofInputs, p: PlanPoint): RoofInputs {
  const e = editsOf(inp);
  return withEdits(inp, { ...e, postOn: e.postOn.filter((q) => !same(p)(q)), postOff: [...e.postOff.filter((q) => !same(p)(q)), [mm(p.x), mm(p.y)]] });
}

export function addPost(inp: RoofInputs, p: PlanPoint): RoofInputs {
  const e = editsOf(inp);
  return withEdits(inp, { ...e, postOff: e.postOff.filter((q) => !same(p)(q)), postOn: [...e.postOn.filter((q) => !same(p)(q)), [mm(p.x), mm(p.y)]] });
}

/** Where a king post can stand near the pointer: under a ridge, hip, valley or rafter beam, on a level beam when one is close */
export function postSpot(model: RoofModel, p: PlanPoint, step: number, reach: number): PlanPoint | null {
  const { nodes, elems } = model;
  const roof = elems.filter((e) => !e.isOverhang && ['ridge', 'hip', 'valley', 'bridge'].includes(e.group));
  const near = roof
    .map((e) => {
      const [a, b] = [nodes[e.n1], nodes[e.n2]];
      return { a, b, ...toEdge(a, b, p) };
    })
    .sort((u, v) => u.off - v.off)[0];
  if (!near || near.off > reach) return null;
  const { a, b, t } = near;
  const len = dist(a, b);
  const at = (s: number) => ({ x: a.x + ((b.x - a.x) * s) / len, y: a.y + ((b.y - a.y) * s) / len, z: a.z + ((b.z - a.z) * s) / len });
  const beams = planBeams(model);
  // Joints with level beams first, then round distances along straight lines
  const cross = beams.flatMap((m) => {
    const [ex, ey] = [m.b.x - m.a.x, m.b.y - m.a.y];
    const den = (b.x - a.x) * ey - (b.y - a.y) * ex;
    if (Math.abs(den) < 1e-6) return [];
    const s = (((m.a.x - a.x) * ey - (m.a.y - a.y) * ex) / den) * len;
    return s > -0.01 && s < len + 0.01 && toEdge(m.a, m.b, at(s)).off < 0.03 ? [s] : [];
  });
  const s0 = t * len;
  const joint = cross.filter((s) => Math.abs(s - s0) < reach).sort((u, v) => Math.abs(u - s0) - Math.abs(v - s0))[0];
  let q = at(joint ?? s0);
  if (joint === undefined) {
    const k = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y';
    const want = Math.round(q[k] / step) * step;
    const s = ((want - a[k]) / (b[k] - a[k])) * len;
    if (s >= 0 && s <= len) q = at(s);
  }
  return q.z > 0.15 ? { x: mm(q.x), y: mm(q.y) } : null;
}

/** End of a beam being drawn: on a column, on another beam or a wall, else on the grid; square to the plan from `from` */
export function beamSpot(model: RoofModel, cols: PlanColumn[], from: PlanPoint | null, p: PlanPoint, step: number, reach: number): PlanPoint {
  const col = cols.filter((c) => dist(c, p) < reach).sort((a, b) => dist(a, p) - dist(b, p))[0];
  if (col) return { x: col.x, y: col.y };
  const beams = planBeams(model);
  let q = { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step };
  if (from) {
    // Nearly level or upright lines are made exactly so
    const [dx, dy] = [Math.abs(p.x - from.x), Math.abs(p.y - from.y)];
    const lock = dx > 3 * dy ? 'y' : dy > 3 * dx ? 'x' : null;
    if (lock) {
      q[lock] = from[lock];
      const k = lock === 'x' ? 'y' : 'x';
      const hits = beams.flatMap((b) => {
        const e = b.b[lock] - b.a[lock];
        if (Math.abs(e) < 1e-6) return [];
        const t = (from[lock] - b.a[lock]) / e;
        return t > -0.001 && t < 1.001 ? [b.a[k] + t * (b.b[k] - b.a[k])] : [];
      });
      const hit = hits.filter((v) => Math.abs(v - p[k]) < reach).sort((u, v) => Math.abs(u - p[k]) - Math.abs(v - p[k]))[0];
      if (hit !== undefined) q[k] = hit;
      return { x: mm(q.x), y: mm(q.y) };
    }
  }
  const near = beams.map((b) => ({ b, ...toEdge(b.a, b.b, q) })).sort((u, v) => u.off - v.off)[0];
  if (near && toEdge(near.b.a, near.b.b, p).off < reach) q = { x: near.b.a.x + near.t * (near.b.b.x - near.b.a.x), y: near.b.a.y + near.t * (near.b.b.y - near.b.a.y) };
  return { x: mm(q.x), y: mm(q.y) };
}
