import type {
  SectionType,
  StabilityReport,
  TrussAnalysisResult,
  TrussGroupRecommendation,
  TrussInputs,
  TrussMember,
  TrussMemberGroup,
  TrussMemberResult,
  TrussModel,
  TrussNode,
} from '../types/steel';
import type { ForceAction3D, RoofReactionsV1, SupportReactionExport } from '../types/roofReactions';
import { checkAISC360 } from './aisc360';
import { getDisplayCases, getLoadCombinations } from './loadCombinations';
import { SEC_MAP, SECTIONS, STEEL_GRADES } from './sections';

const TRUSS_CODE: Record<TrussMemberGroup, string> = {
  tc: 'TC',
  bc: 'BC',
  vt: 'VT',
  dg: 'DG',
};

export function buildTrussModel(inp: TrussInputs): TrussModel {
  const { type, span, rise, edgeH, curveTop, curveBot, panels, oh } = inp;
  const N = Math.max(2, panels % 2 === 0 ? panels : panels + 1);
  const half = N / 2;
  const dx = span / N;
  const nodes: TrussNode[] = [];
  const members: TrussMember[] = [];
  const cnt: Record<TrussMemberGroup, number> = { tc: 0, bc: 0, vt: 0, dg: 0 };

  const addNode = (x: number, z: number, role: TrussNode['role'], sup: TrussNode['sup'] = null): number => {
    const id = nodes.length;
    nodes.push({ id, x, z, label: `N${id + 1}`, role, sup });
    return id;
  };

  const addMem = (n1: number, n2: number, group: TrussMemberGroup, tribH = 0, isOH = false) => {
    const a = nodes[n1];
    const b = nodes[n2];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.05) return;
    cnt[group]++;
    members.push({
      id: `${TRUSS_CODE[group]}${cnt[group]}`,
      group,
      n1,
      n2,
      L,
      tribH,
      isOH,
      secId: inp.sections[group],
    });
  };

  const zTopAt = (x: number) => {
    const t = x / span;
    const arch = curveTop * 4 * t * (1 - t);
    if (type === 'flat-pratt') return Math.max(0.6, edgeH > 0 ? edgeH : rise) + arch;
    if (type === 'mono') return edgeH + rise * t + arch;
    if (type === 'arch') return edgeH + Math.max(0.2, curveTop > 0 ? curveTop : rise) * 4 * t * (1 - t);
    return edgeH + rise * (1 - Math.abs(2 * t - 1)) + arch;
  };

  const zBotAt = (x: number) => {
    const t = x / span;
    if (type === 'scissors') return (curveBot > 0 ? curveBot : rise * 0.45) * (1 - Math.abs(2 * t - 1));
    return curveBot * 4 * t * (1 - t);
  };

  const botIds: number[] = [];
  const topIds: number[] = [];
  for (let i = 0; i <= N; i++) {
    const x = i * dx;
    const zb = zBotAt(x);
    const zt = zTopAt(x);
    const isSup: TrussNode['sup'] = i === 0 ? 'left' : i === N ? 'right' : null;
    if (Math.abs(zt - zb) < 0.08 && (i === 0 || i === N)) {
      const id = addNode(x, zb, 'heel', isSup);
      botIds.push(id);
      topIds.push(id);
    } else {
      botIds.push(addNode(x, zb, 'bot', isSup));
      topIds.push(addNode(x, zt, 'top', null));
    }
  }

  for (let i = 0; i < N; i++) {
    addMem(topIds[i], topIds[i + 1], 'tc', dx, false);
    addMem(botIds[i], botIds[i + 1], 'bc', 0, false);
  }
  for (let i = 0; i <= N; i++) {
    if (botIds[i] !== topIds[i]) {
      if (type === 'warren') {
        if (i === 0 || i === N || i === half) addMem(botIds[i], topIds[i], 'vt');
      } else {
        addMem(botIds[i], topIds[i], 'vt');
      }
    }
  }
  for (let i = 0; i < N; i++) {
    const isLeft = i < half;
    if (type === 'pratt' || type === 'flat-pratt' || type === 'arch') {
      if (i === 0 && botIds[0] === topIds[0]) continue;
      if (i === N - 1 && botIds[N] === topIds[N]) continue;
      if (isLeft) addMem(topIds[i], botIds[i + 1], 'dg');
      else addMem(botIds[i], topIds[i + 1], 'dg');
    } else if (type === 'howe') {
      if (i === 0 && botIds[0] === topIds[0]) continue;
      if (i === N - 1 && botIds[N] === topIds[N]) continue;
      if (isLeft) addMem(botIds[i], topIds[i + 1], 'dg');
      else addMem(topIds[i], botIds[i + 1], 'dg');
    } else if (type === 'warren' || type === 'fink' || type === 'scissors') {
      if (i === 0 && botIds[0] === topIds[0]) continue;
      if (i === N - 1 && botIds[N] === topIds[N]) continue;
      if (i % 2 === 0) addMem(botIds[i], topIds[i + 1], 'dg');
      else addMem(topIds[i], botIds[i + 1], 'dg');
    } else if (type === 'mono') {
      if (botIds[i] !== topIds[i + 1]) addMem(botIds[i], topIds[i + 1], 'dg');
    }
  }
  if (type === 'fink' && half >= 3) {
    addMem(topIds[half - 1], botIds[half], 'dg');
    addMem(topIds[half + 1], botIds[half], 'dg');
  }
  if (oh > 0.05) {
    const slopeL = (nodes[topIds[1]].z - nodes[topIds[0]].z) / dx;
    const slopeR = (nodes[topIds[N]].z - nodes[topIds[N - 1]].z) / dx;
    const ohL = addNode(-oh, nodes[topIds[0]].z - slopeL * oh, 'top', null);
    const ohR = addNode(span + oh, nodes[topIds[N]].z + slopeR * oh, 'top', null);
    addMem(ohL, topIds[0], 'tc', oh, true);
    addMem(topIds[N], ohR, 'tc', oh, true);
  }

  return { inp, nodes, members, botIds, topIds, supLeftId: botIds[0], supRightId: botIds[N] };
}

function gaussSolve(A: number[][], b: number[]): { x: number[]; singularCount: number } {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  let singularCount = 0;

  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    }
    if (Math.abs(M[piv][i]) < 1e-10) {
      singularCount++;
      continue;
    }
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i];
    for (let c = i; c <= n; c++) M[i][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r][i];
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
    }
  }
  const x = M.map((row, i) => (Number.isFinite(row[n]) && Math.abs(row[i]) > 1e-10 ? row[n] : 0));
  return { x, singularCount };
}

/**
 * Verified 2D Truss & Frame Solver
 * Fixes over prototype:
 * 1. Frame mode includes true Fixed-End Moments (±w*L^2/12) on Top Chords.
 * 2. Wind pressure (+W / -W) acts NORMAL to sloped top chords (generating horizontal wind force).
 * 3. Explicit StabilityReport instead of silently swallowing singular matrices.
 */
export function solve2DTruss(model: TrussModel): TrussAnalysisResult {
  const { nodes, members, inp } = model;
  const grade = STEEL_GRADES[inp.steelGrade] || STEEL_GRADES.SS400;
  const combos = getLoadCombinations(inp.method, inp.loadCode);
  const displayCases = getDisplayCases(combos);
  const isFrame = inp.modelMode === 'frame';
  const dpn = isFrame ? 3 : 2;
  const nDOF = nodes.length * dpn;
  const E_kgm2 = grade.E * 1e4;

  const fixed = new Uint8Array(nDOF);
  fixed[model.supLeftId * dpn] = 1;
  fixed[model.supLeftId * dpn + 1] = 1;
  if (inp.support === 'pin-pin') fixed[model.supRightId * dpn] = 1;
  fixed[model.supRightId * dpn + 1] = 1;

  const unitLoads = {
    DL: new Float64Array(nDOF),
    Lr: new Float64Array(nDOF),
    Wp: new Float64Array(nDOF),
    Wm: new Float64Array(nDOF),
  };

  // Track distributed transverse load on each top chord for exact Fixed-End Moments in Frame mode
  const memberDistNormal: Array<{ DL: number; Lr: number; Wp: number; Wm: number }> = members.map(() => ({
    DL: 0, Lr: 0, Wp: 0, Wm: 0,
  }));

  members.forEach((m, idx) => {
    const sec = SEC_MAP[m.secId] || SEC_MAP['BOX-50x50x2.3'];
    const a = nodes[m.n1];
    const b = nodes[m.n2];
    const c = (b.x - a.x) / m.L;
    const s = (b.z - a.z) / m.L;
    // Outward normal to member pointing upward: (-s, c) when c >= 0
    const nx = c >= 0 ? -s : s;
    const nz = c >= 0 ? c : -c;

    const sw = sec.w * m.L;
    unitLoads.DL[m.n1 * dpn + 1] -= sw / 2;
    unitLoads.DL[m.n2 * dpn + 1] -= sw / 2;

    if (m.group === 'tc' && m.tribH > 0) {
      const area = m.tribH * inp.spacing;
      const sArea = m.L * inp.spacing;
      const dl = (inp.dlRoof + inp.dlCeil) * sArea;
      const lr = inp.ll * area;
      const wpMag = inp.wl * 0.6 * sArea;  // normal downward
      const wmMag = inp.wl * 0.85 * sArea; // normal upward

      unitLoads.DL[m.n1 * dpn + 1] -= dl / 2;
      unitLoads.DL[m.n2 * dpn + 1] -= dl / 2;
      unitLoads.Lr[m.n1 * dpn + 1] -= lr / 2;
      unitLoads.Lr[m.n2 * dpn + 1] -= lr / 2;

      // Normal wind resolved into global X and Z
      unitLoads.Wp[m.n1 * dpn] -= (wpMag * nx) / 2;
      unitLoads.Wp[m.n1 * dpn + 1] -= (wpMag * nz) / 2;
      unitLoads.Wp[m.n2 * dpn] -= (wpMag * nx) / 2;
      unitLoads.Wp[m.n2 * dpn + 1] -= (wpMag * nz) / 2;

      unitLoads.Wm[m.n1 * dpn] += (wmMag * nx) / 2;
      unitLoads.Wm[m.n1 * dpn + 1] += (wmMag * nz) / 2;
      unitLoads.Wm[m.n2 * dpn] += (wmMag * nx) / 2;
      unitLoads.Wm[m.n2 * dpn + 1] += (wmMag * nz) / 2;

      // Uniform normal load q_n (kg/m) for frame fixed-end moments
      const qDLn = -((dl + sw) / m.L) * Math.abs(c);
      const qLrn = -(lr / m.L) * Math.abs(c);
      const qWpn = -(wpMag / m.L);
      const qWmn = +(wmMag / m.L);
      memberDistNormal[idx] = { DL: qDLn, Lr: qLrn, Wp: qWpn, Wm: qWmn };

      if (isFrame) {
        const addFEM = (vec: Float64Array, qn: number) => {
          const fem = (qn * m.L * m.L) / 12;
          // Equivalent nodal moments: +fem at start, -fem at end
          vec[m.n1 * dpn + 2] += fem;
          vec[m.n2 * dpn + 2] -= fem;
        };
        addFEM(unitLoads.DL, qDLn);
        addFEM(unitLoads.Lr, qLrn);
        addFEM(unitLoads.Wp, qWpn);
        addFEM(unitLoads.Wm, qWmn);
      }
    }
  });

  if (inp.ptTop > 0) {
    model.topIds.forEach((nid, i) => {
      if (i > 0 && i < model.topIds.length - 1) unitLoads.DL[nid * dpn + 1] -= inp.ptTop;
    });
  }
  if (inp.ptBot > 0) {
    model.botIds.forEach((nid, i) => {
      if (i > 0 && i < model.botIds.length - 1) unitLoads.DL[nid * dpn + 1] -= inp.ptBot;
    });
  }

  const K = Array.from({ length: nDOF }, () => new Float64Array(nDOF));
  const elemInfo = members.map((m) => {
    const sec = SEC_MAP[m.secId] || SEC_MAP['BOX-50x50x2.3'];
    const a = nodes[m.n1];
    const b = nodes[m.n2];
    const c = (b.x - a.x) / m.L;
    const s = (b.z - a.z) / m.L;
    const A = sec.A * 1e-4;
    const I = sec.Ix * 1e-8;
    const EA_L = (E_kgm2 * A) / m.L;

    if (!isFrame) {
      const map = [m.n1 * 2, m.n1 * 2 + 1, m.n2 * 2, m.n2 * 2 + 1];
      const kG = [
        [EA_L * c * c, EA_L * c * s, -EA_L * c * c, -EA_L * c * s],
        [EA_L * c * s, EA_L * s * s, -EA_L * c * s, -EA_L * s * s],
        [-EA_L * c * c, -EA_L * c * s, EA_L * c * c, EA_L * c * s],
        [-EA_L * c * s, -EA_L * s * s, EA_L * c * s, EA_L * s * s],
      ];
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K[map[i]][map[j]] += kG[i][j];
      return { m, sec, c, s, EA_L, map, kLoc: null as number[][] | null, T: null as number[][] | null };
    } else {
      const L = m.L;
      const L2 = L * L;
      const L3 = L2 * L;
      const em = m.group === 'tc' || m.group === 'bc' ? 1.0 : 0.002;
      const k1 = ((12 * E_kgm2 * I) / L3) * em;
      const k2 = ((6 * E_kgm2 * I) / L2) * em;
      const k3 = ((4 * E_kgm2 * I) / L) * em;
      const k4 = ((2 * E_kgm2 * I) / L) * em;
      const kLoc = [
        [EA_L, 0, 0, -EA_L, 0, 0],
        [0, k1, k2, 0, -k1, k2],
        [0, k2, k3, 0, -k2, k4],
        [-EA_L, 0, 0, EA_L, 0, 0],
        [0, -k1, -k2, 0, k1, -k2],
        [0, k2, k4, 0, -k2, k3],
      ];
      const T = [
        [c, s, 0, 0, 0, 0],
        [-s, c, 0, 0, 0, 0],
        [0, 0, 1, 0, 0, 0],
        [0, 0, 0, c, s, 0],
        [0, 0, 0, -s, c, 0],
        [0, 0, 0, 0, 0, 1],
      ];
      const map = [m.n1 * 3, m.n1 * 3 + 1, m.n1 * 3 + 2, m.n2 * 3, m.n2 * 3 + 1, m.n2 * 3 + 2];
      const tmp = Array.from({ length: 6 }, () => new Float64Array(6));
      const kG = Array.from({ length: 6 }, () => new Float64Array(6));
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 6; j++) {
          let sum = 0;
          for (let k = 0; k < 6; k++) sum += kLoc[i][k] * T[k][j];
          tmp[i][j] = sum;
        }
      for (let i = 0; i < 6; i++)
        for (let j = 0; j < 6; j++) {
          let sum = 0;
          for (let k = 0; k < 6; k++) sum += T[k][i] * tmp[k][j];
          kG[i][j] = sum;
        }
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) K[map[i]][map[j]] += kG[i][j];
      return { m, sec, c, s, EA_L, map, kLoc, T };
    }
  });

  const freeIdx: number[] = [];
  for (let i = 0; i < nDOF; i++) if (!fixed[i]) freeIdx.push(i);
  const Kf = freeIdx.map((r) => freeIdx.map((c) => K[r][c]));

  let maxSingular = 0;
  const dispByCase: Record<string, Float64Array> = {};
  const reactByCase: Record<string, { left: { Rx: number; Rz: number }; right: { Rx: number; Rz: number } }> = {};
  const memByCase: Array<Record<string, { P: number; M: number; chk?: ReturnType<typeof checkAISC360> }>> = elemInfo.map(() => ({}));

  displayCases.forEach((lc) => {
    const F = new Float64Array(nDOF);
    for (let i = 0; i < nDOF; i++) {
      const fw = lc.W >= 0 ? unitLoads.Wp[i] * lc.W : unitLoads.Wm[i] * Math.abs(lc.W);
      F[i] = unitLoads.DL[i] * lc.D + unitLoads.Lr[i] * lc.Lr + fw;
    }
    const solved = gaussSolve(Kf, freeIdx.map((i) => F[i]));
    if (solved.singularCount > maxSingular) maxSingular = solved.singularCount;
    const dAll = new Float64Array(nDOF);
    freeIdx.forEach((gi, i) => {
      dAll[gi] = solved.x[i];
    });
    dispByCase[lc.id] = dAll;

    const calcR = (nid: number) => ({
      Rx: K[nid * dpn].reduce((s, v, j) => s + v * dAll[j], 0) - F[nid * dpn],
      Rz: K[nid * dpn + 1].reduce((s, v, j) => s + v * dAll[j], 0) - F[nid * dpn + 1],
    });
    reactByCase[lc.id] = { left: calcR(model.supLeftId), right: calcR(model.supRightId) };

    elemInfo.forEach((ei, idx) => {
      const { m, c, s, EA_L, kLoc, T } = ei;
      const u1 = dAll[m.n1 * dpn];
      const w1 = dAll[m.n1 * dpn + 1];
      const u2 = dAll[m.n2 * dpn];
      const w2 = dAll[m.n2 * dpn + 1];
      const P = EA_L * ((u2 - u1) * c + (w2 - w1) * s);
      let M = 0;
      if (isFrame && kLoc && T) {
        const dg = [u1, w1, dAll[m.n1 * dpn + 2], u2, w2, dAll[m.n2 * dpn + 2]];
        const dl = T.map((row) => row.reduce((sum, v, k) => sum + v * dg[k], 0));
        const fl = kLoc.map((row) => row.reduce((sum, v, k) => sum + v * dl[k], 0));
        const dn = memberDistNormal[idx];
        const fwMult = lc.W >= 0 ? lc.W : Math.abs(lc.W);
        const qn = dn.DL * lc.D + dn.Lr * lc.Lr + (lc.W >= 0 ? dn.Wp : dn.Wm) * fwMult;
        const fem = (qn * m.L * m.L) / 12;
        const mStart = fl[2] - fem;
        const mEnd = fl[5] + fem;
        const mMid = Math.abs((mStart - mEnd) / 2 + (qn * m.L * m.L) / 8);
        M = Math.max(Math.abs(mStart), Math.abs(mEnd), mMid);
      }
      memByCase[idx][lc.id] = { P, M };
    });
  });

  const stability: StabilityReport = {
    isStable: maxSingular === 0,
    singularDofCount: maxSingular,
    minPivotRatio: maxSingular === 0 ? 1 : 0,
    warnings: maxSingular > 0 ? [`โครงถักพบความไม่เสถียร/กลไก (${maxSingular} DOF)`] : [],
  };

  const slsDisp = dispByCase['SLS'] || dispByCase[combos[0].id];
  let maxDeflM = 0;
  nodes.forEach((nd) => {
    maxDeflM = Math.max(maxDeflM, Math.abs(slsDisp[nd.id * dpn + 1]));
  });
  const deflAllowCm = (inp.span * 100) / 240;
  const deflCm = maxDeflM * 100;

  let maxDC = 0;
  let weightOne = 0;
  const memberResults: TrussMemberResult[] = elemInfo.map((ei, idx) => {
    weightOne += ei.sec.w * ei.m.L;
    let govP = 0;
    let govM = 0;
    let govCombo = combos[0];
    let bestDC = -1;
    let bestChk = checkAISC360(
      { group: ei.m.group, L: ei.m.L, isOverhang: ei.m.isOH, unbracedLbM: ei.m.L },
      ei.sec,
      { Pu: 0, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 },
      grade,
      inp.method,
      maxDeflM
    );

    combos
      .filter((c) => c.isStrength)
      .forEach((c) => {
        const fm = memByCase[idx][c.id];
        const chk = checkAISC360(
          { group: ei.m.group, L: ei.m.L, isOverhang: ei.m.isOH, unbracedLbM: ei.m.L },
          ei.sec,
          { Pu: fm.P, Mux: fm.M, Muy: 0, Vu: 0, M1: fm.M, M2: fm.M },
          grade,
          inp.method,
          maxDeflM
        );
        if (chk.dc > bestDC || bestDC < 0 || (!chk.pass && bestChk.pass)) {
          bestDC = chk.dc;
          govCombo = c;
          govP = fm.P;
          govM = fm.M;
          bestChk = chk;
        }
      });

    if (bestDC > maxDC) maxDC = bestDC;
    return {
      ...ei.m,
      sec: ei.sec,
      P: govP,
      M: govM,
      govCombo,
      chk: bestChk,
      dc: bestDC,
      pass: bestChk.pass,
      byCase: memByCase[idx],
    };
  });

  return {
    combos,
    displayCases,
    grade,
    stability,
    memberResults,
    dispByCase,
    reactByCase,
    maxDC,
    weightOne,
    weightTotal: weightOne * inp.nBays,
    deflCm,
    deflAllowCm,
    deflPass: deflCm <= deflAllowCm,
  };
}

/**
 * Export 2D Truss bay reactions (expanded across `nBays` along Y at `spacing`)
 * in `buildsmart.roof-reactions.v1` JSON contract for RC-FloorFEM import.
 */
export function exportTrussReactionsV1(
  model: TrussModel,
  result: TrussAnalysisResult,
  version = '0.2.0'
): RoofReactionsV1 {
  const { inp } = model;
  const strengthCombos = result.combos.filter((c) => c.isStrength);
  const toAction = (r: { Rx: number; Rz: number }): ForceAction3D => ({
    fxKgf: Number((-r.Rx).toFixed(2)),
    fyKgf: 0,
    fzDownKgf: Number(r.Rz.toFixed(2)),
  });

  const supports: SupportReactionExport[] = [];
  let totalServiceDownKgf = 0;

  for (let bay = 0; bay < inp.nBays; bay++) {
    const y = Number((bay * inp.spacing).toFixed(4));
    (['left', 'right'] as const).forEach((side) => {
      const x = side === 'left' ? 0 : inp.span;
      const dl = toAction(result.reactByCase['DL'][side]);
      const lr = toAction(result.reactByCase['Lr'][side]);
      const wp = toAction(result.reactByCase['Wp'][side]);
      const wm = toAction(result.reactByCase['Wm'][side]);
      const sls = toAction(result.reactByCase['SLS'][side]);

      let maxDown = -Infinity;
      let maxUplift = Infinity;
      let maxHoriz = 0;
      strengthCombos.forEach((c) => {
        const act = toAction(result.reactByCase[c.id][side]);
        if (act.fzDownKgf > maxDown) maxDown = act.fzDownKgf;
        if (act.fzDownKgf < maxUplift) maxUplift = act.fzDownKgf;
        if (Math.abs(act.fxKgf) > maxHoriz) maxHoriz = Math.abs(act.fxKgf);
      });

      totalServiceDownKgf += sls.fzDownKgf;
      const idx = supports.length + 1;
      supports.push({
        id: `T${bay + 1}_${side === 'left' ? 'L' : 'R'}`,
        label: `C${idx}`,
        x,
        y,
        z: 0,
        unfactored: { DL: dl, Lr: lr, Wp: wp, Wm: wm },
        envelope: {
          serviceDownKgf: sls.fzDownKgf,
          maxFactoredDownKgf: Number(maxDown.toFixed(2)),
          maxFactoredUpliftKgf: Number(maxUplift.toFixed(2)),
          maxHorizontalKgf: Number(maxHoriz.toFixed(2)),
        },
      });
    });
  }

  return {
    schema: 'buildsmart.roof-reactions.v1',
    exportedAt: new Date().toISOString(),
    sourceApp: 'go-steelroof-truss-3d-fem',
    sourceVersion: version,
    module: 'truss',
    projectName: inp.projectName || `${inp.type.toUpperCase()} Truss ${inp.span}m x ${inp.nBays} bays`,
    designStandard: {
      method: inp.method,
      loadCode: inp.loadCode,
      steelGrade: inp.steelGrade,
    },
    units: { length: 'm', force: 'kgf' },
    planBounds: {
      minX: 0,
      minY: 0,
      maxX: inp.span,
      maxY: Number(((inp.nBays - 1) * inp.spacing).toFixed(4)),
    },
    supports,
    totals: {
      totalSteelWeightKg: Number(result.weightTotal.toFixed(2)),
      totalServiceDownKgf: Number(totalServiceDownKgf.toFixed(2)),
      supportCount: supports.length,
    },
  };
}

export function computeTrussRecommendations(
  model: TrussModel,
  result: TrussAnalysisResult,
  prefFamily: 'ALL' | SectionType = 'ALL'
): TrussGroupRecommendation[] {
  const candidates = SECTIONS.filter(
    (s) => !s.isColdFormed && (prefFamily === 'ALL' || s.type === prefFamily)
  ).sort((a, b) => a.w - b.w);

  const groups: TrussMemberGroup[] = ['tc', 'bc', 'vt', 'dg'];
  const recs: TrussGroupRecommendation[] = [];

  groups.forEach((g) => {
    const grpMems = result.memberResults.filter((m) => m.group === g);
    if (grpMems.length === 0) return;

    const curSec = SEC_MAP[model.inp.sections[g]] || grpMems[0].sec;
    const worst = grpMems.reduce((b, m) => (m.dc > b.dc ? m : b), grpMems[0]);
    const allPass = grpMems.every((m) => m.pass);
    const status: 'fail' | 'over' | 'optimal' = !allPass
      ? 'fail'
      : worst.dc < 0.38
      ? 'over'
      : 'optimal';

    let bestSec = curSec;
    let bestDC = worst.dc;
    let found = false;

    for (const cand of candidates) {
      let ok = true;
      let worstCandDC = 0;
      for (const m of grpMems) {
        for (const c of result.combos.filter((x) => x.isStrength)) {
          const fm = m.byCase[c.id];
          const chk = checkAISC360(
            { group: m.group, L: m.L, isOverhang: m.isOH, unbracedLbM: m.L },
            cand,
            { Pu: fm.P, Mux: fm.M, Muy: 0, Vu: 0, M1: fm.M, M2: fm.M },
            result.grade,
            model.inp.method,
            0
          );
          if (!chk.pass || chk.dc > 0.9) {
            ok = false;
            break;
          }
          if (chk.dc > worstCandDC) worstCandDC = chk.dc;
        }
        if (!ok) break;
      }
      if (ok) {
        bestSec = cand;
        bestDC = worstCandDC;
        found = true;
        break;
      }
    }
    if (!found && candidates.length > 0) {
      bestSec = candidates[candidates.length - 1];
    }

    const grpLenTotal = grpMems.reduce((s, m) => s + m.L, 0) * model.inp.nBays;
    recs.push({
      group: g,
      curSec,
      bestSec,
      worstDC: worst.dc,
      bestDC,
      status,
      diffKg: grpLenTotal * (bestSec.w - curSec.w),
    });
  });

  return recs;
}

export function autoOptimizeTrussSections(
  inp: TrussInputs,
  prefFamily: 'ALL' | SectionType = 'ALL'
): { nextSections: TrussInputs['sections']; changedGroups: string[]; maxDC: number } {
  const nextSections = { ...inp.sections };
  const changed = new Set<string>();
  let lastRes: TrussAnalysisResult | null = null;

  for (let pass = 0; pass < 2; pass++) {
    const model = buildTrussModel({ ...inp, sections: nextSections });
    const res = solve2DTruss(model);
    lastRes = res;
    const recs = computeTrussRecommendations(model, res, prefFamily);
    let anyChange = false;
    recs.forEach((r) => {
      if (r.bestSec.id !== nextSections[r.group]) {
        nextSections[r.group] = r.bestSec.id;
        changed.add(r.group);
        anyChange = true;
      }
    });
    if (!anyChange) break;
  }

  if (changed.size > 0) {
    lastRes = solve2DTruss(buildTrussModel({ ...inp, sections: nextSections }));
  }

  return {
    nextSections,
    changedGroups: Array.from(changed),
    maxDC: lastRes?.maxDC ?? 0,
  };
}
