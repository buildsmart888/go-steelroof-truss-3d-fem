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

export function localFrameMatrix(p1: Node3D, p2: Node3D): LocalFrame {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dz = p2.z - p1.z;
  const L = Math.hypot(dx, dy, dz);
  const ex: [number, number, number] = [dx / L, dy / L, dz / L];
  const ref: [number, number, number] = Math.abs(ex[2]) > 0.92 ? [1, 0, 0] : [0, 0, 1];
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
 * Build a clean parametric 3D steel roof model (Gable, Lean-to, or Hip)
 * with proper column supports, eaves, tie beams, king posts, ridge, and rafters.
 */
export function buildRoofModel(inp: RoofInputs): RoofModel {
  const nodes: Node3D[] = [];
  const elems: RoofElement[] = [];
  const supports: Support3D[] = [];

  const getOrAddNode = (x: number, y: number, z: number): number => {
    for (const nd of nodes) {
      if (Math.hypot(nd.x - x, nd.y - y, nd.z - z) < 1e-3) return nd.id;
    }
    const id = nodes.length;
    nodes.push({ id, x, y, z, label: `N${id + 1}` });
    return id;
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
    unbracedLbM?: number
  ) => {
    if (n1 === n2) return;
    const p1 = nodes[n1];
    const p2 = nodes[n2];
    const L = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);
    if (L < 0.05) return;
    cnt[group]++;
    const secKey = group === 'strut' ? 'king' : group;
    elems.push({
      id: `${codeMap[group]}${cnt[group]}`,
      group,
      n1,
      n2,
      L,
      secId: inp.sections[secKey],
      tribW,
      designSpan: designSpan ?? L,
      isOverhang,
      unbracedLbM,
    });
  };

  const W = inp.W;
  const L = inp.L;
  const tanS = Math.tan((inp.slopeDeg * Math.PI) / 180);
  const nY = Math.max(2, Math.round(L / Math.max(0.6, inp.rafSp)));
  const dy = L / nY;
  const nColY = Math.max(1, Math.round(L / Math.max(2.0, inp.colSp)));
  const colStepY = L / nColY;
  const lbRafter = inp.enablePurlin ? inp.purSp : undefined;

  // Perimeter column supports along left (x=0) and right (x=W) eaves
  const supCoords: Array<[number, number]> = [];
  for (let i = 0; i <= nColY; i++) {
    const y = Number((i * colStepY).toFixed(4));
    supCoords.push([0, y], [W, y]);
  }
  supCoords.forEach(([sx, sy], idx) => {
    const nid = getOrAddNode(sx, sy, 0);
    supports.push({ id: `S${idx + 1}`, nodeId: nid, x: sx, y: sy, z: 0, label: `C${idx + 1}` });
  });

  // Collect all unique Y stations (rafter stations + column stations)
  const ySet = new Set<number>();
  for (let i = 0; i <= nY; i++) ySet.add(Number((i * dy).toFixed(4)));
  for (let i = 0; i <= nColY; i++) ySet.add(Number((i * colStepY).toFixed(4)));
  const yStations = Array.from(ySet).sort((a, b) => a - b);

  // Longitudinal eave beams on x=0 and x=W
  for (let i = 0; i < yStations.length - 1; i++) {
    const y1 = yStations[i];
    const y2 = yStations[i + 1];
    addElem(getOrAddNode(0, y1, 0), getOrAddNode(0, y2, 0), 'eave', 0, colStepY);
    addElem(getOrAddNode(W, y1, 0), getOrAddNode(W, y2, 0), 'eave', 0, colStepY);
  }

  if (inp.roofType === 'leanto') {
    const hHigh = W * tanS;
    const highColIds: number[] = [];
    for (let i = 0; i <= nColY; i++) {
      const y = Number((i * colStepY).toFixed(4));
      const bot = getOrAddNode(W, y, 0);
      const top = getOrAddNode(W, y, hHigh);
      highColIds.push(top);
      addElem(bot, top, 'king', 0, hHigh);
    }
    for (let i = 0; i < yStations.length - 1; i++) {
      const y1 = yStations[i];
      const y2 = yStations[i + 1];
      addElem(getOrAddNode(W, y1, hHigh), getOrAddNode(W, y2, hHigh), 'ridge', 0, colStepY);
    }
    const rafSpan = Math.hypot(W, hHigh);
    for (let i = 0; i <= nY; i++) {
      const y = Number((i * dy).toFixed(4));
      const trib = i === 0 || i === nY ? dy * 0.5 : dy;
      const nL = getOrAddNode(0, y, 0);
      const nR = getOrAddNode(W, y, hHigh);
      const nTieR = getOrAddNode(W, y, 0);
      addElem(nL, nR, 'rafter', trib, rafSpan, false, lbRafter);
      if (i === 0 || i === nY) {
        addElem(nL, nTieR, 'eave', 0, W);
      }
      if (inp.oh > 0.05) {
        const nOhL = getOrAddNode(-inp.oh, y, -inp.oh * tanS);
        const nOhR = getOrAddNode(W + inp.oh, y, hHigh + inp.oh * tanS);
        addElem(nOhL, nL, 'rafter', trib, inp.oh, true, inp.oh);
        addElem(nR, nOhR, 'rafter', trib, inp.oh, true, inp.oh);
      }
    }
  } else {
    // Gable or Hip (symmetric ridge at x = W/2)
    const hRidge = (W / 2) * tanS;
    const isHip = inp.roofType === 'hip' && L > W;
    const yHip1 = isHip ? W / 2 : 0;
    const yHip2 = isHip ? L - W / 2 : L;

    const ridgeYs = yStations.filter((y) => y >= yHip1 - 1e-3 && y <= yHip2 + 1e-3);
    if (!ridgeYs.some((y) => Math.abs(y - yHip1) < 1e-3)) ridgeYs.unshift(yHip1);
    if (!ridgeYs.some((y) => Math.abs(y - yHip2) < 1e-3)) ridgeYs.push(yHip2);
    ridgeYs.sort((a, b) => a - b);

    // Ridge beam
    for (let i = 0; i < ridgeYs.length - 1; i++) {
      addElem(
        getOrAddNode(W / 2, ridgeYs[i], hRidge),
        getOrAddNode(W / 2, ridgeYs[i + 1], hRidge),
        'ridge',
        0,
        colStepY
      );
    }

    // Tie beams & King posts at column lines (plus hip ridge endpoints)
    const trussYs = Array.from(
      new Set([
        ...Array.from({ length: nColY + 1 }, (_, i) => Number((i * colStepY).toFixed(4))),
        yHip1,
        yHip2,
      ])
    ).sort((a, b) => a - b);

    trussYs.forEach((y) => {
      const nL = getOrAddNode(0, y, 0);
      const nM = getOrAddNode(W / 2, y, 0);
      const nR = getOrAddNode(W, y, 0);
      addElem(nL, nM, 'eave', 0, W / 2);
      addElem(nM, nR, 'eave', 0, W / 2);
      if (y >= yHip1 - 1e-3 && y <= yHip2 + 1e-3) {
        const nTop = getOrAddNode(W / 2, y, hRidge);
        addElem(nM, nTop, 'king', 0, hRidge);
        if (inp.diagStrut) {
          const nMidL = getOrAddNode(W / 4, y, hRidge / 2);
          const nMidR = getOrAddNode((3 * W) / 4, y, hRidge / 2);
          addElem(nM, nMidL, 'strut', 0);
          addElem(nM, nMidR, 'strut', 0);
        }
      }
    });

    // Hip rafters at both ends if hip roof
    if (isHip) {
      const nRidge1 = getOrAddNode(W / 2, yHip1, hRidge);
      const nRidge2 = getOrAddNode(W / 2, yHip2, hRidge);
      const hipLen = Math.hypot(W / 2, W / 2, hRidge);
      addElem(getOrAddNode(0, 0, 0), nRidge1, 'hip', dy * 0.7, hipLen, false, lbRafter);
      addElem(getOrAddNode(W, 0, 0), nRidge1, 'hip', dy * 0.7, hipLen, false, lbRafter);
      addElem(getOrAddNode(0, L, 0), nRidge2, 'hip', dy * 0.7, hipLen, false, lbRafter);
      addElem(getOrAddNode(W, L, 0), nRidge2, 'hip', dy * 0.7, hipLen, false, lbRafter);
    }

    // Common rafters along main ridge
    const rafSpan = Math.hypot(W / 2, hRidge);
    for (let i = 0; i <= nY; i++) {
      const y = Number((i * dy).toFixed(4));
      if (y < yHip1 - 1e-3 || y > yHip2 + 1e-3) continue;
      const trib = i === 0 || i === nY ? dy * 0.5 : dy;
      const nL = getOrAddNode(0, y, 0);
      const nR = getOrAddNode(W, y, 0);
      const nTop = getOrAddNode(W / 2, y, hRidge);
      addElem(nL, nTop, 'rafter', trib, rafSpan, false, lbRafter);
      addElem(nR, nTop, 'rafter', trib, rafSpan, false, lbRafter);
      if (inp.oh > 0.05) {
        const nOhL = getOrAddNode(-inp.oh, y, -inp.oh * tanS);
        const nOhR = getOrAddNode(W + inp.oh, y, -inp.oh * tanS);
        addElem(nOhL, nL, 'rafter', trib, inp.oh, true, inp.oh);
        addElem(nR, nOhR, 'rafter', trib, inp.oh, true, inp.oh);
      }
    }
  }

  return { inp, nodes, elems, supports };
}

/**
 * Verified 3D Space Frame Direct Stiffness Solver
 * Fixes over prototype:
 * 1. Wind pressure (+W / -W) acts NORMAL to roof member (local ez), generating real horizontal wind thrust.
 * 2. Member service deflection = relative transverse deflection + local midspan uniform-load flexural sag.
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

  // Pinned column heads: UX, UY, UZ fixed; optional rotational restraints
  const isFixed = new Uint8Array(nDOF);
  supports.forEach((s) => {
    const base = s.nodeId * 6;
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
    const fr = localFrameMatrix(p1, p2);
    const A = sec.A * 1e-4;
    const Iy = sec.Ix * 1e-8;
    const Iz = sec.Iy * 1e-8;
    const J = Math.max((Iy + Iz) * 0.25, 1e-9);
    const kLoc = localStiffness3D(E_kgm2, G_kgm2, A, Iy, Iz, J, fr.L);
    const { kG, T } = transformKToGlobal(kLoc, fr.R);

    const trib = e.tribW || 0;
    const cosSlope = Math.min(1, Math.hypot(fr.ex[0], fr.ex[1]));
    const qDL = -(sec.w + (inp.dlRoof + inp.dlCeil) * trib); // global vertical kg/m
    const qLr = -(inp.ll * trib * cosSlope);                  // global vertical kg/m (horizontal projection)
    // Normal wind pressure acting perpendicular to roof surface (local ez: +ez points upward-normal)
    const qWpNormal = -(inp.wl * 0.6 * trib);  // downward normal pressure
    const qWmNormal = +(inp.wl * 0.85 * trib); // upward normal suction (uplift)

    const buildFEFromLocal = (qx: number, qy: number, qz: number) => {
      const L = fr.L;
      const L2 = L * L;
      const feLoc = new Float64Array([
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
    // Wind acts purely along local z (normal to roof slope)
    const feWp = buildFEFromLocal(0, 0, qWpNormal);
    const feWm = buildFEFromLocal(0, 0, qWmNormal);

    const map = [
      e.n1 * 6, e.n1 * 6 + 1, e.n1 * 6 + 2, e.n1 * 6 + 3, e.n1 * 6 + 4, e.n1 * 6 + 5,
      e.n2 * 6, e.n2 * 6 + 1, e.n2 * 6 + 2, e.n2 * 6 + 3, e.n2 * 6 + 4, e.n2 * 6 + 5,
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
    dispByCase[lc.id] = u;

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
      const M1 = -fL[4];
      const M2 = fL[10];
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
      bmdArr.push(ptsM);

      let Muy = Math.max(Math.abs(fL[5]), Math.abs(fL[11]));
      if (e.group === 'purlin') {
        const Lsp = e.designSpan || L;
        Muy = (Math.abs(qyComb) * Lsp * Lsp) / 10;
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
      const b = s.nodeId * 6;
      supR[s.id] = { Rx: rGlobal[b], Ry: rGlobal[b + 1], Rz: rGlobal[b + 2] };
    });
    reactionsByCase[lc.id] = supR;
  });

  // Evaluate Envelope governing checks per element with TRUE relative midspan deflection
  const slsDisp = dispByCase['SLS'] || dispByCase[combos[0].id];
  let maxDC = 0;
  let totalWeightKg = 0;

  const elemResults: RoofElementResult[] = elemMeta.map((em, idx) => {
    const { e, sec, fr, Iy, T, map, feDL, feLr } = em;
    totalWeightKg += sec.w * e.L;

    // Local displacements of element under SLS (1.0D + 1.0Lr)
    const dG = new Float64Array(12);
    for (let i = 0; i < 12; i++) dG[i] = slsDisp[map[i]];
    const dL = new Float64Array(12);
    for (let i = 0; i < 12; i++) {
      let s = 0;
      for (let k = 0; k < 12; k++) if (T[i][k] !== 0) s += T[i][k] * dG[k];
      dL[i] = s;
    }

    // Hermite cubic interpolation at midspan (xi = 0.5) relative to chord connecting ends,
    // plus exact fixed-fixed midspan sag w*L^4 / (384*E*I)
    const L = fr.L;
    const w1 = dL[2];
    const ry1 = dL[4];
    const w2 = dL[8];
    const ry2 = dL[10];
    const qzSls = feDL.qz + feLr.qz;
    const midFixedSag = (qzSls * Math.pow(L, 4)) / (384 * E_kgm2 * Iy);
    // Relative midspan deflection with respect to straight chord between ends:
    // w_mid_rel = (L/8)*(ry2 - ry1) + midFixedSag (note: ry = -dw/dx in right-hand rule for local z)
    const wMidRel = Math.abs((L / 8) * (ry2 - ry1) + midFixedSag);
    // For overhangs (cantilever), tip deflection relative to root is |w2 - w1|
    const deflM = e.isOverhang ? Math.abs(w2 - w1) : Math.max(wMidRel, Math.abs(w2 - w1) * 0.5);

    let bestDC = -1;
    let bestCombo = combos[0];
    let bestForces = { Pu: 0, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 };
    let bestChk = checkAISC360(e, sec, bestForces, grade, inp.method, deflM);

    combos
      .filter((c) => c.isStrength)
      .forEach((c) => {
        const f = elemForcesByCase[idx][c.id];
        const chk = checkAISC360(e, sec, f, grade, inp.method, deflM);
        if (chk.dc > bestDC || bestDC < 0) {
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

    if (bestDC > maxDC) maxDC = bestDC;

    return {
      ...e,
      sec,
      forces: bestForces,
      govCombo: bestCombo,
      chk: bestChk,
      dc: bestDC,
      pass: bestChk.pass,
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
    totalWeightKg,
  };
}

/**
 * Export support reactions in `buildsmart.roof-reactions.v1` JSON contract
 * for direct import into RC-FloorFEM ACI 318-25 top-storey columns/beams.
 */
export function exportRoofReactionsV1(
  model: RoofModel,
  result: RoofAnalysisResult,
  version = '0.2.0'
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
      x: Number(s.x.toFixed(4)),
      y: Number(s.y.toFixed(4)),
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

  const xs = supports.map((s) => s.x);
  const ys = supports.map((s) => s.y);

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
      minX: xs.length ? Math.min(...xs) : 0,
      minY: ys.length ? Math.min(...ys) : 0,
      maxX: xs.length ? Math.max(...xs) : inp.W,
      maxY: ys.length ? Math.max(...ys) : inp.L,
    },
    supports: exportedSupports,
    totals: {
      totalSteelWeightKg: Number(result.totalWeightKg.toFixed(2)),
      totalServiceDownKgf: Number(totalServiceDownKgf.toFixed(2)),
      supportCount: exportedSupports.length,
    },
  };
}
