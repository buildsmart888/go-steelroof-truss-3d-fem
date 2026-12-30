import type { ModelIssue, RoofInputs, Support3D } from '../types/steel';
import { MERGE, type MemberLine, type P3, type RoofLayout } from './roofGeometry';
import { heightOn, inward, isReflex, roofPlan, type Pt, type RoofPlan, type RoofPlane } from './roofPlanes';
import { COLUMN_SNAP, importedColumnIssues, supportKey, type PlacedColumn } from './roofSupports';

/**
 * Framing of a free roof: beams on the wall lines and across every wing opening, king posts on tie beams under the
 * ridges and their ends, then hips, valleys, rafters and purlins plane by plane.
 */

const EPS = 1e-6;
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const go = (p: Pt, d: Pt, s: number): Pt => ({ x: p.x + s * d.x, y: p.y + s * d.y });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const turn = (d: Pt): Pt => ({ x: -d.y, y: d.x });
type Seg = [Pt, Pt];

const parts = (len: number, max: number) => Math.max(1, Math.ceil(len / max - 0.02));
/** Keeps values in priority order, skipping any closer than `gap` to one already kept */
export function keepApart(byPriority: number[], gap: number): number[] {
  const kept: number[] = [];
  byPriority.forEach((v) => {
    if (kept.every((k) => Math.abs(k - v) >= gap - EPS)) kept.push(v);
  });
  return kept.sort((p, q) => p - q);
}
function subdivide(breaks: number[], max: number): number[] {
  const out = [breaks[0]];
  for (let i = 1; i < breaks.length; i++) {
    const n = parts(breaks[i] - breaks[i - 1], max);
    for (let k = 1; k <= n; k++) out.push(breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / n);
  }
  return out;
}

const offLine = (s: Seg, p: Pt) => Math.abs(cross(sub(s[1], s[0]), sub(p, s[0]))) / dist(s[0], s[1]);
/** Distance from p to a segment */
function toSegment([a, b]: Seg, p: Pt): { d: number; at: Pt } {
  const ab = sub(b, a);
  const t = Math.min(1, Math.max(0, dot(sub(p, a), ab) / dot(ab, ab)));
  const at = go(a, ab, t);
  return { d: dist(p, at), at };
}

/** Even-odd test against an unordered set of boundary segments */
export function insideSegments(segs: Seg[], p: Pt): boolean {
  let odd = false;
  segs.forEach(([a, b]) => {
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) odd = !odd;
  });
  return odd;
}

/** Parts of the line o + s·d that lie in a region. On its boundary, `both` asks for the region on both sides of the line. */
export function clipLine(segs: Seg[], o: Pt, d: Pt, both: boolean): Array<[number, number]> {
  const cuts: number[] = [];
  segs.forEach(([a, b]) => {
    const [da, db] = [cross(d, sub(a, o)), cross(d, sub(b, o))];
    if (Math.abs(da) < 1e-4) cuts.push(dot(d, sub(a, o)));
    if (Math.abs(db) < 1e-4) cuts.push(dot(d, sub(b, o)));
    if ((da < -1e-4 && db > 1e-4) || (da > 1e-4 && db < -1e-4)) cuts.push(dot(d, sub(go(a, sub(b, a), da / (da - db)), o)));
  });
  cuts.sort((p, q) => p - q);
  const out: Array<[number, number]> = [];
  const side = turn(d);
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] < 1e-3) continue;
    const mid = go(o, d, (cuts[i] + cuts[i - 1]) / 2);
    const [l, r] = [insideSegments(segs, go(mid, side, 1e-3)), insideSegments(segs, go(mid, side, -1e-3))];
    if (both ? !(l && r) : !(l || r)) continue;
    const last = out[out.length - 1];
    if (last && cuts[i - 1] - last[1] < 1e-3) last[1] = cuts[i];
    else out.push([cuts[i - 1], cuts[i]]);
  }
  return out;
}

const normalOf = (p: RoofPlane): P3 => {
  const cos = 1 / Math.hypot(1, p.tan);
  return [-p.n.x * p.tan * cos, -p.n.y * p.tan * cos, cos];
};

/** Beam lines at column-head level that are known from the outline alone: walls, and a beam across each wing opening */
export function wallAndOpeningLines(plan: Pick<RoofPlan, 'corners'>): { walls: Seg[]; openings: Seg[] } {
  const { corners } = plan;
  const n = corners.length;
  const walls: Seg[] = corners.map((p, i) => [p, corners[(i + 1) % n]]);
  const openings: Seg[] = [];
  const cast = (o: Pt, d: Pt): Pt | null => {
    let best = Infinity;
    [...walls, ...openings].forEach(([a, b]) => {
      const ab = sub(b, a);
      const den = cross(d, ab);
      if (Math.abs(den) < 1e-9) {
        // A wall in line with the ray stops it at its nearer end
        if (Math.abs(cross(d, sub(a, o))) < 1e-4) [a, b].forEach((p) => {
          const s = dot(d, sub(p, o));
          if (s > 0.01) best = Math.min(best, s);
        });
        return;
      }
      const s = cross(sub(a, o), ab) / den;
      const t = cross(sub(a, o), d) / den;
      if (s > 0.01 && t > -1e-6 && t < 1 + 1e-6) best = Math.min(best, s);
    });
    return best < Infinity ? go(o, d, best) : null;
  };
  corners.forEach((p, i) => {
    if (!isReflex(corners, i)) return;
    const unit = (a: Pt, b: Pt): Pt => ({ x: (b.x - a.x) / dist(a, b), y: (b.y - a.y) / dist(a, b) });
    const rays = [unit(corners[(i + n - 1) % n], p), unit(corners[(i + 1) % n], p)].map((d) => cast(p, d)).filter((q): q is Pt => q !== null);
    if (!rays.length) return;
    const q = rays.reduce((b, r) => (dist(p, r) < dist(p, b) - 1e-6 ? r : b));
    if (!openings.some((s) => toSegment(s, p).d < 0.01 && toSegment(s, q).d < 0.01)) openings.push([p, q]);
  });
  return { walls, openings };
}

/** Column positions along the walls: every corner, then equal bays in line with those on the opposite wall */
export function autoColumns(plan: Pick<RoofPlan, 'corners'>, colSp: number): Pt[] {
  const { corners } = plan;
  const { walls, openings } = wallAndOpeningLines(plan);
  const gap = 0.35 * colSp;
  const out: Pt[] = [];
  const put = (p: Pt) => {
    if (out.every((q) => dist(p, q) > 0.05)) out.push(p);
  };
  walls.forEach(([a, b]) => {
    const len = dist(a, b);
    const d: Pt = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    put(a);
    const at = (p: Pt) => dot(sub(p, a), d);
    const stops = [...corners, ...openings.flat()].map(at).filter((s) => s > gap && s < len - gap);
    subdivide(keepApart([0, len, ...stops], gap), colSp).slice(1, -1).forEach((s) => put(go(a, d, s)));
  });
  openings.forEach(([a, b]) => [a, b].forEach(put));
  return out;
}

export function layoutFree(inp: RoofInputs): RoofLayout {
  const plan = roofPlan(inp);
  const { corners, planes, planeOf, arcs, faces } = plan;
  const issues: ModelIssue[] = [...plan.issues];
  const lines: MemberLine[] = [];
  const n = corners.length;
  const o = Math.max(0, ...planes.filter((p) => !p.tan).map((p) => p.oh), ...planes.map((p) => p.oh));
  const rafSp = Math.max(0.6, inp.rafSp);
  const colSp = Math.max(2, inp.colSp);
  const purSp = Math.max(0.4, inp.purSp || 1);
  const lb = inp.enablePurlin ? purSp : undefined;
  const { walls, openings } = wallAndOpeningLines(plan);
  const base = [...walls, ...openings];
  const inside = (p: Pt) => insideSegments(walls, p);
  const up = (p: Pt, z: number): P3 => [p.x, p.y, z];
  const on = (k: number, p: Pt): P3 => up(p, heightOn(planes[k], p));
  const add = (group: MemberLine['group'], a: P3, b: P3, rest: Partial<MemberLine> = {}) => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > MERGE) lines.push({ group, a, b, trib: 0, ...rest });
  };
  const sloped = planes.flatMap((p, k) => (p.tan ? [k] : []));
  const cosOf = (k: number) => 1 / Math.hypot(1, planes[k].tan);
  const topOf = planes.map((p, k) => Math.max(0, ...faces[k].flat().map((q) => inward(p, q))));

  // Level lines at the top of a plane: ridges, and high walls across the slope
  const ridges = arcs.filter((a) => a.kind === 'ridge');
  const highWalls = sloped.flatMap((k) =>
    planes.flatMap((g, w) => {
      if (g.tan || dot(g.n, planes[k].n) > -0.99999) return [];
      const s = inward(planes[k], walls[planeOf.indexOf(w)][0]);
      const from = go({ x: 0, y: 0 }, planes[k].n, planes[k].c + s);
      return s > 0.3 ? clipLine(faces[k], from, planes[k].d, false).map(([p, q]) => ({ k, s, a: go(from, planes[k].d, p), b: go(from, planes[k].d, q) })) : [];
    })
  );

  // ── Purlin levels, as distance in from the eave; planes of one slope share them, so they meet on hips and valleys ──
  const levelsOf = new Map<string, number[]>();
  const levels = (k: number): number[] => {
    if (!inp.enablePurlin) return [];
    const key = planes[k].tan.toFixed(6);
    const known = levelsOf.get(key);
    if (known) return known;
    const like = sloped.filter((j) => planes[j].tan.toFixed(6) === key);
    const max = Math.max(...like.map((j) => topOf[j]));
    const fixed = [
      ...ridges.flatMap((r) => r.planes.filter((j) => like.includes(j)).map((j) => inward(planes[j], r.a))),
      ...highWalls.filter((h) => like.includes(h.k)).map((h) => h.s),
      max,
    ].sort((p, q) => q - p);
    const step = purSp * cosOf(k);
    const oh = planes[k].oh;
    const list = subdivide(keepApart([0, ...fixed], 0.25), step).slice(1);
    const m = parts(oh, step);
    if (oh) for (let i = 0; i < m; i++) list.push(-oh + (oh * i) / m);
    list.sort((p, q) => p - q);
    levelsOf.set(key, list);
    return list;
  };
  /** Load strip measured on the slope at level s of plane k; `cap` when the plane ends there */
  const strip = (k: number, s: number, cap = false): number => {
    if (!inp.enablePurlin) return 0;
    const all = [...levels(k), 0].sort((p, q) => p - q);
    const below = all.filter((l) => l < s - EPS).pop();
    const above = cap ? undefined : [...all, topOf[k]].filter((l) => l > s + EPS).sort((p, q) => p - q)[0];
    return ((below === undefined ? 0 : s - below) + (above === undefined ? 0 : above - s)) / 2 / cosOf(k);
  };

  // ── Columns ──
  const supports: RoofLayout['supports'] = [];
  const cols: PlacedColumn[] = [];
  if (inp.customSupports?.length) {
    const outside: string[] = [];
    const twice: string[] = [];
    inp.customSupports.forEach((c) => {
      const label = c.label || c.id;
      const corner = corners.find((p) => dist(p, c) <= COLUMN_SNAP);
      const line = base.map((s) => toSegment(s, c)).filter((h) => h.d <= COLUMN_SNAP).sort((p, q) => p.d - q.d)[0];
      const at = corner ?? line?.at ?? (inside(c) ? { x: c.x, y: c.y } : null);
      if (!at) outside.push(label);
      else if (cols.some((q) => dist(q, at) < 0.05)) twice.push(label);
      else cols.push({ label, x: at.x, y: at.y, srcX: c.x, srcY: c.y });
    });
    issues.push(...importedColumnIssues(inp.customSupports.length, cols, outside, twice));
  } else {
    autoColumns(plan, colSp).forEach((p, i) => cols.push({ label: `C${i + 1}`, x: p.x, y: p.y, srcX: p.x, srcY: p.y }));
  }
  const [minX, minY] = [Math.min(...cols.map((c) => c.x)), Math.min(...cols.map((c) => c.y))];
  cols.forEach((c) => {
    // Roller option: only the first line in each direction keeps the roof in place
    const [rx, ry] = [c.x > minX + COLUMN_SNAP, c.y > minY + COLUMN_SNAP];
    const own = Boolean(inp.customSupports?.length);
    supports.push({
      key: supportKey(c.srcX, c.srcY), x: c.x, y: c.y, label: c.label,
      ...(own && { srcX: c.srcX, srcY: c.srcY }),
      farRelease: rx && ry ? 'rollerXY' : rx ? 'rollerX' : ry ? 'rollerY' : undefined,
    } satisfies Omit<Support3D, 'id' | 'nodeId' | 'z'>);
  });

  // ── Tie beams and king posts ──
  const ties: Seg[] = [];
  const reach = (p: Pt, d: Pt): Pt | null => {
    let best = Infinity;
    base.forEach(([a, b]) => {
      const ab = sub(b, a);
      const den = cross(d, ab);
      if (Math.abs(den) < 1e-9) return;
      const s = cross(sub(a, p), ab) / den;
      const t = cross(sub(a, p), d) / den;
      if (s > 0.02 && t > -1e-6 && t < 1 + 1e-6) best = Math.min(best, s);
    });
    return best < Infinity ? go(p, d, best) : null;
  };
  /** Beam through p along d between the walls or opening beams on either side */
  const chord = (p: Pt, d: Pt): Seg | null => {
    const back = { x: -d.x, y: -d.y };
    const mid = (q: Pt | null) => (q && inside({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }) ? q : null);
    const [a, b] = [mid(reach(p, back)), mid(reach(p, d))];
    return a || b ? [a ?? p, b ?? p] : null;
  };
  const onBeam = (p: Pt) => [...base, ...ties].some((s) => toSegment(s, p).d < 0.02);
  const tie = (s: Seg): boolean => {
    const twin = [...base, ...ties].find((t) => offLine(t, s[0]) < 0.25 && offLine(t, s[1]) < 0.25 && toSegment(t, { x: (s[0].x + s[1].x) / 2, y: (s[0].y + s[1].y) / 2 }).d < 0.25);
    if (twin) return false;
    ties.push(s);
    return true;
  };
  type Post = { p: Pt; z: number; ridge?: Pt; planes?: [number, number] };
  const posts: Post[] = [];
  const post = (q: Post) => {
    if (q.z > 0.15 && posts.every((r) => dist(r.p, q.p) > MERGE)) posts.push(q);
  };
  const dirOf = (a: Pt, b: Pt): Pt => ({ x: (b.x - a.x) / dist(a, b), y: (b.y - a.y) / dist(a, b) });
  // Where ridges end or meet hips and valleys
  [...new Set(arcs.flatMap((a) => [a.a, a.b]))].forEach((q) => {
    if (q.z < 0.15 || !inside(q) || walls.some((w) => toSegment(w, q).d < 0.02)) return;
    const at = ridges.filter((r) => r.a === q || r.b === q);
    if (!onBeam(q)) {
      const dirs = at.length
        ? at.flatMap((r) => [turn(dirOf(r.a, r.b)), dirOf(r.a, r.b)])
        : [...new Set(arcs.filter((r) => r.a === q || r.b === q).flatMap((r) => r.planes))].flatMap((k) => [planes[k].n, planes[k].d]);
      const best = dirs.map((d) => chord(q, d)).filter((s): s is Seg => s !== null).sort((s, t) => dist(...s) - dist(...t))[0];
      if (best) ties.push(best);
    }
    post({ p: q, z: q.z, ridge: at[0] && dirOf(at[0].a, at[0].b), planes: at[0]?.planes });
  });
  // Ridges over gable walls
  ridges.forEach((r) =>
    walls.forEach((w) => {
      const [d, e] = [sub(r.b, r.a), sub(w[1], w[0])];
      const den = cross(d, e);
      if (Math.abs(den) < 1e-9) return;
      const s = cross(sub(w[0], r.a), e) / den;
      const t = cross(sub(w[0], r.a), d) / den;
      if (s > -1e-6 && s < 1 + 1e-6 && t > 0 && t < 1) post({ p: go(r.a, d, s), z: r.a.z, ridge: dirOf(r.a, r.b), planes: r.planes });
    })
  );
  // High wall of a lean-to: posts on its columns and corners
  highWalls.forEach((h) => {
    const w = walls.find((s) => offLine(s, h.a) < 0.02 && offLine(s, h.b) < 0.02);
    if (w) [...w, ...cols].filter((c) => offLine(w, c) < 0.02 && toSegment([h.a, h.b], c).d < 0.02).forEach((c) => post({ p: { x: c.x, y: c.y }, z: heightOn(planes[h.k], c) }));
  });
  // A frame at every column row that passes under a ridge or ends at a high wall
  cols.forEach((c) => {
    const w = walls.findIndex((s) => toSegment(s, c).d < 0.02);
    if (w >= 0 && corners.some((p) => dist(p, c) < 0.02)) return;
    const from = [...ridges].sort((r, s) => toSegment([r.a, r.b], c).d - toSegment([s.a, s.b], c).d)[0];
    const dirs = w >= 0 ? [planes[planeOf[w]].n] : from ? [turn(dirOf(from.a, from.b)), dirOf(from.a, from.b)] : [planes[0].n, planes[0].d];
    const all = dirs.map((d) => chord(c, d)).filter((s): s is Seg => s !== null && dist(...s) > 0.3).sort((s, t) => dist(...s) - dist(...t));
    const s = all[0];
    if (!s) return;
    const hit = ridges.flatMap((r) => {
      const [d, e] = [sub(s[1], s[0]), sub(r.b, r.a)];
      const den = cross(d, e);
      if (Math.abs(den) < 1e-6) return [];
      const t = cross(sub(r.a, s[0]), e) / den;
      const v = cross(sub(r.a, s[0]), d) / den;
      return t > 0.02 && t < 0.98 && v > -1e-6 && v < 1 + 1e-6 ? [{ p: go(s[0], d, t), r }] : [];
    })[0];
    const high = highWalls.some((h) => s.some((p) => toSegment([h.a, h.b], p).d < 0.02));
    if (w >= 0 && !hit && !high) return;
    if (w < 0 && onBeam(c)) return;
    const fresh = tie(s);
    if (!fresh) return;
    if (hit) post({ p: hit.p, z: hit.r.a.z, ridge: dirOf(hit.r.a, hit.r.b), planes: hit.r.planes });
    if (high) highWalls.forEach((h) => s.forEach((p) => toSegment([h.a, h.b], p).d < 0.02 && post({ p, z: heightOn(planes[h.k], p) })));
  });
  // Ridges with nothing under them for longer than a bay get a frame of their own
  ridges.forEach((r) => {
    const len = dist(r.a, r.b);
    const d = dirOf(r.a, r.b);
    const under = posts.filter((q) => toSegment([r.a, r.b], q.p).d < 0.02).map((q) => dot(sub(q.p, r.a), d));
    const stops = [...new Set([0, ...under, len])].sort((p, q) => p - q);
    for (let i = 1; i < stops.length; i++) {
      const m = parts(stops[i] - stops[i - 1], colSp * 1.25);
      for (let j = 1; j < m; j++) {
        const p = go(r.a, d, stops[i - 1] + ((stops[i] - stops[i - 1]) * j) / m);
        const s = inside(p) && chord(p, turn(d));
        if (!s) continue;
        if (!onBeam(p)) ties.push(s);
        post({ p, z: r.a.z, ridge: d, planes: r.planes });
      }
    }
  });

  /** Splits a member where it passes over a wall; the outer parts are cantilevers */
  const overWalls = (group: MemberLine['group'], a: P3, b: P3, rest: Partial<MemberLine>) => {
    const [p, q]: Seg = [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }];
    const d = sub(q, p);
    const cuts = walls.flatMap(([u, v]) => {
      const e = sub(v, u);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-9) return [];
      const s = cross(sub(u, p), e) / den;
      const t = cross(sub(u, p), d) / den;
      return s > 1e-4 && s < 1 - 1e-4 && t > -1e-4 && t < 1 + 1e-4 ? [s] : [];
    });
    const at = (s: number): P3 => [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2])];
    const stops = [0, ...cuts, 1].sort((x, y) => x - y);
    for (let i = 1; i < stops.length; i++) {
      const [s, t] = [stops[i - 1], stops[i]];
      if (t - s < 1e-4) continue;
      const out = cuts.length > 0 && !inside(go(p, d, (s + t) / 2));
      // A cantilever starts at the wall
      const [f, g] = out && i === 1 ? [at(t), at(s)] : [at(s), at(t)];
      const len = (t - s) * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      add(group, f, g, { ...rest, span: out ? (t - s) * Math.hypot(d.x, d.y) : rest.span ?? len, overhang: out });
    }
  };

  // ── Beams ──
  walls.forEach(([a, b], i) => {
    const k = planeOf[i];
    const pl = planes[k];
    const rest = { trib: pl.tan ? strip(k, 0) : 0, edge: pl.tan && inp.enablePurlin ? [normalOf(pl)] : undefined };
    add('eave', up(a, 0), up(b, 0), rest);
    if (!pl.tan || !o) return;
    // Past a gable the beam runs on to carry the verge
    ([[a, (i + n - 1) % n, -1], [b, (i + 1) % n, 1]] as Array<[Pt, number, number]>).forEach(([p, j, s]) => {
      const g = planes[planeOf[j]];
      if (g.tan) return;
      const len = Math.min(3 * o, g.oh / Math.max(0.2, Math.abs(dot(g.n, pl.d))));
      add('eave', up(p, 0), up(go(p, pl.d, s * len), 0), { ...rest, span: len, overhang: true });
    });
  });
  openings.forEach(([a, b]) => add('eave', up(a, 0), up(b, 0)));
  ties.forEach(([a, b]) => add('eave', up(a, 0), up(b, 0)));
  posts.forEach((q) => add('king', up(q.p, 0), up(q.p, q.z)));

  // ── Ridges, high walls, hips and valleys ──
  ridges.forEach((r) => {
    const used = r.planes.filter((k) => planes[k].tan);
    const trib = used.reduce((s, k) => s + strip(k, inward(planes[k], r.a), true), 0);
    overWalls('ridge', up(r.a, r.a.z), up(r.b, r.b.z), { trib, edge: trib ? used.map((k) => normalOf(planes[k])) : undefined });
  });
  highWalls.forEach((h) => {
    const trib = strip(h.k, h.s);
    const rest = { trib, edge: trib ? [normalOf(planes[h.k])] : undefined };
    const w = walls.find((s) => offLine(s, h.a) < 0.02 && offLine(s, h.b) < 0.02);
    const d = planes[h.k].d;
    const [s0, s1] = [dot(d, h.a), dot(d, h.b)];
    const ends = w ? w.map((p) => dot(d, p)).sort((p, q) => p - q) : [s0, s1];
    const [e0, e1] = [Math.max(s0, ends[0]), Math.min(s1, ends[1])];
    const at = (s: number): P3 => on(h.k, go(h.a, d, s - s0));
    add('ridge', at(e0), at(e1), rest);
    if (e0 - s0 > EPS) add('ridge', at(e0), at(s0), { ...rest, span: e0 - s0, overhang: true });
    if (s1 - e1 > EPS) add('ridge', at(e1), at(s1), { ...rest, span: s1 - e1, overhang: true });
  });
  arcs.filter((a) => a.kind === 'hip' || a.kind === 'valley').forEach((r) => {
    const corner = r.a.z < -1e-3 ? r.a : null;
    const group = r.kind as 'hip' | 'valley';
    const head = corner ? go(r.a, sub(r.b, r.a), -r.a.z / (r.b.z - r.a.z)) : r.a;
    if (corner) {
      const len = dist(head, corner);
      // Without purlins the hip tail carries the corner of the overhang that no rafter reaches
      add(group, up(head, 0), up(corner, corner.z), { trib: inp.enablePurlin || group === 'valley' ? 0 : len / 2, span: len, overhang: true, lb });
    }
    add(group, up(head, corner ? 0 : r.a.z), up(r.b, r.b.z), { lb });
  });

  // ── Rafters: planes that face the same or opposite ways share their stations, so rafters meet on the ridge ──
  const classes: Pt[] = [];
  const classOf = (d: Pt): Pt => {
    const hit = classes.find((c) => Math.abs(cross(c, d)) < 1e-4);
    if (!hit) classes.push(d);
    return hit ?? d;
  };
  const rafters: MemberLine[] = [];
  const first = lines.length;
  sloped.forEach((k) => {
    const pl = planes[k];
    const d = classOf(pl.d);
    const kin = sloped.filter((j) => Math.abs(cross(planes[j].d, d)) < 1e-4);
    const mine = faces[k].flat().map((p) => dot(d, p));
    const [lo, hi] = [Math.min(...mine), Math.max(...mine)];
    const near = (v: number) => v > lo - rafSp && v < hi + rafSp;
    // Only what stands beside this plane or a plane it shares a ridge with sets the breaks
    const friends = new Set([k, ...ridges.filter((r) => r.planes.includes(k)).flatMap((r) => r.planes)].filter((j) => kin.includes(j)));
    ridges.forEach((r) => r.planes.some((j) => friends.has(j)) && r.planes.forEach((j) => kin.includes(j) && friends.add(j)));
    const wallPts = [...friends].flatMap((j) => walls.filter((_, i) => planeOf[i] === j).flat());
    const tops = arcs.filter((a) => a.planes.some((j) => friends.has(j))).flatMap((a) => [a.a, a.b]).filter((q) => q.z > 0.05 && inside(q));
    const heads = posts.filter((q) => q.planes?.some((j) => friends.has(j))).map((q) => q.p);
    const sort = (list: Pt[]) => list.map((p) => dot(d, p)).filter(near).sort((p, q) => p - q);
    const breaks = keepApart([...sort(wallPts), ...sort(tops), ...sort(heads)], 0.3);
    if (!breaks.length) breaks.push((lo + hi) / 2);
    const inner = subdivide(breaks, rafSp);
    const more = (from: number, to: number) => {
      const m = parts(Math.abs(to - from), rafSp);
      return Array.from({ length: m }, (_, i) => from + ((to - from) * (i + 1)) / m);
    };
    // Gable ends beside this plane: a rafter at the edge of the verge
    const verge = arcs.filter((a) => a.kind === 'verge' && a.planes.includes(k)).flatMap((a) => (Math.abs(dot(d, a.a) - dot(d, a.b)) < 1e-3 ? [dot(d, a.a)] : []));
    const wide = [
      ...(lo < inner[0] - rafSp - EPS ? more(inner[0], lo).slice(0, -1) : []),
      ...inner,
      ...(hi > inner[inner.length - 1] + rafSp + EPS ? more(inner[inner.length - 1], hi).slice(0, -1) : []),
    ];
    const list = [...new Set([...verge, ...wide.filter((v) => verge.every((e) => Math.abs(e - v) > 0.04))])].sort((p, q) => p - q);
    list.forEach((v, i) => {
      const from = go({ x: 0, y: 0 }, pl.n, pl.c);
      const foot = go(from, pl.d, v * Math.sign(dot(d, pl.d)));
      const trib = inp.enablePurlin ? 0 : ((i ? v - list[i - 1] : 0) + (i < list.length - 1 ? list[i + 1] - v : 0)) / 2;
      clipLine(faces[k], foot, pl.n, false).forEach(([s0, s1]) => {
        if (s1 - s0 < 0.12) return;
        const at = (s: number) => on(k, go(foot, pl.n, s));
        const high = highWalls.find((h) => h.k === k && h.s > Math.max(0, s0) + 0.1 && h.s < s1 - EPS && toSegment([h.a, h.b], go(foot, pl.n, h.s)).d < 0.02);
        const top = high ? high.s : s1;
        if (s0 < -EPS) add('rafter', at(Math.min(0, s1)), at(s0), { trib, span: Math.min(0, s1) - s0, overhang: true, lb });
        const m0 = Math.max(0, s0);
        if (top - m0 > EPS) add('rafter', at(m0), at(top), { trib, span: (top - m0) / cosOf(k), lb });
        if (high && s1 > top + EPS) add('rafter', at(top), at(s1), { trib, span: s1 - top, overhang: true, lb });
      });
    });
  });
  // Along a gable wall that is not square to the eave
  walls.forEach(([a, b], i) => {
    if (planes[planeOf[i]].tan) return;
    const d = dirOf(a, b);
    sloped.forEach((k) => {
      if (Math.abs(dot(d, planes[k].d)) < 0.02 || Math.abs(dot(d, planes[k].d)) > 0.9998) return;
      clipLine(faces[k], a, d, false).forEach(([s, t]) => {
        const [p, q] = [go(a, d, Math.max(0, s)), go(a, d, Math.min(dist(a, b), t))];
        if (dist(p, q) > 0.12) add('rafter', on(k, p), on(k, q), { lb });
      });
    });
  });
  // and at the outer edge of that verge, where the purlins end
  arcs.filter((a) => a.kind === 'verge' && a.planes.some((j) => planes[j].tan)).forEach((a) => {
    const k = a.planes.find((j) => planes[j].tan)!;
    const c = Math.abs(dot(dirOf(a.a, a.b), planes[k].d));
    if (c > 0.02 && c < 0.9998 && o) add('rafter', on(k, a.a), on(k, a.b), { lb });
  });
  rafters.push(...lines.slice(first).filter((l) => l.group === 'rafter'));

  // ── Struts from the foot of a king post to the middle of the rafters on both sides ──
  if (inp.diagStrut) {
    posts.forEach((q) => {
      q.planes?.forEach((k) => {
        const s = inward(planes[k], q.p) / 2;
        const p = go(q.p, planes[k].n, -s);
        if (s < 0.3) return;
        const end = on(k, p);
        const held = rafters.some((r) => {
          const seg: Seg = [{ x: r.a[0], y: r.a[1] }, { x: r.b[0], y: r.b[1] }];
          return !r.overhang && toSegment(seg, p).d < 0.02 && Math.abs(heightOn(planes[k], p) - end[2]) < 0.02 && insideSegments(faces[k], go(p, planes[k].d, 1e-3));
        });
        if (held) add('strut', up(q.p, 0), end);
      });
    });
  }

  // ── Purlins ──
  sloped.forEach((k) => {
    const pl = planes[k];
    const normal = normalOf(pl);
    levels(k).filter((s) => s <= topOf[k] + EPS).forEach((s) => {
      const from = go({ x: 0, y: 0 }, pl.n, pl.c + s);
      // A ridge or the beam on a high wall takes the place of the purlin at that level
      const taken = [...highWalls.filter((h) => h.k === k), ...ridges.filter((r) => r.planes.includes(k))]
        .filter((h) => Math.abs(inward(pl, h.a) - s) < 0.01)
        .map((h) => [dot(sub(h.a, from), pl.d), dot(sub(h.b, from), pl.d)].sort((p, q) => p - q));
      const runs = taken.reduce<Array<[number, number]>>(
        (list, [u, v]) => list.flatMap(([a, b]): Array<[number, number]> => (v <= a || u >= b ? [[a, b]] : [[a, Math.max(a, u)], [Math.min(b, v), b]])),
        clipLine(faces[k], from, pl.d, s > 0 && s < topOf[k] - EPS)
      );
      runs.forEach(([a, b]) => {
        const [p, q] = [go(from, pl.d, a), go(from, pl.d, b)];
        if (b - a < 0.12) return;
        add('purlin', on(k, p), on(k, q), { trib: strip(k, s), lb: 0, normal });
      });
    });
  });

  // Strips cut off at a skew end leave out or double a sliver; the loaded area is made to match the roof exactly
  const carried = lines.reduce((s, l) => {
    const cos = l.normal?.[2] ?? (l.edge?.length ? l.edge.reduce((c, e) => c + e[2], 0) / l.edge.length : 1);
    return s + l.trib * cos * Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
  }, 0);
  const f = plan.area / Math.max(1e-6, carried);
  if (Math.abs(f - 1) < 0.08) lines.forEach((l) => (l.trib *= f));
  else {
    issues.push({
      level: 'error',
      th: `พื้นที่รับแรงในแบบจำลอง ${carried.toFixed(1)} ตร.ม. ไม่ตรงกับพื้นที่หลังคา ${plan.area.toFixed(1)} ตร.ม. กรุณาปรับขอบเขตหรือระยะจันทันและแป`,
      en: `The model carries ${carried.toFixed(1)} m² of the ${plan.area.toFixed(1)} m² roof. Adjust the outline or the rafter and purlin spacing.`,
    });
  }
  return { lines, supports, issues };
}
