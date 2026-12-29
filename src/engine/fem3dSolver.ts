import type {
  Node3D,
  RoofAnalysisResult,
  RoofElement,
  RoofElementResult,
  RoofInputs,
  RoofMemberGroup,
  StabilityReport,
} from '../types/steel';
import type { ForceAction3D, RoofReactionsV1, SupportReactionExport } from '../types/roofReactions';
import { checkAISC360 } from './aisc360';
import { getDisplayCases, getLoadCombinations } from './loadCombinations';
import { buildRoofModel, type RoofModel } from './roofGeometry';
import { DEFAULT_SUPPORT_K, heldDirections } from './roofSupports';
import { SEC_MAP, STEEL_GRADES } from './sections';
import { APP_VERSION } from '../version';

export { buildRoofModel, type RoofModel };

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

  // Column heads: UZ always held; UX and UY held, free or on a spring; optional rotational restraints
  const springs: Array<[number, number]> = [];
  const isFixed = new Uint8Array(nDOF);
  supports.forEach((s) => {
    const base = pos[s.nodeId] * 6;
    const held = heldDirections(s.type);
    if (held.x) isFixed[base + 0] = 1;
    if (held.y) isFixed[base + 1] = 1;
    isFixed[base + 2] = 1;
    if (s.type === 'spring') {
      const k = Math.max(1, s.k ?? DEFAULT_SUPPORT_K) * 100; // kgf/cm → kgf/m
      springs.push([base, k], [base + 1, k]);
    }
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

  springs.forEach(([dof, k]) => {
    sky[skyDiag[dof]] += k;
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
  const modelIssues = model.issues ?? [];
  modelIssues.filter((i) => i.level === 'error').forEach((i) => warnings.push(i.th));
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
    allPass: stability.isStable && !modelIssues.some((i) => i.level === 'error') && elemResults.every((e) => e.pass),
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
        return d[0] * d0[0] + d[1] * d0[1] + d[2] * d0[2] > 0.995;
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
      x: Number(((s.srcX ?? s.x) + ox).toFixed(4)),
      y: Number(((s.srcY ?? s.y) + oy).toFixed(4)),
      z: Number(s.z.toFixed(4)),
      restraint: s.type ?? 'pin',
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
 * Members with their own section keep it; `overriddenFails` counts those that do not pass.
 */
export function autoOptimizeRoofSections(
  inp: RoofInputs
): { nextSections: RoofInputs['sections']; changedGroups: string[]; maxDC: number; allPass: boolean; overriddenFails: number } {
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
    const curInp: RoofInputs = { ...inp, sections: nextSections };
    const model = buildRoofModel(curInp);
    const res = solve3DFEM(model);
    lastRes = res;

    let anyUpgrade = false;
    const coreFailAnywhere = res.elemResults.some((e) => !e.pass && !e.isOverridden && !isTipOnly(e));
    const tipDemand = coreFailAnywhere
      ? 0
      : Math.max(0, ...res.elemResults.filter(isTipOnly).map((e) => e.chk.deflCm / e.chk.deflAllowCm));
    const tipGroup = pass % 2 === 0 ? 'eave' : 'rafter';
    groups.forEach((grp) => {
      const elems = res.elemResults.filter((e) => e.group === grp && !e.isOverridden);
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
    lastRes = solve3DFEM(buildRoofModel({ ...inp, sections: nextSections }));
  }

  return {
    nextSections,
    changedGroups: Array.from(changed),
    maxDC: lastRes?.maxDC ?? 0,
    allPass: lastRes?.allPass ?? false,
    overriddenFails: lastRes?.elemResults.filter((e) => e.isOverridden && !e.pass).length ?? 0,
  };
}
