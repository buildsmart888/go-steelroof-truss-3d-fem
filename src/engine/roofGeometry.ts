import type { ModelIssue, Node3D, RoofElement, RoofInputs, RoofMemberGroup, Support3D } from '../types/steel';
import { applyMemberOverrides, memberKey } from './memberKey';
import { addRafterBeams } from './roofBridge';
import { bareColumns, shapeFloor } from './roofFloor';
import { layoutFree } from './roofFree';
import { gridBeams, gridColumns } from './roofGrid';
import { COLUMN_SNAP, importedColumnIssues, placeImportedColumns, resolveSupportType, supportKey } from './roofSupports';

export interface RoofModel {
  inp: RoofInputs;
  nodes: Node3D[];
  elems: RoofElement[];
  supports: Support3D[];
  issues?: ModelIssue[];
  /** Columns that no beam reaches; they are on the plan but not in the frame */
  idle?: Array<{ x: number; y: number; label?: string }>;
}

export type P3 = [number, number, number];

/** A straight physical member before it is cut into finite elements at every joint. */
export interface MemberLine {
  group: RoofMemberGroup;
  a: P3;
  b: P3;
  trib: number;
  span?: number;
  overhang?: boolean;
  lb?: number;
  normal?: P3;
  /** Slopes whose edge strip an eave or ridge beam carries */
  edge?: P3[];
}

const EPS = 1e-6;
/** Joints closer than this become one node (m) */
export const MERGE = 0.045;

export interface RoofLayout {
  lines: MemberLine[];
  supports: Omit<Support3D, 'id' | 'nodeId' | 'z'>[];
  issues: ModelIssue[];
}

const CODE: Record<RoofMemberGroup, string> = {
  eave: 'AB', rafter: 'RF', king: 'KP', ridge: 'RG', bridge: 'RB', hip: 'HR', valley: 'VR', purlin: 'PR', strut: 'ST',
};

/** Equal parts of `len` no longer than `max` */
const parts = (len: number, max: number) => Math.max(1, Math.ceil(len / max - 0.02));

/** Keeps values in priority order, skipping any that is closer than `gap` to one already kept. */
function keepApart(byPriority: number[], gap: number): number[] {
  const kept: number[] = [];
  byPriority.forEach((v) => {
    if (kept.every((k) => Math.abs(k - v) >= gap)) kept.push(v);
  });
  return kept.sort((p, q) => p - q);
}

/** Fills the gaps between breakpoints so that no spacing exceeds `max`. */
function subdivide(breaks: number[], max: number): number[] {
  const out = [breaks[0]];
  for (let i = 1; i < breaks.length; i++) {
    const n = parts(breaks[i] - breaks[i - 1], max);
    for (let k = 1; k <= n; k++) out.push(breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / n);
  }
  return out;
}

/** Half the distance to each neighbour: strip carried by item i of a sorted list */
const strip = (vals: number[], i: number) =>
  ((i > 0 ? vals[i] - vals[i - 1] : 0) + (i < vals.length - 1 ? vals[i + 1] - vals[i] : 0)) / 2;

/**
 * Roof members as straight lines in global coordinates.
 *
 * Every slope is a plane that rises from an eave: `s` is the plan distance from that eave (negative on the overhang)
 * and the height is z = s·tan(slope). The main body is laid out in (u, v): u across the ridge, v along it.
 * A hip, manila, L or T roof runs its ridge along the longer side, so W may be larger or smaller than L.
 */
function layoutRoof(inp: RoofInputs): RoofLayout {
  const { W, L, roofType } = inp;
  const lines: MemberLine[] = [];
  const issues: ModelIssue[] = [];
  const supports: Omit<Support3D, 'id' | 'nodeId' | 'z'>[] = [];

  const slope = (inp.slopeDeg * Math.PI) / 180;
  const tan = Math.tan(slope);
  const cos = Math.cos(slope);
  const sin = Math.sin(slope);
  const o = (inp.oh || 0) > 0.05 ? inp.oh : 0;
  const rafSp = Math.max(0.6, inp.rafSp);
  const colSp = Math.max(2, inp.colSp);
  const purSp = Math.max(0.4, inp.purSp || 1);
  const lbRafter = inp.enablePurlin ? purSp : undefined;

  const isLeanTo = roofType === 'leanto';
  const isManila = roofType === 'manila';
  const hasWing = roofType === 'L' || roofType === 'T';
  const isHipped = roofType === 'hip' || isManila || hasWing;
  const rot = isHipped && W > L + EPS;
  const B = rot ? L : W; // across the ridge
  const D = rot ? W : L; // along the ridge
  const P = (u: number, v: number, z: number): P3 => (rot ? [v, u, z] : [u, v, z]);
  const N = (u: number, v: number): P3 => P(u * sin, v * sin, cos);
  const H = isLeanTo ? W : B / 2; // plan distance from eave to ridge
  const hip = !isHipped
    ? 0
    : isManila
    ? Math.min(H * Math.max(0.3, Math.min(0.8, (inp.manilaRatio ?? 55) / 100)), D * 0.35)
    : H;

  // Wing on the x = W side, ridge along X
  const wingW = Math.min(Math.max(2.5, inp.wingW ?? 4), W, L);
  const wingL = Math.max(3, inp.wingL ?? 5);
  const wH = wingW / 2;
  const yS = roofType === 'T' ? (L - wingW) / 2 : 0;
  const yE = yS + wingW;
  const yM = yS + wH;
  const xE = W + wingL;
  // Where a wing eave lines up with the end of the main body both slopes are one plane, with no valley between them
  const frontFlush = hasWing && yS < MERGE;
  const rearFlush = hasWing && L - yE < MERGE;
  if (hasWing && (inp.wingW ?? 4) > wingW + EPS) {
    issues.push({
      level: 'error',
      th: `ปีกกว้าง ${inp.wingW} ม. กว้างกว่าตัวบ้าน จึงคำนวณที่ ${wingW} ม. กรุณาแก้ขนาดปีกหรือ W, L`,
      en: `The wing is ${inp.wingW} m wide, wider than the main body, so ${wingW} m was used. Correct the wing or W, L.`,
    });
  }

  /** Outward normals of the slopes that meet at a level eave or ridge line */
  const edgeSlopes = (group: RoofMemberGroup, a: P3, b: P3): P3[] | undefined => {
    if ((group !== 'eave' && group !== 'ridge') || Math.abs(a[2] - b[2]) > EPS) return undefined;
    const alongX = Math.abs(b[1] - a[1]) < EPS;
    const low: P3 = alongX ? [0, -sin, cos] : [-sin, 0, cos];
    const high: P3 = alongX ? [0, sin, cos] : [sin, 0, cos];
    if (isLeanTo) return [low];
    if (group === 'ridge') return [low, high];
    const mid = alongX ? (a[1] + b[1]) / 2 : (a[0] + b[0]) / 2;
    const onWing = hasWing && Math.max(a[0], b[0]) > W + EPS;
    return [mid < (alongX ? (onWing ? yM : L / 2) : W / 2) ? low : high];
  };

  const add = (group: RoofMemberGroup, a: P3, b: P3, rest: Partial<MemberLine> = {}) => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > MERGE) {
      lines.push({ group, a, b, trib: 0, edge: rest.trib && !rest.normal ? edgeSlopes(group, a, b) : undefined, ...rest });
    }
  };

  // ── Purlin levels, measured as s from the eave ────────────────────────────────────────────────
  const levels: number[] = [];
  if (inp.enablePurlin) {
    if (o) {
      const n = parts(o / cos, purSp);
      for (let k = 0; k < n; k++) levels.push(-o + (o * k) / n);
    }
    const n = Math.max(2, parts(H / cos, purSp));
    for (let k = 1; k < n; k++) {
      const s = (H * k) / n;
      // A level next to a wing ridge or a manila apron is moved onto it, so they share joints
      const target = [hasWing ? wH : NaN, isManila ? hip : NaN].find((t) => Math.abs(t - s) < 0.15);
      levels.push(target ?? s);
    }
    if (isLeanTo && o) {
      const m = parts(o / cos, purSp);
      for (let k = 1; k <= m; k++) levels.push(W + (o * k) / m);
    }
  }
  const lowest = levels.filter((s) => s < -EPS);
  /** Load strip on the slope at level s of a face whose top edge is at `top` */
  const levelTrib = (s: number, top: number): number => {
    if (!inp.enablePurlin) return 0;
    const all = [...new Set([...lowest, 0, ...levels.filter((l) => l < top - EPS), top])].sort((p, q) => p - q);
    return strip(all, all.findIndex((l) => Math.abs(l - s) < EPS)) / cos;
  };
  const purlin = (a: P3, b: P3, s: number, top: number, normal: P3) =>
    add('purlin', a, b, { trib: levelTrib(s, top), lb: 0, normal });

  /** Rafter from s0 to s1; the part below the eave is a cantilever tail */
  const rafter = (at: (s: number) => P3, s0: number, s1: number, trib: number, top = Infinity) => {
    const main0 = Math.max(0, s0);
    const main1 = Math.min(s1, top);
    const t = inp.enablePurlin ? 0 : trib;
    if (s0 < -EPS) add('rafter', at(Math.min(0, s1)), at(s0), { trib: t, span: o, overhang: true, lb: lbRafter });
    if (main1 - main0 > EPS) add('rafter', at(main0), at(main1), { trib: t, span: (main1 - main0) / cos, lb: lbRafter });
    if (s1 > top + EPS) add('rafter', at(top), at(s1), { trib: t, span: o, overhang: true, lb: lbRafter });
  };

  // ── Columns ───────────────────────────────────────────────────────────────────────────────────
  const imported = inp.customSupports && inp.customSupports.length > 0 ? inp.customSupports : null;
  /** Positions along v (main body) and x (wing) that get a tie beam and king post */
  let rows: number[] = [];
  const wingRows: number[] = [];
  const push = (x: number, y: number, label: string, src?: { x: number; y: number }) => {
    // Roller option: the far side slides across the ridge. Hipped ends push along the ridge too, so there
    // only the first row holds that direction. What stays held is just enough to keep the roof in place.
    const [u, v] = rot ? [y, x] : [x, y];
    const across = u > COLUMN_SNAP;
    const along = isHipped && v > COLUMN_SNAP;
    const [relX, relY] = rot ? [along, across] : [across, along];
    supports.push({
      key: supportKey(src?.x ?? x, src?.y ?? y),
      x, y, label,
      srcX: src?.x, srcY: src?.y,
      farRelease: relX && relY ? 'rollerXY' : relX ? 'rollerX' : relY ? 'rollerY' : undefined,
    });
  };

  if (imported) {
    const inside = (x: number, y: number) =>
      (x >= -EPS && x <= W + EPS && y >= -EPS && y <= L + EPS) ||
      (hasWing && x >= W - EPS && x <= xE + EPS && y >= yS - EPS && y <= yE + EPS);
    const { placed, outside, duplicated } = placeImportedColumns(
      imported,
      hasWing ? [0, W, xE] : [0, W],
      hasWing ? [0, L, yS, yE] : [0, L],
      inside
    );
    // Columns in nearly the same row share one tie beam
    const rowOf = (list: number[], v: number) => {
      const hit = list.find((r) => Math.abs(r - v) <= COLUMN_SNAP);
      if (hit === undefined) list.push(v);
      return hit ?? v;
    };
    placed.forEach((c) => {
      if (hasWing && c.x > W + EPS) {
        const onSide = Math.abs(c.y - yS) < EPS || Math.abs(c.y - yE) < EPS;
        const row = c.x > xE - EPS ? xE : rowOf(wingRows, c.x);
        if (!onSide) c.x = row;
      } else {
        const [u, v] = rot ? [c.y, c.x] : [c.x, c.y];
        const onSide = u < EPS || u > B - EPS;
        if (v > EPS && v < D - EPS) {
          const row = rowOf(rows, v);
          if (!onSide) {
            if (rot) c.x = row;
            else c.y = row;
          }
        }
      }
      push(c.x, c.y, c.label, { x: c.srcX, y: c.srcY });
    });
    issues.push(...importedColumnIssues(imported.length, placed, outside, duplicated));
  } else {
    const n = parts(D, colSp);
    const grid = Array.from({ length: n + 1 }, (_, i) => (D * i) / n);
    rows = grid.slice(1, -1);
    let id = 0;
    const next = () => `C${++id}`;
    const throat = hasWing && !rot ? [yS, yE].filter((y) => y > MERGE && y < L - MERGE) : [];
    grid.forEach((v) => {
      const [x0, y0] = P(0, v, 0);
      const [x1, y1] = P(B, v, 0);
      push(x0, y0, next());
      // On the wing side a column at the inner corner replaces the grid column next to it
      const isEnd = v < EPS || v > D - EPS;
      if (isEnd || throat.every((t) => Math.abs(t - v) > (0.35 * D) / n)) push(x1, y1, next());
    });
    if (hasWing) {
      [yS, yE].filter((y) => y > MERGE && y < L - MERGE).forEach((y) => push(W, y, next()));
      const m = parts(wingL, colSp);
      for (let k = 1; k <= m; k++) {
        const x = W + (wingL * k) / m;
        push(x, yS, next());
        push(x, yE, next());
        if (k < m) wingRows.push(x);
      }
    }
  }

  // ── Frames across the main body: tie beam, king post, struts ──────────────────────────────────
  const apexRow = !hasWing ? [] : rot ? [W - wH] : [yM];
  const frameRows = isLeanTo
    ? rows
    : keepApart([...rows, ...(isHipped ? [hip, D - hip] : []), ...apexRow].filter((v) => v > MERGE && v < D - MERGE), MERGE);
  const beam = (a: P3, b: P3, trib = 0) => add('eave', a, b, { trib });
  frameRows.forEach((v) => beam(P(0, v, 0), P(B, v, 0)));

  let strutRows: number[] = [];
  if (isLeanTo) {
    [0, ...rows, D].forEach((v) => add('king', P(W, v, 0), P(W, v, W * tan)));
  } else {
    [...(isHipped ? [] : [0, D]), ...frameRows]
      .filter((v) => v >= hip - EPS && v <= D - hip + EPS)
      .forEach((v) => {
        add('king', P(H, v, 0), P(H, v, H * tan));
        if (inp.diagStrut) strutRows.push(v);
      });
    // Struts need a rafter in the same frame, so frames that almost coincide share one pair of struts
    const ends = [0, D, ...(isHipped ? [hip, D - hip] : [])];
    strutRows = keepApart([...ends, ...strutRows], 0.3).filter((v) => strutRows.some((r) => Math.abs(r - v) < EPS));
  }
  /** Height of the wing slopes at y, as s; the main roof exists only where it is higher */
  const wingS = (y: number) => (hasWing ? Math.min(y - yS, yE - y) : -Infinity);
  strutRows.forEach((v) => {
    const z = (H / 2) * tan;
    add('strut', P(H, v, 0), P(H / 2, v, z));
    if (rot || wingS(v) < H / 2 - EPS) add('strut', P(H, v, 0), P(B - H / 2, v, z));
  });

  // ── Eave beams ────────────────────────────────────────────────────────────────────────────────
  const eaveTrib = levelTrib(0, H);
  const wingEaveTrib = levelTrib(0, wH);
  const outrigger = (a: P3, b: P3, trib: number) => add('eave', a, b, { trib, span: o, overhang: true });
  if (isLeanTo) {
    beam([0, 0, 0], [0, L, 0], eaveTrib);
    beam([W, 0, 0], [W, L, 0]);
    beam([0, 0, 0], [W, 0, 0]);
    beam([0, L, 0], [W, L, 0]);
    if (o) {
      outrigger([0, 0, 0], [0, -o, 0], eaveTrib);
      outrigger([0, L, 0], [0, L + o, 0], eaveTrib);
    }
  } else {
    const endTrib = isHipped ? levelTrib(0, hip) : 0;
    if (hasWing) {
      beam([0, 0, 0], [0, L, 0], rot ? endTrib : eaveTrib);
      beam([0, 0, 0], [W, 0, 0], rot ? eaveTrib : endTrib);
      beam([0, L, 0], [W, L, 0], rot ? eaveTrib : endTrib);
      // Across the wing opening the beam carries no roof edge
      const t = rot ? endTrib : eaveTrib;
      beam([W, 0, 0], [W, yS, 0], t);
      beam([W, yS, 0], [W, yE, 0]);
      beam([W, yE, 0], [W, L, 0], t);
      [yS, yE].forEach((y) => {
        beam([W, y, 0], [xE, y, 0], wingEaveTrib);
        if (o) outrigger([xE, y, 0], [xE + o, y, 0], wingEaveTrib);
      });
      [...wingRows, xE].forEach((x) => beam([x, yS, 0], [x, yE, 0]));
      [W, ...wingRows, xE].forEach((x) => add('king', [x, yM, 0], [x, yM, wH * tan]));
      if (W - wH > (rot ? 0 : H) + MERGE) add('king', [W - wH, yM, 0], [W - wH, yM, wH * tan]);
    } else {
      beam(P(0, 0, 0), P(0, D, 0), eaveTrib);
      beam(P(B, 0, 0), P(B, D, 0), eaveTrib);
      beam(P(0, 0, 0), P(B, 0, 0), endTrib);
      beam(P(0, D, 0), P(B, D, 0), endTrib);
      if (o && !isHipped) {
        [0, B].forEach((u) => {
          outrigger(P(u, 0, 0), P(u, -o, 0), eaveTrib);
          outrigger(P(u, D, 0), P(u, D + o, 0), eaveTrib);
        });
      }
    }
  }

  // ── Ridges ────────────────────────────────────────────────────────────────────────────────────
  const zR = H * tan;
  const ridgeTrib = isLeanTo
    ? (() => {
        const all = [...levels, 0, W].sort((p, q) => p - q);
        return inp.enablePurlin ? strip(all, all.findIndex((l) => Math.abs(l - W) < EPS)) / cos : 0;
      })()
    : 2 * levelTrib(H, H);
  const uR = isLeanTo ? W : H;
  add('ridge', P(uR, hip, zR), P(uR, D - hip, zR), { trib: ridgeTrib });
  if (o && !isHipped) {
    add('ridge', P(uR, 0, zR), P(uR, -o, zR), { trib: ridgeTrib, span: o, overhang: true });
    add('ridge', P(uR, D, zR), P(uR, D + o, zR), { trib: ridgeTrib, span: o, overhang: true });
  }
  if (hasWing) {
    const t = 2 * levelTrib(wH, wH);
    add('ridge', [W - wH, yM, wH * tan], [xE, yM, wH * tan], { trib: t });
    if (o) add('ridge', [xE, yM, wH * tan], [xE + o, yM, wH * tan], { trib: t, span: o, overhang: true });
  }
  if (isManila) {
    const t = levelTrib(hip, hip);
    add('eave', P(hip, hip, hip * tan), P(B - hip, hip, hip * tan), { trib: t });
    add('eave', P(hip, D - hip, hip * tan), P(B - hip, D - hip, hip * tan), { trib: t });
  }

  // ── Hip and valley rafters ────────────────────────────────────────────────────────────────────
  const diagonal = (group: 'hip' | 'valley', at: (s: number) => P3, from: number, to: number) => {
    const len = (s: number) => Math.abs(s) * Math.hypot(Math.SQRT2, tan);
    if (from < -EPS) add(group, at(0), at(from), {
      // Without purlins the hip tail carries the corner of the overhang that no rafter reaches
      trib: inp.enablePurlin || group === 'valley' ? 0 : o / Math.SQRT2,
      span: o * Math.SQRT2, overhang: true, lb: lbRafter,
    });
    add(group, at(Math.max(0, from)), at(to), { span: len(to - Math.max(0, from)), lb: lbRafter });
  };
  if (isHipped) {
    diagonal('hip', (s) => [s, s, s * tan], -o, hip);
    diagonal('hip', (s) => [s, L - s, s * tan], -o, hip);
    diagonal('hip', (s) => [W - s, s, s * tan], frontFlush ? wH : -o, hip);
    diagonal('hip', (s) => [W - s, L - s, s * tan], rearFlush ? wH : -o, hip);
  }
  if (hasWing) {
    if (!frontFlush) diagonal('valley', (s) => [W - s, yS + s, s * tan], -o, wH);
    if (!rearFlush) diagonal('valley', (s) => [W - s, yE - s, s * tan], -o, wH);
  }

  // ── Rafter stations ───────────────────────────────────────────────────────────────────────────
  /** Jack rafters land on the hip next to a purlin level; share that joint when they are close */
  const onLevel = (list: number[], fixed: number[], size: number) =>
    list.map((t) => {
      const d = Math.min(t, size - t);
      if (d >= hip - EPS || d < EPS || fixed.some((f) => Math.abs(f - t) < EPS)) return t;
      const near = levels.find((s) => s > 0 && s < hip && Math.abs(s - d) < 0.08);
      return near === undefined ? t : t < size / 2 ? near : size - near;
    });
  const stations = (required: number[], optional: number[], size: number) => {
    const breaks = keepApart([...required, ...optional], 0.3);
    return onLevel(subdivide(breaks, rafSp), breaks, size);
  };
  const verge = (list: number[]) => (o ? [-o, ...list, list[list.length - 1] + o] : list);
  const sTan = (s: number) => s * tan;

  if (isLeanTo) {
    const ys = verge(stations([0, L], [], L));
    ys.forEach((y, i) => rafter((s) => [s, y, sTan(s)], -o, W + o, strip(ys, i), W));
    if (inp.enablePurlin) {
      const all = [...levels, 0, W].sort((p, q) => p - q);
      levels.forEach((s) =>
        add('purlin', [s, -o, sTan(s)], [s, L + o, sTan(s)], {
          trib: strip(all, all.indexOf(s)) / cos, lb: 0, normal: [-sin, 0, cos],
        })
      );
    }
    return { lines, supports, issues };
  }

  const strutBreaks = inp.diagStrut ? strutRows : [];
  const hipBreaks = isHipped ? [hip, D - hip] : [];
  const across = isHipped ? [hip, B - hip] : [];
  const mainV = [0, D, ...hipBreaks, ...strutBreaks, ...(rot || !hasWing ? [] : [yM]), ...(rot || !hasWing ? [] : [yS, yE])];
  const mainU = [0, B, ...(rot && hasWing ? [yM] : []), ...across, ...(rot && hasWing ? [yS, yE] : [])];
  const vs = stations(mainV, [], D);
  const us = isHipped ? stations(mainU, [], B) : [];
  const xs = rot ? vs : us;
  const ys = rot ? us : vs;
  /** Top of a slope above a point at distance d from the end of its eave */
  const top = (along: 'side' | 'end', t: number) => {
    const d = along === 'side' ? Math.min(t, D - t) : Math.min(t, B - t);
    if (along === 'end') return Math.min(d, hip);
    return isHipped && d < hip - EPS ? d : H;
  };
  const xAlong = rot ? 'side' : 'end';
  const yAlong = rot ? 'end' : 'side';

  if (!isHipped) {
    const list = verge(vs);
    list.forEach((v, i) => {
      rafter((s) => P(s, v, sTan(s)), -o, H, strip(list, i));
      rafter((s) => P(B - s, v, sTan(s)), -o, H, strip(list, i));
    });
    levels.forEach((s) => {
      purlin(P(s, -o, sTan(s)), P(s, D + o, sTan(s)), s, H, N(-1, 0));
      purlin(P(B - s, -o, sTan(s)), P(B - s, D + o, sTan(s)), s, H, N(1, 0));
    });
    return { lines, supports, issues };
  }

  const left: P3 = [-sin, 0, cos];
  const right: P3 = [sin, 0, cos];
  const front: P3 = [0, -sin, cos];
  const rear: P3 = [0, sin, cos];

  // Left and right slopes (rafters run in X). Under the wing the main rafters stop on the valley.
  ys.forEach((y, i) => {
    const sTop = top(yAlong, y);
    rafter((s) => [s, y, sTan(s)], -o, sTop, strip(ys, i));
    rafter((s) => [W - s, y, sTan(s)], Math.max(-o, wingS(y)), sTop, strip(ys, i));
  });
  // Front and rear slopes of the main body (rafters run in Y)
  const xsFront = frontFlush ? xs.filter((x) => x < W - wH - EPS) : xs;
  const xsRear = rearFlush ? xs.filter((x) => x < W - wH - EPS) : xs;
  // Wing slopes; a flush wing continues the main slope, so its stations join the same list
  const wingXs = hasWing
    ? (() => {
        const list = subdivide(keepApart([W, xE, W - wH], 0.3), rafSp);
        return o ? [...list, xE + o] : list;
      })()
    : [];
  const slopeY = (list: number[], flush: boolean, at: (x: number, s: number) => P3) => {
    const own = wingXs.filter((x) => list.every((l) => x - l > 0.3));
    const all = flush ? [...list, ...own].sort((p, q) => p - q) : list;
    all.forEach((x, i) =>
      rafter((s) => at(x, s), -o, flush && x >= W - wH - EPS ? wH : top(xAlong, x), strip(all, i))
    );
  };
  slopeY(xsFront, frontFlush, (x, s) => [x, s, sTan(s)]);
  slopeY(xsRear, rearFlush, (x, s) => [x, L - s, sTan(s)]);
  if (hasWing) {
    wingXs.forEach((x, i) => {
      const s0 = Math.max(-o, W - x);
      if (!frontFlush) rafter((s) => [x, yS + s, sTan(s)], s0, wH, strip(wingXs, i));
      if (!rearFlush) rafter((s) => [x, yE - s, sTan(s)], s0, wH, strip(wingXs, i));
    });
  }

  levels.forEach((s) => {
    const z = sTan(s);
    const e = s < hip - EPS ? s : hip; // distance from the end of the body where this level starts
    const sides = s < hip - EPS || !isManila;
    const topX = rot ? hip : H; // top of the slopes that rise in X
    const topY = rot ? H : hip;
    // Slopes rising in X
    if (!rot || sides) {
      purlin([s, rot ? s : e, z], [s, L - (rot ? s : e), z], s, topX, left);
      const y0 = rot ? s : e;
      if (hasWing && s < wH - EPS) {
        purlin([W - s, y0, z], [W - s, yS + s, z], s, topX, right);
        purlin([W - s, yE - s, z], [W - s, L - y0, z], s, topX, right);
      } else {
        purlin([W - s, y0, z], [W - s, L - y0, z], s, topX, right);
      }
    }
    // Slopes rising in Y
    if (rot || sides) {
      const x0 = rot ? e : s;
      // On a slope that continues over the wing the main purlins run on to the rafter at x = W
      const onWing = s < wH - EPS;
      purlin([x0, s, z], [frontFlush && onWing ? W : W - x0, s, z], s, topY, front);
      purlin([x0, L - s, z], [rearFlush && onWing ? W : W - x0, L - s, z], s, topY, rear);
    }
    if (hasWing && s < wH - EPS) {
      purlin([frontFlush ? W : W - s, yS + s, z], [xE + o, yS + s, z], s, wH, front);
      purlin([rearFlush ? W : W - s, yE - s, z], [xE + o, yE - s, z], s, wH, rear);
    }
  });
  return { lines, supports, issues };
}

/** Nearest points of two segments, as parameters along each; null when parallel or further apart than `tol` */
function crossing(p: MemberLine, q: MemberLine, tol: number): [number, number] | null {
  const d1 = [p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]];
  const d2 = [q.b[0] - q.a[0], q.b[1] - q.a[1], q.b[2] - q.a[2]];
  const r = [p.a[0] - q.a[0], p.a[1] - q.a[1], p.a[2] - q.a[2]];
  const a = d1[0] * d1[0] + d1[1] * d1[1] + d1[2] * d1[2];
  const e = d2[0] * d2[0] + d2[1] * d2[1] + d2[2] * d2[2];
  const b = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
  const c = d1[0] * r[0] + d1[1] * r[1] + d1[2] * r[2];
  const f = d2[0] * r[0] + d2[1] * r[1] + d2[2] * r[2];
  const den = a * e - b * b;
  if (den < 1e-9 * a * e) return null;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  let s = clamp((b * f - c * e) / den);
  const t = clamp((b * s + f) / e);
  s = clamp((b * t - c) / a);
  const gap = Math.hypot(
    p.a[0] + s * d1[0] - q.a[0] - t * d2[0],
    p.a[1] + s * d1[1] - q.a[1] - t * d2[1],
    p.a[2] + s * d1[2] - q.a[2] - t * d2[2]
  );
  return gap < tol ? [s, t] : null;
}

/**
 * Build the parametric 3D steel roof model (lean-to, gable, hip, manila, L, T, or a free outline).
 * Members are laid out as straight lines first and then cut at every point where two of them meet,
 * so no rafter, valley, strut or king post can cross another member without a shared joint.
 */
export function buildRoofModel(inp: RoofInputs): RoofModel {
  const own = inp.gridBeams && !inp.customSupports?.length ? { ...inp, customSupports: gridColumns(inp) } : inp;
  const laid = own.roofType === 'free' ? layoutFree(own) : layoutRoof(own);
  const { supports: placed, issues } = laid;
  // Ready-made shapes keep the frame they always had until a grid or an edit asks for more
  const merge = Boolean(inp.gridBeams) || own.roofType === 'free';
  const frame = shapeFloor(inp, inp.gridBeams ? [...laid.lines, ...gridBeams(inp, laid)] : laid.lines, placed, { merge, last: false }, issues);
  const lines = shapeFloor(inp, addRafterBeams(inp, frame), placed, { merge: false, last: true }, issues);
  const idle = inp.floorEdits ? bareColumns(lines, placed) : [];
  const columns = placed.filter((c) => !idle.includes(c));
  const nodes: Node3D[] = [];
  const cells = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / 0.1);
  const nodeAt = ([x, y, z]: P3): number => {
    for (let i = cell(x) - 1; i <= cell(x) + 1; i++)
      for (let j = cell(y) - 1; j <= cell(y) + 1; j++)
        for (let k = cell(z) - 1; k <= cell(z) + 1; k++)
          for (const id of cells.get(`${i},${j},${k}`) ?? []) {
            const n = nodes[id];
            if (Math.hypot(n.x - x, n.y - y, n.z - z) < MERGE) return id;
          }
    const id = nodes.length;
    nodes.push({ id, x, y, z, label: `N${id + 1}` });
    const key = `${cell(x)},${cell(y)},${cell(z)}`;
    cells.set(key, [...(cells.get(key) ?? []), id]);
    return id;
  };

  // Column heads first, so that nearby joints move onto the column and not the other way round
  const supports: Support3D[] = columns.map((c, i) => ({ ...c, id: `S${i + 1}`, z: 0, nodeId: nodeAt([c.x, c.y, 0]) }));

  const cuts: number[][] = lines.map(() => [0, 1]);
  const box = lines.map((l) => [0, 1, 2].map((k) => [Math.min(l.a[k], l.b[k]) - 0.02, Math.max(l.a[k], l.b[k]) + 0.02]));
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if ([0, 1, 2].some((k) => box[i][k][0] > box[j][k][1] || box[j][k][0] > box[i][k][1])) continue;
      const hit = crossing(lines[i], lines[j], 0.02);
      if (hit) {
        cuts[i].push(hit[0]);
        cuts[j].push(hit[1]);
      }
    }
  }
  const at = (l: MemberLine, t: number): P3 => [
    l.a[0] + t * (l.b[0] - l.a[0]), l.a[1] + t * (l.b[1] - l.a[1]), l.a[2] + t * (l.b[2] - l.a[2]),
  ];
  // Column heads that stand on a beam between other joints
  lines.forEach((l, i) => {
    if (Math.abs(l.a[2]) > EPS || Math.abs(l.b[2]) > EPS) return;
    const dx = l.b[0] - l.a[0];
    const dy = l.b[1] - l.a[1];
    const len2 = dx * dx + dy * dy;
    columns.forEach((c) => {
      const t = ((c.x - l.a[0]) * dx + (c.y - l.a[1]) * dy) / len2;
      if (t > 0 && t < 1 && Math.hypot(l.a[0] + t * dx - c.x, l.a[1] + t * dy - c.y) < 0.02) cuts[i].push(t);
    });
  });

  const elems: RoofElement[] = [];
  const seen = new Set<string>();
  const count: Partial<Record<RoofMemberGroup, number>> = {};
  lines.forEach((l, i) => {
    const ids = [...new Set(cuts[i])].sort((p, q) => p - q).map((t) => nodeAt(at(l, t)));
    for (let k = 1; k < ids.length; k++) {
      const [n1, n2] = [ids[k - 1], ids[k]];
      const pair = n1 < n2 ? `${n1}_${n2}` : `${n2}_${n1}`;
      if (n1 === n2 || seen.has(pair)) continue;
      seen.add(pair);
      const p = nodes[n1];
      const q = nodes[n2];
      const L = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      const num = (count[l.group] = (count[l.group] ?? 0) + 1);
      elems.push({
        id: `${CODE[l.group]}${num}`,
        group: l.group,
        n1,
        n2,
        L,
        secId: inp.sections[l.group === 'strut' ? 'king' : l.group],
        tribW: l.trib,
        designSpan: l.span ?? L,
        isOverhang: Boolean(l.overhang),
        unbracedLbM: l.lb,
        // Wind uplift compresses the bottom flange, which only sag rods or the ends of the member hold
        lbBottomM: l.group === 'purlin' ? L / ((inp.sagRods ?? 0) + 1) : l.span,
        roofNormal: l.normal,
        windNormals: l.edge,
      });
    }
  });

  setBeamSpans(nodes, elems, supports);
  const lost = applyMemberOverrides(elems, nodes, inp.memberOverrides);
  if (lost.length) {
    issues.push({
      level: 'info',
      th: `หน้าตัดที่ตั้งรายชิ้น ${lost.length} รายการไม่พบชิ้นส่วนที่ตำแหน่งเดิมแล้ว จึงไม่ได้ใช้`,
      en: `${lost.length} member overrides no longer match a member at their position and are not used`,
    });
  }
  supports.forEach((s) => {
    s.type = resolveSupportType(s, inp);
    s.k = inp.supportK;
  });
  elems.forEach((e) => {
    e.key = memberKey(e, nodes);
  });
  return { inp, nodes, elems, supports, issues, ...(idle.length && { idle: idle.map((c) => ({ x: c.srcX ?? c.x, y: c.srcY ?? c.y, label: c.label })) }) };
}

/**
 * Buckling length of beams and ridges: distance between column heads or king posts along the straight member.
 * A king post is rigidly joined to the ridge, which the rafters hold in place, so its foot braces the tie beam.
 */
function setBeamSpans(nodes: Node3D[], elems: RoofElement[], supports: Support3D[]) {
  const held = new Set(supports.map((s) => s.nodeId));
  const kings = new Set(elems.filter((e) => e.group === 'king').flatMap((e) => [e.n1, e.n2]));
  const beams = elems.filter((e) => (e.group === 'eave' || e.group === 'ridge' || e.group === 'bridge') && !e.isOverhang);
  const byNode = new Map<number, RoofElement[]>();
  beams.forEach((e) => [e.n1, e.n2].forEach((n) => byNode.set(n, [...(byNode.get(n) ?? []), e])));
  const done = new Set<RoofElement>();
  beams.forEach((start) => {
    if (done.has(start)) return;
    done.add(start);
    const chain = [start];
    ([[start.n1, start.n2], [start.n2, start.n1]] as const).forEach(([from, to]) => {
      const a = nodes[from];
      let end = to;
      const dir = [nodes[to].x - a.x, nodes[to].y - a.y].map((v) => v / start.L);
      while (!held.has(end) && !kings.has(end)) {
        const next = (byNode.get(end) ?? []).find((e) => {
          const far = e.n1 === end ? e.n2 : e.n1;
          const c = ((nodes[far].x - nodes[end].x) * dir[0] + (nodes[far].y - nodes[end].y) * dir[1]) / e.L;
          return !done.has(e) && e.group === start.group && c > 0.99;
        });
        if (!next) break;
        done.add(next);
        chain.push(next);
        end = next.n1 === end ? next.n2 : next.n1;
      }
    });
    const span = chain.reduce((s, e) => s + e.L, 0);
    chain.forEach((e) => {
      e.designSpan = span;
    });
  });
}
