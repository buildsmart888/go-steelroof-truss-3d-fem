import type {
  Node3D,
  RoofAnalysisResult,
  RoofElement,
  RoofElementResult,
  RoofInputs,
  RoofMemberGroup,
  StabilityReport,
  Support3D,
} from '../types/steel';
import type { ForceAction3D, RoofReactionsV1, SupportReactionExport } from '../types/roofReactions';
import { checkAISC360 } from './aisc360';
import { getDisplayCases, getLoadCombinations } from './loadCombinations';
import { SEC_MAP, STEEL_GRADES } from './sections';
import { APP_VERSION } from '../version';

export interface RoofModel {
  inp: RoofInputs;
  nodes: Node3D[];
  elems: RoofElement[];
  supports: Support3D[];
}

export interface LocalFrame {
  L: number;
  ex: [number, number, number];
  ey: [number, number, number];
  ez: [number, number, number];
  R: [[number, number, number], [number, number, number], [number, number, number]];
}

/**
 * Local member axes: ex along the member, ez = section depth axis (strong-axis bending), ey = width axis.
 * By default ez points as close to global up as possible. Pass `up` (e.g. the roof surface normal of a purlin)
 * when the section is rolled so its web stands perpendicular to the roof plane.
 */
export function localFrameMatrix(p1: Node3D, p2: Node3D, up?: [number, number, number]): LocalFrame {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dz = p2.z - p1.z;
  const L = Math.hypot(dx, dy, dz);
  const ex: [number, number, number] = [dx / L, dy / L, dz / L];
  const ref: [number, number, number] = up ?? (Math.abs(ex[2]) > 0.92 ? [1, 0, 0] : [0, 0, 1]);
  let ey: [number, number, number] = [
    ref[1] * ex[2] - ref[2] * ex[1],
    ref[2] * ex[0] - ref[0] * ex[2],
    ref[0] * ex[1] - ref[1] * ex[0],
  ];
  const eyl = Math.hypot(ey[0], ey[1], ey[2]);
  ey = [ey[0] / eyl, ey[1] / eyl, ey[2] / eyl];
  const ez: [number, number, number] = [
    ex[1] * ey[2] - ex[2] * ey[1],
    ex[2] * ey[0] - ex[0] * ey[2],
    ex[0] * ey[1] - ex[1] * ey[0],
  ];
  return { L, ex, ey, ez, R: [ex, ey, ez] };
}

export function localStiffness3D(
  E: number,
  G: number,
  A: number,
  Iy: number,
  Iz: number,
  J: number,
  L: number
): Float64Array[] {
  const k = Array.from({ length: 12 }, () => new Float64Array(12));
  const L2 = L * L;
  const L3 = L2 * L;
  const EAL = (E * A) / L;
  const GJL = (G * J) / L;
  const cIz1 = (12 * E * Iz) / L3;
  const cIz2 = (6 * E * Iz) / L2;
  const cIz3 = (4 * E * Iz) / L;
  const cIz4 = (2 * E * Iz) / L;
  const cIy1 = (12 * E * Iy) / L3;
  const cIy2 = (6 * E * Iy) / L2;
  const cIy3 = (4 * E * Iy) / L;
  const cIy4 = (2 * E * Iy) / L;

  k[0][0] = EAL; k[0][6] = -EAL; k[6][0] = -EAL; k[6][6] = EAL;
  k[3][3] = GJL; k[3][9] = -GJL; k[9][3] = -GJL; k[9][9] = GJL;

  // Local y bending (about z axis: v1, rz1, v2, rz2 -> indices 1, 5, 7, 11)
  k[1][1] = cIz1; k[1][5] = cIz2; k[1][7] = -cIz1; k[1][11] = cIz2;
  k[5][1] = cIz2; k[5][5] = cIz3; k[5][7] = -cIz2; k[5][11] = cIz4;
  k[7][1] = -cIz1; k[7][5] = -cIz2; k[7][7] = cIz1; k[7][11] = -cIz2;
  k[11][1] = cIz2; k[11][5] = cIz4; k[11][7] = -cIz2; k[11][11] = cIz3;

  // Local z bending (about y axis: w1, ry1, w2, ry2 -> indices 2, 4, 8, 10)
  k[2][2] = cIy1; k[2][4] = -cIy2; k[2][8] = -cIy1; k[2][10] = -cIy2;
  k[4][2] = -cIy2; k[4][4] = cIy3; k[4][8] = cIy2; k[4][10] = cIy4;
  k[8][2] = -cIy1; k[8][4] = cIy2; k[8][8] = cIy1; k[8][10] = cIy2;
  k[10][2] = -cIy2; k[10][4] = cIy4; k[10][8] = cIy2; k[10][10] = cIy3;
  return k;
}

export function transformKToGlobal(
  kLoc: Float64Array[],
  R: LocalFrame['R']
): { kG: Float64Array[]; T: Float64Array[] } {
  const T = Array.from({ length: 12 }, () => new Float64Array(12));
  for (let b = 0; b < 4; b++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        T[b * 3 + r][b * 3 + c] = R[r][c];
      }
    }
  }
  const tmp = Array.from({ length: 12 }, () => new Float64Array(12));
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let k = 0; k < 12; k++) if (kLoc[i][k] !== 0) s += kLoc[i][k] * T[k][j];
      tmp[i][j] = s;
    }
  }
  const kG = Array.from({ length: 12 }, () => new Float64Array(12));
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let k = 0; k < 12; k++) if (T[k][i] !== 0) s += T[k][i] * tmp[k][j];
      kG[i][j] = s;
    }
  }
  return { kG, T };
}

interface FactorizationResult {
  D: Float64Array;
  singularDofCount: number;
  minPivotRatio: number;
}

function choleskyLDLT(
  n: number,
  colHt: Int32Array,
  skyDiag: Int32Array,
  sky: Float64Array,
  isFixed: Uint8Array
): FactorizationResult {
  const D = new Float64Array(n);
  let maxDiag = 1.0;
  for (let i = 0; i < n; i++) {
    if (!isFixed[i] && sky[skyDiag[i]] > maxDiag) maxDiag = sky[skyDiag[i]];
  }
  const minPiv = maxDiag * 1e-10;
  let singularDofCount = 0;
  let minPivotRatio = 1.0;

  for (let j = 0; j < n; j++) {
    const dJ = skyDiag[j];
    const j0 = j - colHt[j];
    for (let i = j0; i < j; i++) {
      const i0 = i - colHt[i];
      const k0 = Math.max(j0, i0);
      let sum = sky[dJ - (j - i)];
      for (let k = k0; k < i; k++) {
        sum -= sky[skyDiag[i] - (i - k)] * sky[dJ - (j - k)] * D[k];
      }
      sky[dJ - (j - i)] = Math.abs(D[i]) > 1e-12 ? sum / D[i] : 0;
    }
    let diag = sky[dJ];
    for (let k = j0; k < j; k++) {
      const ljk = sky[dJ - (j - k)];
      diag -= ljk * ljk * D[k];
    }
    if (!isFixed[j]) {
      const ratio = diag / maxDiag;
      if (ratio < minPivotRatio) minPivotRatio = ratio;
      if (!Number.isFinite(diag) || diag < minPiv) {
        singularDofCount++;
        diag = minPiv;
      }
    }
    D[j] = diag;
  }
  return { D, singularDofCount, minPivotRatio };
}

function solveLDLT(
  n: number,
  colHt: Int32Array,
  skyDiag: Int32Array,
  sky: Float64Array,
  D: Float64Array,
  b: Float64Array
): Float64Array {
  const x = new Float64Array(b);
  for (let j = 0; j < n; j++) {
    const j0 = j - colHt[j];
    const dJ = skyDiag[j];
    let s = x[j];
    for (let k = j0; k < j; k++) s -= sky[dJ - (j - k)] * x[k];
    x[j] = Number.isFinite(s) ? s : 0;
  }
  for (let j = 0; j < n; j++) {
    x[j] = Math.abs(D[j]) > 1e-12 ? x[j] / D[j] : 0;
    if (!Number.isFinite(x[j])) x[j] = 0;
  }
  for (let j = n - 1; j >= 0; j--) {
    const j0 = j - colHt[j];
    const dJ = skyDiag[j];
    const xj = x[j];
    for (let k = j0; k < j; k++) x[k] -= sky[dJ - (j - k)] * xj;
  }
  return x;
}

/**
 * Build a complete parametric 3D steel roof model:
 * - 6 roof shapes: Lean-to, Gable, Hip, Manila, L-Shape, T-Shape
 * - Full overhang tails (`oh`) on ALL rafters, hip rafters, jack rafters, and gable ends
 * - Continuous 360-degree 3D purlins cleanly sharing exact FEM nodes with every common/jack/hip rafter
 * - Exact RC-FloorFEM column coordinates when `customSupports` is provided
 */
export function buildRoofModel(inp: RoofInputs): RoofModel {
  const nodes: Node3D[] = [];
  const elems: RoofElement[] = [];
  const supports: Support3D[] = [];
  const elemSet = new Set<string>();

  const getOrAddNode = (x: number, y: number, z: number): number => {
    for (const nd of nodes) {
      if (Math.hypot(nd.x - x, nd.y - y, nd.z - z) < 0.012) return nd.id;
    }
    const id = nodes.length;
    nodes.push({ id, x, y, z, label: `N${id + 1}` });
    return id;
  };

  const uniqueSorted = (vals: number[], tol = 0.025): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > tol) {
        out.push(Number(v.toFixed(4)));
      }
    }
    return out;
  };

  const cnt: Record<RoofMemberGroup, number> = {
    eave: 0, rafter: 0, king: 0, ridge: 0, hip: 0, valley: 0, purlin: 0, strut: 0,
  };
  const codeMap: Record<RoofMemberGroup, string> = {
    eave: 'AB', rafter: 'RF', king: 'KP', ridge: 'RG', hip: 'HR', valley: 'VR', purlin: 'PR', strut: 'ST',
  };

  const addElem = (
    n1: number,
    n2: number,
    group: RoofMemberGroup,
    tribW = 0,
    designSpan?: number,
    isOverhang = false,
    unbracedLbM?: number,
    roofNormal?: [number, number, number]
  ) => {
    if (n1 === n2) return;
    const key = n1 < n2 ? `${n1}_${n2}` : `${n2}_${n1}`;
    if (elemSet.has(key)) return;
    const p1 = nodes[n1];
    const p2 = nodes[n2];
    const L = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);
    if (L < 0.04) return;
    elemSet.add(key);
    cnt[group]++;
    const id = `${codeMap[group]}${cnt[group]}`;
    const secKey = group === 'strut' ? 'king' : group;
    const secId = inp.memberOverrides?.[id] || inp.sections[secKey];
    elems.push({
      id,
      group,
      n1,
      n2,
      L,
      secId,
      tribW,
      designSpan: designSpan ?? L,
      isOverhang,
      unbracedLbM,
      roofNormal,
    });
  };

  const addPointChain = (
    pts: Array<[number, number, number]>,
    group: RoofMemberGroup,
    tribFn: (i: number) => number,
    designSpanFn: (i: number) => number,
    isOverhangFn: (i: number) => boolean,
    unbracedLbM?: number
  ): number[] => {
    const ids = pts.map(([x, y, z]) => getOrAddNode(x, y, z));
    for (let i = 0; i < ids.length - 1; i++) {
      addElem(ids[i], ids[i + 1], group, tribFn(i), designSpanFn(i), isOverhangFn(i), unbracedLbM);
    }
    return ids;
  };

  // Connect all existing nodes lying on a line (constant axis + constant z) into purlin elements
  const connectNodesOnLine = (
    axis: 'x' | 'y',
    fixedCoord: number,
    zTarget: number,
    rangeMin: number,
    rangeMax: number,
    tribW: number,
    designSpan: number,
    roofNormal?: [number, number, number],
    skipMidFn?: (mid: number) => boolean
  ) => {
    const matched = nodes.filter((n) => {
      const coord = axis === 'x' ? n.x : n.y;
      const run = axis === 'x' ? n.y : n.x;
      return (
        Math.abs(coord - fixedCoord) < 0.02 &&
        Math.abs(n.z - zTarget) < 0.025 &&
        run >= rangeMin - 0.02 &&
        run <= rangeMax + 0.02
      );
    });
    matched.sort((a, b) => (axis === 'x' ? a.y - b.y : a.x - b.x));
    for (let i = 0; i < matched.length - 1; i++) {
      const a = matched[i];
      const b = matched[i + 1];
      const mid = axis === 'x' ? (a.y + b.y) / 2 : (a.x + b.x) / 2;
      if (skipMidFn && skipMidFn(mid)) continue;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      if (segLen < 0.04) continue;
      addElem(a.id, b.id, 'purlin', tribW, Math.max(segLen, designSpan), false, 0, roofNormal);
    }
  };

  const W = inp.W;
  const L = inp.L;
  const oh = Math.max(0, inp.oh || 0);
  const slopeRad = (inp.slopeDeg * Math.PI) / 180;
  const tanS = Math.tan(slopeRad);
  const cosS = Math.cos(slopeRad);
  const sinS = Math.sin(slopeRad);
  const nLeftSlope: [number, number, number] = [-sinS, 0, cosS];
  const nRightSlope: [number, number, number] = [sinS, 0, cosS];
  const nFrontSlope: [number, number, number] = [0, -sinS, cosS];
  const nRearSlope: [number, number, number] = [0, sinS, cosS];
  const rafSp = Math.max(0.6, inp.rafSp);
  const nY = Math.max(2, Math.round(L / rafSp));
  const dy = L / nY;
  const nColY = Math.max(1, Math.round(L / Math.max(2.0, inp.colSp)));
  const colStepY = L / nColY;
  const purSp = Math.max(0.5, inp.purSp || 1.0);
  const lbRafter = inp.enablePurlin ? purSp : undefined;

  // Perimeter column supports along left (x=0) and right (x=W) eaves
  const customEaveCols =
    inp.customSupports && inp.customSupports.length >= 2
      ? inp.customSupports.filter((c) => Math.abs(c.x) <= 0.15 || Math.abs(c.x - W) <= 0.15)
      : [];

  const ySet = new Set<number>();

  let colYStations: number[];
  if (customEaveCols.length >= 2) {
    customEaveCols.forEach((c, idx) => {
      const sx = Math.abs(c.x) <= 0.15 ? 0 : Math.abs(c.x - W) <= 0.15 ? W : c.x;
      const sy = Number(c.y.toFixed(4));
      const nid = getOrAddNode(sx, sy, 0);
      supports.push({ id: `S${idx + 1}`, nodeId: nid, x: sx, y: sy, z: 0, label: c.label || c.id });
      ySet.add(sy);
    });
    colYStations = uniqueSorted(customEaveCols.map((c) => c.y));
  } else {
    const supCoords: Array<[number, number]> = [];
    for (let i = 0; i <= nColY; i++) {
      const y = Number((i * colStepY).toFixed(4));
      supCoords.push([0, y], [W, y]);
      ySet.add(y);
    }
    supCoords.forEach(([sx, sy], idx) => {
      const nid = getOrAddNode(sx, sy, 0);
      supports.push({ id: `S${idx + 1}`, nodeId: nid, x: sx, y: sy, z: 0, label: `C${idx + 1}` });
    });
    colYStations = Array.from({ length: nColY + 1 }, (_, i) => Number((i * colStepY).toFixed(4)));
  }

  if (inp.roofType === 'leanto') {
    for (let i = 0; i <= nY; i++) ySet.add(Number((i * dy).toFixed(4)));
    const yStations = uniqueSorted(Array.from(ySet));

    const hHigh = W * tanS;
    const rafSpan = Math.hypot(W, hHigh);
    const nPurSlope = inp.enablePurlin ? Math.max(2, Math.round(rafSpan / purSp)) : 1;
    const actualPurStep = rafSpan / nPurSlope;
    const ohSlopeLen = oh / cosS;
    const nPurOh = oh > 0.05 ? (inp.enablePurlin ? Math.max(1, Math.round(ohSlopeLen / purSp)) : 1) : 0;
    const ohStep = nPurOh > 0 ? ohSlopeLen / nPurOh : 0;

    // Purlin horizontal x stations across low overhang, main slope, and high overhang
    const xOhL = nPurOh > 0 ? Array.from({ length: nPurOh }, (_, k) => -oh + (k / nPurOh) * oh) : [];
    const xSlopeInt = Array.from({ length: nPurSlope - 1 }, (_, k) => ((k + 1) / nPurSlope) * W);
    const xOhR = nPurOh > 0 ? Array.from({ length: nPurOh }, (_, k) => W + ((k + 1) / nPurOh) * oh) : [];
    const xAllRafter = uniqueSorted([...xOhL, 0, ...xSlopeInt, W, ...xOhR]);

    const eaveTrib = inp.enablePurlin ? 0.5 * (actualPurStep + ohStep) : 0;
    for (let i = 0; i < yStations.length - 1; i++) {
      addElem(getOrAddNode(0, yStations[i], 0), getOrAddNode(0, yStations[i + 1], 0), 'eave', eaveTrib, colStepY);
      addElem(getOrAddNode(W, yStations[i], 0), getOrAddNode(W, yStations[i + 1], 0), 'eave', 0, colStepY);
    }

    colYStations.forEach((y) => {
      addElem(getOrAddNode(W, y, 0), getOrAddNode(W, y, hHigh), 'king', 0, hHigh);
    });
    const ridgeYs = oh > 0.05 ? uniqueSorted([-oh, ...yStations, L + oh]) : yStations;
    for (let i = 0; i < ridgeYs.length - 1; i++) {
      const isOhEnd = ridgeYs[i] < -1e-3 || ridgeYs[i + 1] > L + 1e-3;
      addElem(
        getOrAddNode(W, ridgeYs[i], hHigh),
        getOrAddNode(W, ridgeYs[i + 1], hHigh),
        'ridge',
        eaveTrib,
        isOhEnd ? oh : colStepY,
        isOhEnd
      );
    }
    // Low-eave gable outriggers when oh > 0.05
    if (oh > 0.05) {
      addElem(getOrAddNode(0, -oh, 0), getOrAddNode(0, 0, 0), 'eave', eaveTrib, oh, true);
      addElem(getOrAddNode(0, L, 0), getOrAddNode(0, L + oh, 0), 'eave', eaveTrib, oh, true);
    }

    const rafterYs = oh > 0.05 ? uniqueSorted([-oh, ...Array.from({ length: nY + 1 }, (_, i) => i * dy), L + oh]) : Array.from({ length: nY + 1 }, (_, i) => Number((i * dy).toFixed(4)));
    rafterYs.forEach((y, idx) => {
      // Edge rafters only carry the strip on their inner side
      const prevGap = idx > 0 ? y - rafterYs[idx - 1] : 0;
      const nextGap = idx < rafterYs.length - 1 ? rafterYs[idx + 1] - y : 0;
      const trib = (prevGap + nextGap) * 0.5;
      const rafTrib = inp.enablePurlin ? 0 : trib;
      const pts: Array<[number, number, number]> = xAllRafter.map((x) => [x, y, x * tanS]);
      addPointChain(
        pts,
        'rafter',
        () => rafTrib,
        (k) => (xAllRafter[k] < -1e-3 || xAllRafter[k + 1] > W + 1e-3 ? oh : rafSpan),
        (k) => xAllRafter[k] < -1e-3 || xAllRafter[k + 1] > W + 1e-3,
        lbRafter
      );
      if (Math.abs(y) < 1e-3 || Math.abs(y - L) < 1e-3) {
        addElem(getOrAddNode(0, y, 0), getOrAddNode(W, y, 0), 'eave', 0, W);
      }
    });

    if (inp.enablePurlin) {
      const yMin = oh > 0.05 ? -oh : 0;
      const yMax = oh > 0.05 ? L + oh : L;
      xOhL.forEach((x, idx) => {
        const ptrib = idx === 0 ? 0.5 * ohStep : ohStep;
        connectNodesOnLine('x', x, x * tanS, yMin, yMax, ptrib, dy, nLeftSlope);
      });
      xSlopeInt.forEach((x) => {
        connectNodesOnLine('x', x, x * tanS, yMin, yMax, actualPurStep, dy, nLeftSlope);
      });
      xOhR.forEach((x, idx) => {
        const ptrib = idx === xOhR.length - 1 ? 0.5 * ohStep : ohStep;
        connectNodesOnLine('x', x, x * tanS, yMin, yMax, ptrib, dy, nLeftSlope);
      });
    }
  } else {
    // Gable, Hip, Manila, L-Shape, T-Shape (main body along Y, symmetric ridge at x = W/2)
    const halfW = W / 2;
    const hRidge = halfW * tanS;
    const isHip = (inp.roofType === 'hip' || inp.roofType === 'L' || inp.roofType === 'T') && L >= W - 0.01;
    const isManila = inp.roofType === 'manila' && L > W;
    const manilaFrac = Math.max(0.3, Math.min(0.8, (inp.manilaRatio ?? 55) / 100));
    const hipSetback = isHip ? Math.min(halfW, L / 2) : isManila ? Math.min(halfW * manilaFrac, L * 0.35) : 0;
    const yHip1 = Number(hipSetback.toFixed(4));
    const yHip2 = Number((L - hipSetback).toFixed(4));

    // Slope & overhang purlin contour distances `s` inward from wall line (s = -oh at fascia, s = 0 at wall, s = halfW at ridge)
    const rafSpan = Math.hypot(halfW, hRidge);
    const nPurSlope = inp.enablePurlin ? Math.max(2, Math.round(rafSpan / purSp)) : 1;
    const actualPurStep = rafSpan / nPurSlope;
    const ohSlopeLen = oh / cosS;
    const nPurOh = oh > 0.05 ? (inp.enablePurlin ? Math.max(1, Math.round(ohSlopeLen / purSp)) : 1) : 0;
    const ohStep = nPurOh > 0 ? ohSlopeLen / nPurOh : 0;

    const sOh: number[] =
      nPurOh > 0
        ? Array.from({ length: nPurOh }, (_, k) => Number((-oh + (k / nPurOh) * oh).toFixed(4)))
        : [];
    const sSlopeInt: number[] =
      nPurSlope > 1
        ? Array.from({ length: nPurSlope - 1 }, (_, k) => Number((((k + 1) / nPurSlope) * halfW).toFixed(4)))
        : [];
    const purlinS: number[] = inp.enablePurlin ? [...sOh, ...sSlopeInt] : [];

    // Wing geometry for L-Shape / T-Shape
    const wingW = Math.min(W, Math.max(3, inp.wingW ?? 4.0));
    const wingL = Math.max(3, inp.wingL ?? 5.0);
    const hasWing = inp.roofType === 'L' || inp.roofType === 'T';
    const yWingStart = inp.roofType === 'T' ? Number(((L - wingW) / 2).toFixed(4)) : 0;
    const yWingEnd = Number(Math.min(L, yWingStart + wingW).toFixed(4));
    const yWingMid = Number(((yWingStart + yWingEnd) / 2).toFixed(4));

    // Side Y rafter stations (uniformly covering hip end zones + main middle zone!)
    const nHipEnd = hipSetback > 0.2 ? Math.max(2, Math.round(hipSetback / rafSp)) : 0;
    const jackDs: number[] = [];
    for (let k = 1; k < nHipEnd; k++) {
      jackDs.push(Number(((hipSetback * k) / nHipEnd).toFixed(4)));
    }
    const midSpanY = Math.max(0, yHip2 - yHip1);
    const nMidY = midSpanY > 0.2 ? Math.max(1, Math.round(midSpanY / rafSp)) : 0;
    const commonYsRaw: number[] = [yHip1, yHip2];
    for (let k = 1; k < nMidY; k++) {
      commonYsRaw.push(yHip1 + (midSpanY * k) / nMidY);
    }
    const commonYs = uniqueSorted(commonYsRaw);

    const sideJackFrontYs = jackDs;
    const sideJackRearYs = jackDs.map((d) => Number((L - d).toFixed(4)));

    // All Y stations along eave beams
    ySet.add(0);
    ySet.add(L);
    if (hipSetback > 0.05) {
      ySet.add(yHip1);
      ySet.add(yHip2);
    }
    commonYs.forEach((y) => ySet.add(y));
    sideJackFrontYs.forEach((y) => ySet.add(y));
    sideJackRearYs.forEach((y) => ySet.add(y));
    if (hasWing) {
      ySet.add(yWingStart);
      ySet.add(yWingMid);
      ySet.add(yWingEnd);
    }
    const yStations = uniqueSorted(Array.from(ySet));

    // Front/Rear end X jack rafter stations
    const endXRaw: number[] = [0, halfW, W];
    jackDs.forEach((d) => {
      endXRaw.push(d);
      endXRaw.push(W - d);
    });
    // If Manila has a wide center apron between hipSetback and W - hipSetback, add intermediate end rafters
    if (isManila && W - 2 * hipSetback > rafSp * 1.4) {
      const centerW = W - 2 * hipSetback;
      const nCenter = Math.max(2, Math.round(centerW / rafSp));
      for (let k = 1; k < nCenter; k++) {
        endXRaw.push(hipSetback + (centerW * k) / nCenter);
      }
    }
    const sortedEndXs = uniqueSorted(endXRaw);

    const eaveTrib = inp.enablePurlin ? 0.5 * (actualPurStep + ohStep) : 0;

    // 1. Longitudinal eave beams on x=0 and x=W
    for (let i = 0; i < yStations.length - 1; i++) {
      const y1 = yStations[i];
      const y2 = yStations[i + 1];
      const yMid = (y1 + y2) / 2;
      addElem(getOrAddNode(0, y1, 0), getOrAddNode(0, y2, 0), 'eave', eaveTrib, colStepY);
      const rightInsideWing = hasWing && yMid > yWingStart + 0.02 && yMid < yWingEnd - 0.02;
      addElem(getOrAddNode(W, y1, 0), getOrAddNode(W, y2, 0), 'eave', rightInsideWing ? 0 : eaveTrib, colStepY);
    }

    // 2. Front (y=0) and Rear (y=L) transverse eave beams
    for (let i = 0; i < sortedEndXs.length - 1; i++) {
      const endBeamTrib = isHip || isManila ? eaveTrib : 0;
      addElem(getOrAddNode(sortedEndXs[i], 0, 0), getOrAddNode(sortedEndXs[i + 1], 0, 0), 'eave', endBeamTrib, halfW);
      addElem(getOrAddNode(sortedEndXs[i], L, 0), getOrAddNode(sortedEndXs[i + 1], L, 0), 'eave', endBeamTrib, halfW);
    }

    // 3. Ridge beam (extended to -oh and L+oh on Gable roofs!)
    const isGable = !isHip && !isManila;
    const ridgeYRaw = yStations.filter((y) => y >= yHip1 - 0.02 && y <= yHip2 + 0.02);
    ridgeYRaw.push(yHip1, yHip2);
    if (isGable && oh > 0.05) {
      ridgeYRaw.push(-oh, L + oh);
    }
    const ridgeYs = uniqueSorted(ridgeYRaw);
    const ridgeTrib = inp.enablePurlin ? actualPurStep : 0;
    for (let i = 0; i < ridgeYs.length - 1; i++) {
      const isGableOh = ridgeYs[i] < -1e-3 || ridgeYs[i + 1] > L + 1e-3;
      addElem(
        getOrAddNode(halfW, ridgeYs[i], hRidge),
        getOrAddNode(halfW, ridgeYs[i + 1], hRidge),
        'ridge',
        ridgeTrib,
        isGableOh ? oh : colStepY,
        isGableOh
      );
    }

    // 4. Tie beams & King posts at column lines (+ hip ridge ends)
    const trussYs = uniqueSorted([...colYStations, yHip1, yHip2]);
    trussYs.forEach((y) => {
      if (y > 0.05 && y < L - 0.05) {
        const nL = getOrAddNode(0, y, 0);
        const nM = getOrAddNode(halfW, y, 0);
        const nR = getOrAddNode(W, y, 0);
        addElem(nL, nM, 'eave', 0, halfW);
        addElem(nM, nR, 'eave', 0, halfW);
      }
      if (y >= yHip1 - 0.02 && y <= yHip2 + 0.02) {
        const nM = getOrAddNode(halfW, y, 0);
        const nTop = getOrAddNode(halfW, y, hRidge);
        addElem(nM, nTop, 'king', 0, hRidge);
        if (inp.diagStrut) {
          const nMidL = getOrAddNode(W / 4, y, hRidge / 2);
          const nMidR = getOrAddNode((3 * W) / 4, y, hRidge / 2);
          addElem(nM, nMidL, 'strut', 0);
          addElem(nM, nMidR, 'strut', 0);
        }
      }
    });

    // 5. Common Rafters along main zone [yHip1 .. yHip2] (+ gable verge rafters at -oh & L+oh)
    const allMainRafterYs = isGable && oh > 0.05 ? uniqueSorted([-oh, ...commonYs, L + oh]) : commonYs;
    if (isGable && oh > 0.05) {
      // Outrigger eave beams supporting gable verge rafters
      addElem(getOrAddNode(0, -oh, 0), getOrAddNode(0, 0, 0), 'eave', eaveTrib, oh, true);
      addElem(getOrAddNode(W, -oh, 0), getOrAddNode(W, 0, 0), 'eave', eaveTrib, oh, true);
      addElem(getOrAddNode(0, L, 0), getOrAddNode(0, L + oh, 0), 'eave', eaveTrib, oh, true);
      addElem(getOrAddNode(W, L, 0), getOrAddNode(W, L + oh, 0), 'eave', eaveTrib, oh, true);
    }

    const sMainFull = uniqueSorted([...sOh, 0, ...sSlopeInt, halfW]);
    const sMainNoOh = uniqueSorted([0, ...sSlopeInt, halfW]);

    allMainRafterYs.forEach((y, idx) => {
      // Edge rafters carry only their inner strip on a gable; on a hip the neighbour is the first jack rafter
      const edgeGap = hipSetback > 0.05 ? hipSetback / Math.max(1, nHipEnd) : 0;
      const prevGap = idx > 0 ? y - allMainRafterYs[idx - 1] : edgeGap;
      const nextGap = idx < allMainRafterYs.length - 1 ? allMainRafterYs[idx + 1] - y : edgeGap;
      const trib = (prevGap + nextGap) * 0.5;
      const rafTrib = inp.enablePurlin ? 0 : trib;

      // Left slope common rafter (full overhang to -oh!)
      addPointChain(
        sMainFull.map((s) => [s, y, s * tanS]),
        'rafter',
        () => rafTrib,
        (k) => (sMainFull[k] < -1e-3 ? oh : rafSpan),
        (k) => sMainFull[k] < -1e-3,
        lbRafter
      );

      // Right slope common rafter (skip right overhang inside L/T wing cutout)
      const rightInsideWing = hasWing && y > yWingStart + 0.02 && y < yWingEnd - 0.02;
      const sR = rightInsideWing ? sMainNoOh : sMainFull;
      addPointChain(
        sR.map((s) => [W - s, y, s * tanS]),
        'rafter',
        () => rafTrib,
        (k) => (sR[k] < -1e-3 ? oh : rafSpan),
        (k) => sR[k] < -1e-3,
        lbRafter
      );
    });

    // 6. Hip / Manila: Full-overhang 4 Hip Rafters + ALL Side Jack Rafters + ALL Front/Rear Jack Rafters!
    if (isHip || isManila) {
      const hHipTop = isManila ? hipSetback * tanS : hRidge;
      const hipLen = Math.hypot(hipSetback, hipSetback, hHipTop);
      const jackStep = hipSetback / Math.max(1, nHipEnd);
      const rafTribJack = inp.enablePurlin ? 0 : jackStep;
      const hipTrib = inp.enablePurlin ? 0 : jackStep * 0.4;

      // Exact s stations along all 4 Hip Rafters: overhang + eave + every purlin contour + every jack rafter + apex
      const sHipStations = uniqueSorted([
        ...sOh,
        0,
        ...sSlopeInt.filter((s) => s < hipSetback - 0.02),
        ...jackDs,
        hipSetback,
      ]);

      const buildHipRafter = (ptFn: (s: number) => [number, number, number]) => {
        addPointChain(
          sHipStations.map(ptFn),
          'hip',
          () => hipTrib,
          (k) => (sHipStations[k] < -1e-3 ? oh * Math.SQRT2 : hipLen),
          (k) => sHipStations[k] < -1e-3,
          lbRafter
        );
      };

      // Front-Left, Front-Right, Rear-Left, Rear-Right Hip Rafters (extending out to (-oh, -oh)!)
      buildHipRafter((s) => [s, s, s * tanS]);
      buildHipRafter((s) => [W - s, s, s * tanS]);
      buildHipRafter((s) => [s, L - s, s * tanS]);
      buildHipRafter((s) => [W - s, L - s, s * tanS]);

      // 8 Corner eave overhang tails at (0,0), (W,0), (0,L), (W,L) so fascia corners are fully framed
      if (oh > 0.05) {
        const sCornerOh = uniqueSorted([...sOh, 0]);
        const addCornerTail = (ptFn: (s: number) => [number, number, number]) =>
          addPointChain(
            sCornerOh.map(ptFn),
            'rafter',
            () => (inp.enablePurlin ? 0 : jackStep * 0.5),
            () => oh,
            () => true,
            oh
          );
        addCornerTail((s) => [s, 0, s * tanS]);
        addCornerTail((s) => [0, s, s * tanS]);
        addCornerTail((s) => [W - s, 0, s * tanS]);
        addCornerTail((s) => [W, s, s * tanS]);
        addCornerTail((s) => [s, L, s * tanS]);
        addCornerTail((s) => [0, L - s, s * tanS]);
        addCornerTail((s) => [W - s, L, s * tanS]);
        addCornerTail((s) => [W, L - s, s * tanS]);
      }

      // Side Jack Rafters on Left (x=0) & Right (x=W) in front & rear hip zones — WITH FULL OVERHANG TAILS!
      jackDs.forEach((d) => {
        const sSide = uniqueSorted([...sOh, 0, ...sSlopeInt.filter((s) => s < d - 0.02), d]);
        const jSpan = Math.hypot(d, d * tanS);

        // Front-Left side jack at y = d
        addPointChain(
          sSide.map((s) => [s, d, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sSide[k] < -1e-3 ? oh : jSpan),
          (k) => sSide[k] < -1e-3,
          lbRafter
        );
        // Front-Right side jack at y = d (skip overhang if inside L/T wing)
        const fRightInWing = hasWing && d > yWingStart + 0.02 && d < yWingEnd - 0.02;
        const sFR = fRightInWing ? sSide.filter((s) => s >= -1e-3) : sSide;
        addPointChain(
          sFR.map((s) => [W - s, d, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sFR[k] < -1e-3 ? oh : jSpan),
          (k) => sFR[k] < -1e-3,
          lbRafter
        );
        // Rear-Left side jack at y = L - d
        addPointChain(
          sSide.map((s) => [s, L - d, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sSide[k] < -1e-3 ? oh : jSpan),
          (k) => sSide[k] < -1e-3,
          lbRafter
        );
        // Rear-Right side jack at y = L - d
        const rRightInWing = hasWing && L - d > yWingStart + 0.02 && L - d < yWingEnd - 0.02;
        const sRR = rRightInWing ? sSide.filter((s) => s >= -1e-3) : sSide;
        addPointChain(
          sRR.map((s) => [W - s, L - d, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sRR[k] < -1e-3 ? oh : jSpan),
          (k) => sRR[k] < -1e-3,
          lbRafter
        );
      });

      // Front & Rear End Jack Rafters (every x in sortedEndXs strictly inside (0, W)) — WITH FULL OVERHANG TAILS!
      sortedEndXs.forEach((x) => {
        if (x <= 0.02 || x >= W - 0.02) return;
        const sMax = Math.min(x, W - x, hipSetback);
        const sEnd = uniqueSorted([...sOh, 0, ...sSlopeInt.filter((s) => s < sMax - 0.02), sMax]);
        const jSpan = Math.hypot(sMax, sMax * tanS);

        // Front end jack rafter (y = -oh -> 0 -> ... -> sMax)
        addPointChain(
          sEnd.map((s) => [x, s, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sEnd[k] < -1e-3 ? oh : jSpan),
          (k) => sEnd[k] < -1e-3,
          lbRafter
        );
        // Rear end jack rafter (y = L + oh -> L -> ... -> L - sMax)
        addPointChain(
          sEnd.map((s) => [x, L - s, s * tanS]),
          'rafter',
          () => rafTribJack,
          (k) => (sEnd[k] < -1e-3 ? oh : jSpan),
          (k) => sEnd[k] < -1e-3,
          lbRafter
        );
      });

      // Manila upper mini-gable apron beam & upper gable rafters
      if (isManila) {
        const apronXs = sortedEndXs.filter((x) => x >= hipSetback - 0.02 && x <= W - hipSetback + 0.02);
        for (let i = 0; i < apronXs.length - 1; i++) {
          addElem(
            getOrAddNode(apronXs[i], yHip1, hHipTop),
            getOrAddNode(apronXs[i + 1], yHip1, hHipTop),
            'eave',
            0,
            W - 2 * hipSetback
          );
          addElem(
            getOrAddNode(apronXs[i], yHip2, hHipTop),
            getOrAddNode(apronXs[i + 1], yHip2, hHipTop),
            'eave',
            0,
            W - 2 * hipSetback
          );
        }
        // Upper mini-gable slope rafters from (hipSetback, yHip1, hHipTop) to (halfW, yHip1, hRidge)
        const sUpper = uniqueSorted([hipSetback, ...sSlopeInt.filter((s) => s > hipSetback + 0.02), halfW]);
        const upperSpan = Math.hypot(halfW - hipSetback, hRidge - hHipTop);
        addPointChain(sUpper.map((s) => [s, yHip1, s * tanS]), 'rafter', () => rafTribJack * 0.6, () => upperSpan, () => false, lbRafter);
        addPointChain(sUpper.map((s) => [W - s, yHip1, s * tanS]), 'rafter', () => rafTribJack * 0.6, () => upperSpan, () => false, lbRafter);
        addPointChain(sUpper.map((s) => [s, yHip2, s * tanS]), 'rafter', () => rafTribJack * 0.6, () => upperSpan, () => false, lbRafter);
        addPointChain(sUpper.map((s) => [W - s, yHip2, s * tanS]), 'rafter', () => rafTribJack * 0.6, () => upperSpan, () => false, lbRafter);
      }
    }

    // 7. Continuous 360-degree 3D Purlins around ALL slopes + Overhang Fascia Ring!
    if (inp.enablePurlin) {
      purlinS.forEach((s) => {
        const z = s * tanS;
        const isFascia = s < 0 && Math.abs(s + oh) < 0.02;
        const ptrib = isFascia ? 0.5 * ohStep : s < 0 ? ohStep : actualPurStep;

        if (isHip || isManila) {
          if (s < hipSetback - 0.02) {
            // Full 4-side concentric purlin ring (Left, Right, Front, Rear)!
            connectNodesOnLine('x', s, z, s, L - s, ptrib, rafSp, nLeftSlope);
            connectNodesOnLine(
              'x',
              W - s,
              z,
              s,
              L - s,
              ptrib,
              rafSp,
              nRightSlope,
              hasWing && s < wingW / 2 ? (yMid) => yMid > yWingStart + 0.02 && yMid < yWingEnd - 0.02 : undefined
            );
            connectNodesOnLine('y', s, z, s, W - s, ptrib, rafSp, nFrontSlope);
            connectNodesOnLine('y', L - s, z, s, W - s, ptrib, rafSp, nRearSlope);
          } else {
            // Upper Manila slopes between yHip1 and yHip2
            connectNodesOnLine('x', s, z, yHip1, yHip2, ptrib, rafSp, nLeftSlope);
            connectNodesOnLine('x', W - s, z, yHip1, yHip2, ptrib, rafSp, nRightSlope);
          }
        } else {
          // Gable: purlins run continuously from y = -oh to y = L + oh on both slopes
          const yMin = oh > 0.05 ? -oh : 0;
          const yMax = oh > 0.05 ? L + oh : L;
          connectNodesOnLine('x', s, z, yMin, yMax, ptrib, rafSp, nLeftSlope);
          connectNodesOnLine(
            'x',
            W - s,
            z,
            yMin,
            yMax,
            ptrib,
            rafSp,
            nRightSlope,
            hasWing && s < wingW / 2 ? (yMid) => yMid > yWingStart + 0.02 && yMid < yWingEnd - 0.02 : undefined
          );
        }
      });
    }

    // 8. L-Shape / T-Shape Perpendicular Wing on Right Side (x = W .. W + wingL)
    if (hasWing) {
      const hWingRidge = (wingW / 2) * tanS;
      const xEnd = Number((W + wingL).toFixed(4));
      const xValleyApex = Number((W - wingW / 2).toFixed(4));

      const supIdxBase = supports.length;
      const nW1 = getOrAddNode(xEnd, yWingStart, 0);
      const nW2 = getOrAddNode(xEnd, yWingEnd, 0);
      supports.push(
        { id: `S${supIdxBase + 1}`, nodeId: nW1, x: xEnd, y: yWingStart, z: 0, label: `CW1` },
        { id: `S${supIdxBase + 2}`, nodeId: nW2, x: xEnd, y: yWingEnd, z: 0, label: `CW2` }
      );

      const nWX = Math.max(2, Math.round(wingL / Math.max(0.8, rafSp)));
      const dxW = wingL / nWX;
      const wingXsRaw = Array.from({ length: nWX + 1 }, (_, i) => W + i * dxW);
      if (oh > 0.05) wingXsRaw.push(xEnd + oh);
      const wingXs = uniqueSorted(wingXsRaw);

      for (let i = 0; i < wingXs.length - 1; i++) {
        const isWingOh = wingXs[i + 1] > xEnd + 1e-3;
        addElem(getOrAddNode(wingXs[i], yWingStart, 0), getOrAddNode(wingXs[i + 1], yWingStart, 0), 'eave', eaveTrib, isWingOh ? oh : wingL, isWingOh);
        addElem(getOrAddNode(wingXs[i], yWingEnd, 0), getOrAddNode(wingXs[i + 1], yWingEnd, 0), 'eave', eaveTrib, isWingOh ? oh : wingL, isWingOh);
      }

      const nWEndMid = getOrAddNode(xEnd, yWingMid, 0);
      const nWEndTop = getOrAddNode(xEnd, yWingMid, hWingRidge);
      addElem(nW1, nWEndMid, 'eave', 0, wingW / 2);
      addElem(nWEndMid, nW2, 'eave', 0, wingW / 2);
      addElem(nWEndMid, nWEndTop, 'king', 0, hWingRidge);

      const nValApex = getOrAddNode(Math.max(halfW, xValleyApex), yWingMid, hWingRidge);
      addElem(getOrAddNode(W, yWingStart, 0), nValApex, 'valley', dxW * 0.5, Math.hypot(wingW / 2, wingW / 2, hWingRidge), false, lbRafter);
      addElem(getOrAddNode(W, yWingEnd, 0), nValApex, 'valley', dxW * 0.5, Math.hypot(wingW / 2, wingW / 2, hWingRidge), false, lbRafter);
      addElem(getOrAddNode(Math.max(halfW, xValleyApex), yWingMid, 0), nValApex, 'king', 0, hWingRidge);

      addElem(nValApex, getOrAddNode(W, yWingMid, hWingRidge), 'ridge', ridgeTrib, wingW / 2);
      for (let i = 0; i < wingXs.length - 1; i++) {
        const isWingOh = wingXs[i + 1] > xEnd + 1e-3;
        addElem(
          getOrAddNode(wingXs[i], yWingMid, hWingRidge),
          getOrAddNode(wingXs[i + 1], yWingMid, hWingRidge),
          'ridge',
          ridgeTrib,
          isWingOh ? oh : wingL,
          isWingOh
        );
      }

      const wRafSpan = Math.hypot(wingW / 2, hWingRidge);
      const nWPur = inp.enablePurlin ? Math.max(2, Math.round(wRafSpan / purSp)) : 1;
      const wPurStep = wRafSpan / nWPur;
      const swSlope = Array.from({ length: nWPur - 1 }, (_, k) => Number((((k + 1) / nWPur) * (wingW / 2)).toFixed(4)));
      const swAll = uniqueSorted([...sOh, 0, ...swSlope, wingW / 2]);

      wingXs.forEach((x, idx) => {
        const trib = idx === 0 || idx === wingXs.length - 1 ? dxW * 0.5 : dxW;
        const rafTribW = inp.enablePurlin ? 0 : trib;
        addPointChain(
          swAll.map((s) => [x, yWingStart + s, s * tanS]),
          'rafter',
          () => rafTribW,
          (k) => (swAll[k] < -1e-3 ? oh : wRafSpan),
          (k) => swAll[k] < -1e-3,
          lbRafter
        );
        addPointChain(
          swAll.map((s) => [x, yWingEnd - s, s * tanS]),
          'rafter',
          () => rafTribW,
          (k) => (swAll[k] < -1e-3 ? oh : wRafSpan),
          (k) => swAll[k] < -1e-3,
          lbRafter
        );
      });

      if (inp.enablePurlin) {
        const xMaxW = oh > 0.05 ? xEnd + oh : xEnd;
        [...sOh, ...swSlope].forEach((s) => {
          const z = s * tanS;
          const ptrib = s < 0 && Math.abs(s + oh) < 0.02 ? 0.5 * ohStep : s < 0 ? ohStep : wPurStep;
          connectNodesOnLine('y', yWingStart + s, z, W, xMaxW, ptrib, dxW, nFrontSlope);
          connectNodesOnLine('y', yWingEnd - s, z, W, xMaxW, ptrib, dxW, nRearSlope);
        });
      }
    }
  }

  return { inp, nodes, elems, supports };
}

/**
 * Verified 3D Space Frame Direct Stiffness Solver
 * Fixes over prototype:
 * 1. Wind pressure (+W / -W) acts NORMAL to roof surface (`roofNormal` or local `ez`), generating real horizontal wind thrust.
 * 2. Service deflection is measured over the whole physical member (rafter eave-to-ridge, beam support-to-support),
 *    not over each short FEM segment.
 * 3. Explicit StabilityReport detects singular/mechanism DOFs instead of silently hiding them.
 */
export function solve3DFEM(model: RoofModel): RoofAnalysisResult {
  const { nodes, elems, inp, supports } = model;
  const grade = STEEL_GRADES[inp.steelGrade] || STEEL_GRADES.SS400;
  const combos = getLoadCombinations(inp.method, inp.loadCode);
  const displayCases = getDisplayCases(combos);
  const E_kgm2 = grade.E * 1e4;
  const G_kgm2 = 7.8e5 * 1e4;
  const nNodes = nodes.length;
  const nDOF = nNodes * 6;

  // Renumber nodes along the longer plan direction so the skyline stays narrow on large roofs
  const spanX = Math.max(...nodes.map((n) => n.x)) - Math.min(...nodes.map((n) => n.x));
  const spanY = Math.max(...nodes.map((n) => n.y)) - Math.min(...nodes.map((n) => n.y));
  const order = nodes
    .map((n) => n.id)
    .sort((a, b) => {
      const p = nodes[a];
      const q = nodes[b];
      return spanY >= spanX ? p.y - q.y || p.x - q.x || p.z - q.z : p.x - q.x || p.y - q.y || p.z - q.z;
    });
  const pos = new Int32Array(nNodes);
  order.forEach((id, i) => {
    pos[id] = i;
  });

  // Pinned column heads: UX, UY, UZ fixed; optional rotational restraints
  const isFixed = new Uint8Array(nDOF);
  supports.forEach((s) => {
    const base = pos[s.nodeId] * 6;
    isFixed[base + 0] = 1;
    isFixed[base + 1] = 1;
    isFixed[base + 2] = 1;
    if (s.fixRx) isFixed[base + 3] = 1;
    if (s.fixRy) isFixed[base + 4] = 1;
    if (s.fixRz) isFixed[base + 5] = 1;
  });

  const loadVectors = {
    DL: new Float64Array(nDOF),
    Lr: new Float64Array(nDOF),
    Wp: new Float64Array(nDOF),
    Wm: new Float64Array(nDOF),
  };

  const elemMeta = elems.map((e) => {
    const sec = SEC_MAP[e.secId] || SEC_MAP['BOX-100x50x3.2'];
    const p1 = nodes[e.n1];
    const p2 = nodes[e.n2];
    const fr = localFrameMatrix(p1, p2, e.group === 'purlin' ? e.roofNormal : undefined);
    const A = sec.A * 1e-4;
    const Iy = sec.Ix * 1e-8;
    const Iz = sec.Iy * 1e-8;
    const J = Math.max((Iy + Iz) * 0.25, 1e-9);
    const isPurlin = e.group === 'purlin';
    const kLoc = isPurlin
      ? (() => {
          // Moment-released (pinned-end) purlin: transfers 100% roof sheet load to rafters
          // and provides light axial bracing without picking up false differential-sag moments.
          const k = Array.from({ length: 12 }, () => new Float64Array(12));
          const kAx = (0.15 * E_kgm2 * A) / fr.L;
          k[0][0] = kAx; k[0][6] = -kAx; k[6][0] = -kAx; k[6][6] = kAx;
          return k;
        })()
      : localStiffness3D(E_kgm2, G_kgm2, A, Iy, Iz, J, fr.L);
    const { kG, T } = transformKToGlobal(kLoc, fr.R);

    const trib = e.tribW || 0;
    // Lr acts on the horizontal projection; tribW is measured along the slope for horizontal members
    const isLevel = Math.abs(fr.ex[2]) < 1e-3;
    const cosSlope = isLevel
      ? Math.cos((inp.slopeDeg * Math.PI) / 180)
      : Math.min(1, Math.hypot(fr.ex[0], fr.ex[1]));
    const qDL = -(sec.w + (inp.dlRoof + inp.dlCeil) * trib); // global vertical kg/m
    const qLr = -(inp.ll * trib * cosSlope);                  // global vertical kg/m (horizontal projection)
    // Normal wind pressure acting perpendicular to roof surface
    const qWpNormal = -(inp.wl * 0.6 * trib);  // downward normal pressure
    const qWmNormal = +(inp.wl * 0.85 * trib); // upward normal suction (uplift)

    const buildFEFromLocal = (qx: number, qy: number, qz: number) => {
      const L = fr.L;
      const L2 = L * L;
      const feLoc = isPurlin
        ? new Float64Array([
            (-qx * L) / 2, (-qy * L) / 2, (-qz * L) / 2, 0, 0, 0,
            (-qx * L) / 2, (-qy * L) / 2, (-qz * L) / 2, 0, 0, 0,
          ])
        : new Float64Array([
            (-qx * L) / 2, (-qy * L) / 2, (-qz * L) / 2, 0, (qz * L2) / 12, (-qy * L2) / 12,
            (-qx * L) / 2, (-qy * L) / 2, (-qz * L) / 2, 0, (-qz * L2) / 12, (qy * L2) / 12,
          ]);
      const feG = new Float64Array(12);
      for (let i = 0; i < 12; i++) {
        let s = 0;
        for (let k = 0; k < 12; k++) if (T[k][i] !== 0) s -= T[k][i] * feLoc[k];
        feG[i] = s;
      }
      return { qx, qy, qz, feLoc, feG };
    };

    const feDL = buildFEFromLocal(qDL * fr.ex[2], qDL * fr.ey[2], qDL * fr.ez[2]);
    const feLr = buildFEFromLocal(qLr * fr.ex[2], qLr * fr.ey[2], qLr * fr.ez[2]);
    // Wind acts along true roofNormal (if provided on horizontal purlins) or member local ez
    const wn = e.roofNormal;
    const dot = (a: [number, number, number], b: [number, number, number]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const feWp = wn
      ? buildFEFromLocal(qWpNormal * dot(wn, fr.ex), qWpNormal * dot(wn, fr.ey), qWpNormal * dot(wn, fr.ez))
      : buildFEFromLocal(0, 0, qWpNormal);
    const feWm = wn
      ? buildFEFromLocal(qWmNormal * dot(wn, fr.ex), qWmNormal * dot(wn, fr.ey), qWmNormal * dot(wn, fr.ez))
      : buildFEFromLocal(0, 0, qWmNormal);

    const map = [
      ...[0, 1, 2, 3, 4, 5].map((k) => pos[e.n1] * 6 + k),
      ...[0, 1, 2, 3, 4, 5].map((k) => pos[e.n2] * 6 + k),
    ];
    for (let i = 0; i < 12; i++) {
      loadVectors.DL[map[i]] += feDL.feG[i];
      loadVectors.Lr[map[i]] += feLr.feG[i];
      loadVectors.Wp[map[i]] += feWp.feG[i];
      loadVectors.Wm[map[i]] += feWm.feG[i];
    }

    return { e, sec, fr, Iy, kLoc, kG, T, map, feDL, feLr, feWp, feWm };
  });

  // Compute Skyline profile
  const colHt = new Int32Array(nDOF);
  elemMeta.forEach((em) => {
    let minD = nDOF;
    for (let i = 0; i < 12; i++) if (!isFixed[em.map[i]] && em.map[i] < minD) minD = em.map[i];
    for (let i = 0; i < 12; i++) {
      const gi = em.map[i];
      if (!isFixed[gi] && gi - minD > colHt[gi]) colHt[gi] = gi - minD;
    }
  });
  const skyDiag = new Int32Array(nDOF);
  let totalSky = 0;
  for (let j = 0; j < nDOF; j++) {
    totalSky += colHt[j] + 1;
    skyDiag[j] = totalSky - 1;
  }
  const sky = new Float64Array(totalSky);

  elemMeta.forEach((em) => {
    const { kG, map } = em;
    for (let j = 0; j < 12; j++) {
      const gj = map[j];
      if (isFixed[gj]) continue;
      for (let i = 0; i < 12; i++) {
        const gi = map[i];
        if (isFixed[gi] || gi > gj) continue;
        sky[skyDiag[gj] - (gj - gi)] += kG[i][j];
      }
    }
  });

  let disconnectedFreeDofs = 0;
  for (let i = 0; i < nDOF; i++) {
    if (isFixed[i]) {
      sky[skyDiag[i]] = 1.0;
    } else if (sky[skyDiag[i]] < 1e-6) {
      disconnectedFreeDofs++;
      sky[skyDiag[i]] = 1.0;
    }
  }

  const fact = choleskyLDLT(nDOF, colHt, skyDiag, sky, isFixed);
  const warnings: string[] = [];
  if (disconnectedFreeDofs > 0) {
    warnings.push(`พบ ${disconnectedFreeDofs} DOF ที่ไม่มีชิ้นส่วนยึดโยง (Disconnected node)`);
  }
  if (fact.singularDofCount > 0) {
    warnings.push(
      `พบภาวะไม่เสถียร/กลไก (Singular/Mechanism) จำนวน ${fact.singularDofCount} DOF — กรุณาตรวจสอบจุดรองรับหรือเพิ่มค้ำยัน`
    );
  }
  const stability: StabilityReport = {
    isStable: disconnectedFreeDofs === 0 && fact.singularDofCount === 0,
    singularDofCount: disconnectedFreeDofs + fact.singularDofCount,
    minPivotRatio: fact.minPivotRatio,
    warnings,
  };

  const dispByCase: Record<string, Float64Array> = {};
  const reactionsByCase: Record<string, Record<string, { Rx: number; Ry: number; Rz: number }>> = {};
  const elemForcesByCase: Array<Record<string, { Pu: number; Mux: number; Muy: number; Vu: number; M1: number; M2: number; chk?: ReturnType<typeof checkAISC360> }>> = elemMeta.map(() => ({}));
  const bmdByCase: Record<string, number[][]> = {};

  displayCases.forEach((lc) => {
    const F = new Float64Array(nDOF);
    for (let i = 0; i < nDOF; i++) {
      if (isFixed[i]) {
        F[i] = 0;
        continue;
      }
      const fw = lc.W >= 0 ? loadVectors.Wp[i] * lc.W : loadVectors.Wm[i] * Math.abs(lc.W);
      F[i] = loadVectors.DL[i] * lc.D + loadVectors.Lr[i] * lc.Lr + fw;
    }
    const u = solveLDLT(nDOF, colHt, skyDiag, sky, fact.D, F);
    const uByNode = new Float64Array(nDOF);
    for (let nd = 0; nd < nNodes; nd++) {
      for (let k = 0; k < 6; k++) uByNode[nd * 6 + k] = u[pos[nd] * 6 + k];
    }
    dispByCase[lc.id] = uByNode;

    const rGlobal = new Float64Array(nDOF);
    const bmdArr: number[][] = [];

    elemMeta.forEach((em, idx) => {
      const { e, fr, kLoc, T, map, feDL, feLr, feWp, feWm } = em;
      const dG = new Float64Array(12);
      for (let i = 0; i < 12; i++) dG[i] = u[map[i]];
      const dL = new Float64Array(12);
      for (let i = 0; i < 12; i++) {
        let s = 0;
        for (let k = 0; k < 12; k++) if (T[i][k] !== 0) s += T[i][k] * dG[k];
        dL[i] = s;
      }

      const fwMult = lc.W >= 0 ? lc.W : Math.abs(lc.W);
      const feW = lc.W >= 0 ? feWp : feWm;
      const qzComb = feDL.qz * lc.D + feLr.qz * lc.Lr + feW.qz * fwMult;
      const qyComb = feDL.qy * lc.D + feLr.qy * lc.Lr + feW.qy * fwMult;

      const fL = new Float64Array(12);
      for (let i = 0; i < 12; i++) {
        let s = feDL.feLoc[i] * lc.D + feLr.feLoc[i] * lc.Lr + feW.feLoc[i] * fwMult;
        for (let k = 0; k < 12; k++) if (kLoc[i][k] !== 0) s += kLoc[i][k] * dL[k];
        fL[i] = Number.isFinite(s) ? s : 0;
      }

      for (let i = 0; i < 12; i++) {
        let s = 0;
        for (let k = 0; k < 12; k++) if (T[k][i] !== 0) s += T[k][i] * fL[k];
        rGlobal[map[i]] += s;
      }

      const L = fr.L;
      // Internal sagging moment from end forces on the member: M(x) = M1 + V1·x + ½·qz·x²
      const M1 = fL[4];
      const M2 = -fL[10];
      const V1 = fL[2];
      let maxAbsM = Math.max(Math.abs(M1), Math.abs(M2));
      const ptsM: number[] = [];
      const segs = 6;
      for (let s = 0; s <= segs; s++) {
        const x = (L * s) / segs;
        const mx = M1 + V1 * x + 0.5 * qzComb * x * x;
        if (Math.abs(mx) > maxAbsM) maxAbsM = Math.abs(mx);
        ptsM.push(Number.isFinite(mx) ? mx : 0);
      }
      const xPeak = Math.abs(qzComb) > 1e-12 ? -V1 / qzComb : -1;
      if (xPeak > 0 && xPeak < L) {
        maxAbsM = Math.max(maxAbsM, Math.abs(M1 + V1 * xPeak + 0.5 * qzComb * xPeak * xPeak));
      }
      bmdArr.push(ptsM);

      let Muy = Math.max(Math.abs(fL[5]), Math.abs(fL[11]));
      if (e.group === 'purlin') {
        // Simple span between rafters, no sag rods: in-plane gravity component bends the weak axis
        Muy = (Math.abs(qyComb) * L * L) / 8;
      }
      const Pu = -fL[0];
      const Vu = Math.max(Math.abs(fL[2]), Math.abs(fL[8]), Math.abs(fL[1]), Math.abs(fL[7]));
      elemForcesByCase[idx][lc.id] = {
        Pu: Number.isFinite(Pu) ? Pu : 0,
        Mux: Number.isFinite(maxAbsM) ? maxAbsM : 0,
        Muy: Number.isFinite(Muy) ? Muy : 0,
        Vu: Number.isFinite(Vu) ? Vu : 0,
        M1,
        M2,
      };
    });
    bmdByCase[lc.id] = bmdArr;

    const supR: Record<string, { Rx: number; Ry: number; Rz: number }> = {};
    supports.forEach((s) => {
      const b = pos[s.nodeId] * 6;
      supR[s.id] = { Rx: rGlobal[b], Ry: rGlobal[b + 1], Rz: rGlobal[b + 2] };
    });
    reactionsByCase[lc.id] = supR;
  });

  // Service deflection per physical member, then envelope of strength checks
  const slsDisp = dispByCase['SLS'] || dispByCase[combos[0].id];
  const deflections = computeMemberDeflections(
    model,
    slsDisp,
    elemMeta.map((em) => ({
      ez: em.fr.ez,
      T: em.T,
      EI: E_kgm2 * em.Iy,
      qz: em.feDL.qz + em.feLr.qz,
    }))
  );
  let maxDC = 0;
  let totalWeightKg = 0;

  const elemResults: RoofElementResult[] = elemMeta.map((em, idx) => {
    const { sec } = em;
    const { deflM, spanM } = deflections[idx];
    const e: RoofElement = { ...em.e, deflSpanM: spanM };
    totalWeightKg += sec.w * e.L;

    let bestDC = -1;
    let bestCombo = combos[0];
    let bestForces = { Pu: 0, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 };
    let bestChk = checkAISC360(e, sec, bestForces, grade, inp.method, deflM);

    combos
      .filter((c) => c.isStrength)
      .forEach((c) => {
        const f = elemForcesByCase[idx][c.id];
        const chk = checkAISC360(e, sec, f, grade, inp.method, deflM);
        if (chk.dc > maxDC) maxDC = chk.dc;
        // A combination that fails any limit state (e.g. slenderness in uplift) governs over a higher passing D/C
        if (bestDC < 0 || (!chk.pass && bestChk.pass) || (chk.pass === bestChk.pass && chk.dc > bestDC)) {
          bestDC = chk.dc;
          bestCombo = c;
          bestForces = f;
          bestChk = chk;
        }
      });

    displayCases.forEach((dcObj) => {
      const f = elemForcesByCase[idx][dcObj.id];
      elemForcesByCase[idx][dcObj.id].chk = checkAISC360(e, sec, f, grade, inp.method, deflM);
    });

    return {
      ...e,
      sec,
      forces: bestForces,
      govCombo: bestCombo,
      chk: bestChk,
      dc: bestDC,
      pass: bestChk.pass && bestChk.deflPass,
      byCase: elemForcesByCase[idx],
    };
  });

  return {
    combos,
    displayCases,
    grade,
    stability,
    elemResults,
    dispByCase,
    reactionsByCase,
    bmdByCase,
    maxDC,
    allPass: stability.isStable && elemResults.every((e) => e.pass),
    totalWeightKg,
  };
}

interface DeflectionElementData {
  ez: [number, number, number];
  T: Float64Array[];
  EI: number;
  qz: number;
}

/**
 * Service deflection of each physical member.
 * Collinear FEM segments of the same group are chained between real points of support (column heads, and king posts
 * for the ridge), and the largest displacement from the straight chord of that span is reported for all its segments.
 * Overhangs report tip displacement relative to the root; purlins are simple spans between rafters.
 */
function computeMemberDeflections(
  model: RoofModel,
  u: Float64Array,
  data: DeflectionElementData[]
): Array<{ deflM: number; spanM: number }> {
  const { nodes, elems, supports } = model;
  const out: Array<{ deflM: number; spanM: number }> = elems.map((e) => ({ deflM: 0, spanM: e.L }));
  const byNode: number[][] = nodes.map(() => []);
  elems.forEach((e, i) => {
    byNode[e.n1].push(i);
    byNode[e.n2].push(i);
  });
  const isSupport = new Set(supports.map((s) => s.nodeId));
  const isBreak = (n: number, group: RoofMemberGroup) =>
    isSupport.has(n) || (group === 'ridge' && byNode[n].some((i) => elems[i].group === 'king'));
  const dir = (a: number, b: number): [number, number, number] => {
    const p = nodes[a];
    const q = nodes[b];
    const l = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    return [(q.x - p.x) / l, (q.y - p.y) / l, (q.z - p.z) / l];
  };
  const visited = new Uint8Array(elems.length);

  // Walk from element i through node `end`; returns ordered [element, next node] steps
  const walk = (i: number, start: number, end: number): Array<[number, number]> => {
    const steps: Array<[number, number]> = [];
    const d0 = dir(start, end);
    let node = end;
    while (!isBreak(node, elems[i].group)) {
      const next = byNode[node].find((j) => {
        const c = elems[j];
        if (visited[j] || c.group !== elems[i].group || Boolean(c.isOverhang) !== Boolean(elems[i].isOverhang)) return false;
        const d = dir(node, c.n1 === node ? c.n2 : c.n1);
        return d[0] * d0[0] + d[1] * d0[1] + d[2] * d0[2] > 0.9999;
      });
      if (next === undefined) break;
      visited[next] = 1;
      node = elems[next].n1 === node ? elems[next].n2 : elems[next].n1;
      steps.push([next, node]);
    }
    return steps;
  };

  elems.forEach((e, i) => {
    if (visited[i]) return;
    visited[i] = 1;
    const dat = data[i];
    if (e.group === 'purlin') {
      out[i] = { deflM: Math.abs((5 * dat.qz * Math.pow(e.L, 4)) / (384 * dat.EI)), spanM: e.L };
      return;
    }
    const fwd = walk(i, e.n1, e.n2);
    const back = walk(i, e.n2, e.n1);
    const chainNodes = [...back.map(([, n]) => n).reverse(), e.n1, e.n2, ...fwd.map(([, n]) => n)];
    const chainElems = [...back.map(([j]) => j).reverse(), i, ...fwd.map(([j]) => j)];

    const ez = dat.ez;
    const disp = (n: number) => u[n * 6] * ez[0] + u[n * 6 + 1] * ez[1] + u[n * 6 + 2] * ez[2];
    const stations = [0];
    chainElems.forEach((j) => stations.push(stations[stations.length - 1] + elems[j].L));
    const span = stations[stations.length - 1];
    const first = chainNodes[0];
    const last = chainNodes[chainNodes.length - 1];

    let deflM = 0;
    if (e.isOverhang) {
      deflM = Math.abs(disp(last) - disp(first));
    } else {
      const wA = disp(first);
      const wB = disp(last);
      const fromChord = (w: number, x: number) => Math.abs(w - (wA + ((wB - wA) * x) / span));
      chainNodes.forEach((n, k) => {
        deflM = Math.max(deflM, fromChord(disp(n), stations[k]));
      });
      chainElems.forEach((j, k) => {
        const el = elems[j];
        const { T, qz, EI } = data[j];
        const dL = (row: number) => {
          let v = 0;
          for (let c = 0; c < 6; c++) v += T[row][c] * u[el.n1 * 6 + c] + T[row][c + 6] * u[el.n2 * 6 + c];
          return v;
        };
        // Hermite midpoint (ry = −dw/dx) plus the fixed-end sag of the segment's own uniform load
        const wMid = (dL(2) + dL(8)) / 2 + (el.L / 8) * (dL(10) - dL(4)) + (qz * Math.pow(el.L, 4)) / (384 * EI);
        deflM = Math.max(deflM, fromChord(wMid, stations[k] + el.L / 2));
      });
    }
    chainElems.forEach((j) => {
      out[j] = { deflM, spanM: span };
    });
  });
  return out;
}

/**
 * Export support reactions in `buildsmart.roof-reactions.v1` JSON contract
 * for direct import into RC-FloorFEM ACI 318-25 top-storey columns/beams.
 */
export function exportRoofReactionsV1(
  model: RoofModel,
  result: RoofAnalysisResult,
  version = APP_VERSION
): RoofReactionsV1 {
  const { supports, inp } = model;
  const toAction = (r?: { Rx: number; Ry: number; Rz: number }): ForceAction3D => ({
    // Reaction R is force exerted BY support ON roof.
    // Action on supporting RC structure is -R, and downward compression is +Rz of support reaction!
    fxKgf: Number((-(r?.Rx ?? 0)).toFixed(2)),
    fyKgf: Number((-(r?.Ry ?? 0)).toFixed(2)),
    fzDownKgf: Number((r?.Rz ?? 0).toFixed(2)),
  });

  const strengthCombos = result.combos.filter((c) => c.isStrength);
  let totalServiceDownKgf = 0;

  const ox = inp.planOrigin?.x ?? 0;
  const oy = inp.planOrigin?.y ?? 0;

  const exportedSupports: SupportReactionExport[] = supports.map((s) => {
    const dl = toAction(result.reactionsByCase['DL']?.[s.id]);
    const lr = toAction(result.reactionsByCase['Lr']?.[s.id]);
    const wp = toAction(result.reactionsByCase['Wp']?.[s.id]);
    const wm = toAction(result.reactionsByCase['Wm']?.[s.id]);
    const sls = toAction(result.reactionsByCase['SLS']?.[s.id]);

    let maxDown = -Infinity;
    let maxUplift = Infinity;
    let maxHoriz = 0;
    strengthCombos.forEach((c) => {
      const act = toAction(result.reactionsByCase[c.id]?.[s.id]);
      if (act.fzDownKgf > maxDown) maxDown = act.fzDownKgf;
      if (act.fzDownKgf < maxUplift) maxUplift = act.fzDownKgf;
      const h = Math.hypot(act.fxKgf, act.fyKgf);
      if (h > maxHoriz) maxHoriz = h;
    });

    totalServiceDownKgf += sls.fzDownKgf;

    return {
      id: s.id,
      label: s.label || s.id,
      x: Number((s.x + ox).toFixed(4)),
      y: Number((s.y + oy).toFixed(4)),
      z: Number(s.z.toFixed(4)),
      unfactored: { DL: dl, Lr: lr, Wp: wp, Wm: wm },
      envelope: {
        serviceDownKgf: sls.fzDownKgf,
        maxFactoredDownKgf: Number((maxDown === -Infinity ? 0 : maxDown).toFixed(2)),
        maxFactoredUpliftKgf: Number((maxUplift === Infinity ? 0 : maxUplift).toFixed(2)),
        maxHorizontalKgf: Number(maxHoriz.toFixed(2)),
      },
    };
  });

  const xs = exportedSupports.map((s) => s.x);
  const ys = exportedSupports.map((s) => s.y);

  return {
    schema: 'buildsmart.roof-reactions.v1',
    exportedAt: new Date().toISOString(),
    sourceApp: 'go-steelroof-truss-3d-fem',
    sourceVersion: version,
    module: 'roof',
    projectName: inp.projectName || `${inp.roofType.toUpperCase()} ${inp.W}x${inp.L}m`,
    designStandard: {
      method: inp.method,
      loadCode: inp.loadCode,
      steelGrade: inp.steelGrade,
    },
    units: { length: 'm', force: 'kgf' },
    planBounds: {
      minX: xs.length ? Math.min(...xs) : ox,
      minY: ys.length ? Math.min(...ys) : oy,
      maxX: xs.length ? Math.max(...xs) : ox + inp.W,
      maxY: ys.length ? Math.max(...ys) : oy + inp.L,
    },
    supports: exportedSupports,
    totals: {
      totalSteelWeightKg: Number(result.totalWeightKg.toFixed(2)),
      totalServiceDownKgf: Number(totalServiceDownKgf.toFixed(2)),
      supportCount: exportedSupports.length,
    },
  };
}

/**
 * Auto-Pass / Auto-Optimize 3D Roof Sections:
 * Iteratively upgrades any failing member group (D/C > 0.92 or deflection fail)
 * to the lightest passing section from the Thai standard steel catalog.
 */
export function autoOptimizeRoofSections(
  inp: RoofInputs
): { nextSections: RoofInputs['sections']; changedGroups: string[]; maxDC: number; allPass: boolean } {
  const nextSections = { ...inp.sections };
  const changed = new Set<string>();
  const allSorted = Object.values(SEC_MAP).sort((a, b) => a.w - b.w);

  const groups: Array<Exclude<RoofMemberGroup, 'strut'>> = [
    'eave',
    'rafter',
    'ridge',
    'king',
    'hip',
    'valley',
    'purlin',
  ];

  let lastRes: RoofAnalysisResult | null = null;
  // Overhang tips also move because the member they are fixed to rotates, so a tip-only failure is not cured by
  // upsizing the tail itself: once everything else passes, stiffen the eave beam and the rafters in turn.
  const isTipOnly = (e: RoofElementResult) => Boolean(e.isOverhang) && e.chk.pass && !e.chk.deflPass;

  for (let pass = 0; pass < 8; pass++) {
    const curInp: RoofInputs = { ...inp, sections: nextSections, memberOverrides: undefined };
    const model = buildRoofModel(curInp);
    const res = solve3DFEM(model);
    lastRes = res;

    let anyUpgrade = false;
    const coreFailAnywhere = res.elemResults.some((e) => !e.pass && !isTipOnly(e));
    const tipDemand = coreFailAnywhere
      ? 0
      : Math.max(0, ...res.elemResults.filter(isTipOnly).map((e) => e.chk.deflCm / e.chk.deflAllowCm));
    const tipGroup = pass % 2 === 0 ? 'eave' : 'rafter';
    groups.forEach((grp) => {
      const elems = res.elemResults.filter((e) => e.group === grp);
      if (elems.length === 0) return;
      const worst = elems.reduce((w, e) => (e.dc > w.dc ? e : w), elems[0]);
      const anyFail = elems.some((e) => !e.pass && !isTipOnly(e));
      const tipRatio = grp === tipGroup ? tipDemand : 0;
      if (worst.dc <= 0.95 && !anyFail && tipRatio === 0) return;

      const curSec = SEC_MAP[nextSections[grp]];
      const candidates = allSorted.filter((s) => {
        if (grp === 'purlin') return s.type === 'C' || s.type === 'Z' || s.type === 'BOX';
        return !s.isColdFormed && (s.type === curSec?.type || s.type === 'BOX' || s.type === '2C' || s.type === 'H');
      });

      const heavier = candidates.filter((s) => s.w > (curSec?.w ?? 0) + 0.05 && s.Ix >= (curSec?.Ix ?? 0) * tipRatio);
      let upgradedGroup = false;
      for (const cand of heavier) {
        const allOk = elems.every((e) => {
          const deflM = (e.chk.deflCm / 100) * (e.sec.Ix / Math.max(1, cand.Ix));
          return res.combos
            .filter((c) => c.isStrength)
            .every((c) => {
              const chk = checkAISC360(e, cand, e.byCase[c.id], res.grade, inp.method, deflM);
              return chk.pass && chk.dc <= 0.88 && (chk.deflPass || Boolean(e.isOverhang));
            });
        });
        if (allOk) {
          nextSections[grp] = cand.id;
          changed.add(grp);
          upgradedGroup = true;
          anyUpgrade = true;
          break;
        }
      }
      if (!upgradedGroup && heavier.length > 0 && anyFail) {
        nextSections[grp] = heavier[heavier.length - 1].id;
        changed.add(grp);
        anyUpgrade = true;
      }
    });

    if (!anyUpgrade) break;
  }

  if (changed.size > 0) {
    lastRes = solve3DFEM(buildRoofModel({ ...inp, sections: nextSections, memberOverrides: undefined }));
  }

  return {
    nextSections,
    changedGroups: Array.from(changed),
    maxDC: lastRes?.maxDC ?? 0,
    allPass: lastRes?.allPass ?? false,
  };
}
