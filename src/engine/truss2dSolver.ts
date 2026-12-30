import type {
  LoadCombination,
  SecondaryLine,
  SecondaryResult,
  SteelSection,
  SystemGroup,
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
import { netCoefficient, TRUSS_WIND_CASES, UNIFORM_PRESSURE, UNIFORM_SUCTION } from './wind';
import { LINE } from './memberLines';
import { hasSecondary, lineShares, secondaryInputs, secondaryPanels, widestGap } from './secondaryTruss';
import { SEC_MAP, SECTIONS, STEEL_GRADES } from './sections';
import { hasBracing, hasPurlins, solveSystem, systemCases, systemDead, tieLoad, tiePanels, uprightGap } from './trussSystem';
import { APP_VERSION } from '../version';

const TRUSS_CODE: Record<TrussMemberGroup, string> = {
  tc: 'TC',
  bc: 'BC',
  vt: 'VT',
  dg: 'DG',
};

/** A truss shallower than this over the support has no room for webs past it (m) */
export const MIN_END_DEPTH = 0.3;

/** Panels asked for past a support. Secondary trusses need the chord points between the supports, so the two do not mix. */
export const cantileverPanels = (inp: TrussInputs, side: 'left' | 'right'): number =>
  inp.cantilever && !hasSecondary(inp) ? Math.max(0, Math.round(inp.cantilever[side])) : 0;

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

  const memKeys = new Set<string>();
  const addMem = (n1: number, n2: number, group: TrussMemberGroup, tribH = 0, isOH = false) => {
    const key = n1 < n2 ? `${n1}_${n2}` : `${n2}_${n1}`;
    if (memKeys.has(key)) return;
    const a = nodes[n1];
    const b = nodes[n2];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.05) return;
    memKeys.add(key);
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
  if (type === 'fink' && half >= 3 && rise > 0) {
    addMem(topIds[half - 1], botIds[half], 'dg');
    addMem(topIds[half + 1], botIds[half], 'dg');
  }
  // Panels past the supports: the top chord keeps its slope, the bottom chord rises or falls to half the depth at the tip
  const out: TrussModel['out'] = { left: { top: [], bot: [] }, right: { top: [], bot: [] } };
  (['left', 'right'] as const).forEach((side) => {
    const n = cantileverPanels(inp, side);
    const [end, inner, dir] = side === 'left' ? [0, 1, -1] : [N, N - 1, 1];
    const depth = nodes[topIds[end]].z - nodes[botIds[end]].z;
    if (!n || depth < MIN_END_DEPTH - 1e-6) return;
    const w = inp.cantilever!.width;
    const slope = (nodes[topIds[end]].z - nodes[topIds[inner]].z) / dx;
    const tipZ = nodes[topIds[end]].z + slope * n * w - depth / 2;
    let [t0, b0] = [topIds[end], botIds[end]];
    for (let j = 1; j <= n; j++) {
      const x = nodes[botIds[end]].x + dir * j * w;
      const t = addNode(x, nodes[topIds[end]].z + slope * j * w, 'top');
      const b = addNode(x, nodes[botIds[end]].z + ((tipZ - nodes[botIds[end]].z) * j) / n, 'bot');
      addMem(...(dir < 0 ? [t, t0] : [t0, t]) as [number, number], 'tc', w);
      addMem(...(dir < 0 ? [b, b0] : [b0, b]) as [number, number], 'bc');
      addMem(b, t, 'vt');
      // Webs that work in tension under gravity, except where the type of truss is known for the other pattern
      const down = type === 'howe' ? false : type === 'warren' || type === 'fink' || type === 'scissors' ? j % 2 === 1 : true;
      if (down) addMem(t0, b, 'dg');
      else addMem(b0, t, 'dg');
      out[side].top.push(t);
      out[side].bot.push(b);
      [t0, b0] = [t, b];
    }
  });
  if (oh > 0.05) {
    const [endL, endR] = [out.left.top.at(-1) ?? topIds[0], out.right.top.at(-1) ?? topIds[N]];
    const slopeL = (nodes[topIds[1]].z - nodes[topIds[0]].z) / dx;
    const slopeR = (nodes[topIds[N]].z - nodes[topIds[N - 1]].z) / dx;
    const ohL = addNode(nodes[endL].x - oh, nodes[endL].z - slopeL * oh, 'top', null);
    const ohR = addNode(nodes[endR].x + oh, nodes[endR].z + slopeR * oh, 'top', null);
    addMem(ohL, endL, 'tc', oh, true);
    addMem(endR, ohR, 'tc', oh, true);
  }

  return { inp, nodes, members, botIds, topIds, out, supLeftId: botIds[0], supRightId: botIds[N] };
}

/** Panel points of a chord from the left tip to the right one */
export const chordPoints = (model: TrussModel, chord: 'top' | 'bot') =>
  [...[...model.out.left[chord]].reverse(), ...(chord === 'top' ? model.topIds : model.botIds), ...model.out.right[chord]];

function gaussSolve(A: number[][], b: number[]): { x: number[]; singularCount: number } {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  let singularCount = 0;
  // Pivots are compared with the matrix scale: an absolute tolerance misses mechanisms because EA/L is ~1e7
  let scale = 0;
  for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(A[i][i]));
  const tol = Math.max(scale * 1e-11, 1e-12);

  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    }
    if (Math.abs(M[piv][i]) < tol) {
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
  // A mechanism has no meaningful displacement: return zeros and let the caller report instability
  if (singularCount > 0) return { x: new Array(n).fill(0), singularCount };
  return { x: M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0)), singularCount };
}

/**
 * Verified 2D Truss & Frame Solver
 * Fixes over prototype:
 * 1. Frame mode includes true Fixed-End Moments (±w*L^2/12) on Top Chords.
 * 2. Wind pressure (+W / -W) acts NORMAL to sloped top chords (generating horizontal wind force).
 * 3. In pin-jointed mode the eave overhang is a cantilever tail of the first top chord panel (it cannot be a pinned bar).
 *    Its load goes to the heel, and its root moment to the end panel as a force couple, so equilibrium is exact.
 * 4. Explicit StabilityReport instead of silently swallowing singular matrices.
 */
/**
 * Out-of-plane buckling length. Purlins brace the top chord at every panel point, or secondary trusses do where they
 * stand; nothing but the lateral braces
 * the engineer specifies holds the bottom chord, which goes into compression under wind uplift.
 */
export function lateralLength(m: Pick<TrussMember, 'group' | 'L' | 'isOH'>, inp: TrussInputs, past = 0): number {
  if (m.group === 'tc' && !m.isOH && hasSecondary(inp)) return m.L * widestGap(inp);
  if (m.group !== 'bc' || m.isOH) return m.L;
  if (past) return Math.max(m.L, Math.min(inp.bcBraceM || Infinity, past));
  if (uprightGap(inp)) return m.L * uprightGap(inp);
  const brace = inp.bcBraceM && inp.bcBraceM > 0 ? inp.bcBraceM : inp.span;
  return Math.max(m.L, Math.min(brace, inp.span));
}

/** Length of the panels past the support that a bottom chord member belongs to, 0 for one between the supports.
    Their chord is in compression under gravity; it is held at the column and by the strut along the tips. */
export function pastSupport({ nodes, inp, out }: TrussModel, m: Pick<TrussMember, 'n1' | 'n2'>): number {
  const x = (nodes[m.n1].x + nodes[m.n2].x) / 2;
  const side = x < 0 ? 'left' : x > inp.span ? 'right' : null;
  return side ? out[side].bot.length * (inp.cantilever?.width ?? 0) : 0;
}

/** Mean roof height above ground over the building dimension along the wind */
export function trussHOverL({ nodes, inp }: TrussModel): (dir: readonly number[]) => number {
  const top = Math.max(...nodes.map((n) => n.z));
  return (dir) => ((inp.eaveH ?? 4) + top / 2) / Math.max(1, dir[0] !== 0 ? inp.span : inp.spacing * Math.max(1, inp.nBays - 1));
}

/** Forces of one line of secondary trusses on one main truss for each unit case (kgf) */
type LineForce = Record<string, { fx: number; fz: number }>;

/** Analyses every line of secondary trusses under its own share of the roof */
function solveSecondary(main: TrussModel, forces: LineForce[]): SecondaryResult | undefined {
  const { inp, nodes, topIds } = main;
  if (!hasSecondary(inp)) return undefined;
  const model = buildTrussModel(secondaryInputs(inp));
  model.members.forEach((m) => (m.id = `S-${m.id}`));
  const lines = secondaryPanels(inp.panels, inp.secondary.every).map((panel, i): SecondaryLine => {
    const q = Object.fromEntries(Object.entries(forces[i]).map(([id, f]) => [id, f.fz / inp.spacing]));
    const { x, z } = nodes[topIds[panel]];
    return { panel, x, z, q, result: solve2DTruss(model, q) };
  });
  const gov = lines.reduce((g, l, i) => (l.result.maxDC > lines[g].result.maxDC ? i : g), 0);
  const count = lines.length * (inp.nBays - 1);
  return {
    model, lines, gov, count, weightTotal: count * lines[0].result.weightOne,
    maxDC: lines[gov].result.maxDC, allPass: lines.every((l) => l.result.allPass),
  };
}

/** `lineLoad` replaces the roof on the top chord: vertical load per metre of each unit case, upwards positive */
export function solve2DTruss(model: TrussModel, lineLoad?: Record<string, number>, onChecks?: () => void): TrussAnalysisResult {
  const { nodes, members, inp } = model;
  const grade = STEEL_GRADES[inp.steelGrade] || STEEL_GRADES.SS400;
  const windCases = inp.windByFace === false ? [] : TRUSS_WIND_CASES;
  const combos = getLoadCombinations(inp.method, inp.loadCode, windCases);
  const displayCases = getDisplayCases(combos, windCases);
  const hOverL = trussHOverL(model);
  const isFrame = inp.modelMode === 'frame';
  const dpn = isFrame ? 3 : 2;
  const nDOF = nodes.length * dpn;
  const E_kgm2 = grade.E * 1e4;

  const fixed = new Uint8Array(nDOF);
  fixed[model.supLeftId * dpn] = 1;
  fixed[model.supLeftId * dpn + 1] = 1;
  if (inp.support === 'pin-pin') fixed[model.supRightId * dpn] = 1;
  fixed[model.supRightId * dpn + 1] = 1;

  const unitLoads: Record<string, Float64Array> = Object.fromEntries(
    ['DL', 'Lr', 'Wp', 'Wm', ...windCases.map((c) => c.id)].map((id) => [id, new Float64Array(nDOF)])
  );
  const unitFactors = (lc: LoadCombination): Array<[string, number]> => [
    ['DL', lc.D], ['Lr', lc.Lr], [lc.wind ?? (lc.W >= 0 ? 'Wp' : 'Wm'), Math.abs(lc.W)],
  ];

  const [allTop, allBot] = [chordPoints(model, 'top'), chordPoints(model, 'bot')];
  const [endL, endR] = [allTop[0], allTop[allTop.length - 1]];
  const isTail = (m: TrussMember) => !isFrame && m.isOH;
  const tailNodes = new Set<number>();
  if (!isFrame) {
    members.filter((m) => m.isOH).forEach((m) => {
      const tip = m.n1 === endL || m.n1 === endR ? m.n2 : m.n1;
      tailNodes.add(tip);
      fixed[tip * dpn] = 1;
      fixed[tip * dpn + 1] = 1;
    });
  }

  // Track distributed transverse load on each top chord for exact Fixed-End Moments in Frame mode
  const memberDistNormal: Array<Record<string, number>> = members.map(() => ({}));
  // Where secondary trusses carry the roof, its load reaches this truss at their panel points only
  const carriers = !lineLoad && hasSecondary(inp) ? secondaryPanels(inp.panels, inp.secondary.every).map((i) => model.topIds[i]) : null;
  const roofing = lineLoad ? 0 : inp.dlRoof + inp.dlCeil + systemDead(model);
  const lineForces: LineForce[] = (carriers ?? []).map(() => Object.fromEntries(Object.keys(unitLoads).map((id) => [id, { fx: 0, fz: 0 }])));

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
      const dl = roofing * sArea;
      const lr = inp.ll * area;
      // Outward normal force of each wind case, positive away from the roof
      const windOut: Array<[string, number]> = [
        ['Wp', -inp.wl * UNIFORM_PRESSURE * sArea],
        ['Wm', inp.wl * UNIFORM_SUCTION * sArea],
        ...windCases.map((k): [string, number] => [k.id, -inp.wl * sArea * netCoefficient([nx, 0, nz], k, hOverL(k.dir))]),
      ];

      // Resultants of this panel in global X and Z, wind normal to the roof
      const loads: Array<[id: string, fx: number, fz: number]> = lineLoad
        ? Object.entries(lineLoad).map(([id, q]) => [id, 0, q * m.L])
        : [['DL', 0, -dl], ['Lr', 0, -lr], ...windOut.map(([id, w]): [string, number, number] => [id, w * nx, w * nz])];
      if (carriers) {
        lineShares(carriers.map((n) => nodes[n].x), (a.x + b.x) / 2).forEach(([i, r]) => loads.forEach(([id, fx, fz]) => {
          lineForces[i][id].fx += r * fx;
          lineForces[i][id].fz += r * fz;
        }));
        memberDistNormal[idx] = { DL: -(sw / m.L) * Math.abs(c) };
      } else {
        loads.forEach(([id, fx, fz]) => [m.n1, m.n2].forEach((n) => {
          unitLoads[id][n * dpn] += fx / 2;
          unitLoads[id][n * dpn + 1] += fz / 2;
        }));
        // Uniform normal load q_n (kg/m) for frame fixed-end moments
        memberDistNormal[idx] = Object.fromEntries(loads.map(([id, fx, fz]) => [id, (fx * nx + fz * nz) / m.L]));
        memberDistNormal[idx].DL -= (sw / m.L) * Math.abs(c);
      }

      if (isFrame) {
        const addFEM = (vec: Float64Array, qn: number) => {
          const fem = (qn * m.L * m.L) / 12;
          // Equivalent nodal moments: +fem at start, -fem at end
          vec[m.n1 * dpn + 2] += fem;
          vec[m.n2 * dpn + 2] -= fem;
        };
        Object.entries(memberDistNormal[idx]).forEach(([id, q]) => addFEM(unitLoads[id], q));
      }
    }
  });

  // A main truss carries half a secondary truss from each side
  const secondary = solveSecondary(model, lineForces);
  carriers?.forEach((n, i) => {
    Object.entries(lineForces[i]).forEach(([id, f]) => {
      unitLoads[id][n * dpn] += f.fx;
      unitLoads[id][n * dpn + 1] += f.fz;
    });
    unitLoads.DL[n * dpn + 1] -= secondary!.lines[i].result.weightOne;
  });

  tiePanels(inp).forEach((i) => (unitLoads.DL[model.botIds[i] * dpn + 1] -= tieLoad(inp)));

  if (inp.ptTop > 0) {
    allTop.forEach((nid, i) => {
      if (i > 0 && i < allTop.length - 1) unitLoads.DL[nid * dpn + 1] -= inp.ptTop;
    });
  }
  if (inp.ptBot > 0) {
    allBot.forEach((nid, i) => {
      if (i > 0 && i < allBot.length - 1) unitLoads.DL[nid * dpn + 1] -= inp.ptBot;
    });
  }

  // Move overhang tip loads to the heel and turn their moment into a couple across the adjoining top chord panel
  if (!isFrame) {
    tailNodes.forEach((tip) => {
      const left = nodes[tip].x < nodes[endL].x;
      const root = left ? endL : endR;
      const inner = left ? allTop[1] : allTop[allTop.length - 2];
      const ax = nodes[tip].x - nodes[root].x;
      const az = nodes[tip].z - nodes[root].z;
      const bx = nodes[inner].x - nodes[root].x;
      const bz = nodes[inner].z - nodes[root].z;
      const b2 = bx * bx + bz * bz;
      Object.keys(unitLoads).forEach((k) => {
        const v = unitLoads[k];
        const fx = v[tip * dpn];
        const fz = v[tip * dpn + 1];
        const moment = ax * fz - az * fx;
        // Force at `inner` perpendicular to the panel giving the same moment about the root
        const px = (-bz * moment) / b2;
        const pz = (bx * moment) / b2;
        v[inner * dpn] += px;
        v[inner * dpn + 1] += pz;
        v[root * dpn] += fx - px;
        v[root * dpn + 1] += fz - pz;
        v[tip * dpn] = 0;
        v[tip * dpn + 1] = 0;
      });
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
      if (!isTail(m)) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K[map[i]][map[j]] += kG[i][j];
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
  const lineByCase: TrussAnalysisResult['lineByCase'] = {};
  const appliedByCase: TrussAnalysisResult['appliedByCase'] = {};
  const memByCase: Array<Record<string, { P: number; M: number; V: number }>> = elemInfo.map(() => ({}));

  // One solution per unit case; every combination is a sum of them
  const unitX: Record<string, Float64Array> = {};
  Object.entries(unitLoads).forEach(([id, F]) => {
    const solved = gaussSolve(Kf, freeIdx.map((i) => F[i]));
    if (solved.singularCount > maxSingular) maxSingular = solved.singularCount;
    unitX[id] = Float64Array.from(solved.x);
  });

  displayCases.forEach((lc) => {
    const parts = unitFactors(lc);
    const F = new Float64Array(nDOF);
    const x = new Float64Array(freeIdx.length);
    parts.forEach(([id, f]) => {
      for (let i = 0; i < nDOF; i++) F[i] += f * unitLoads[id][i];
      for (let i = 0; i < x.length; i++) x[i] += f * unitX[id][i];
    });
    const dAll = new Float64Array(nDOF);
    freeIdx.forEach((gi, i) => {
      dAll[gi] = x[i];
    });
    // Tail tips follow the rotation of the adjoining panel (display only)
    tailNodes.forEach((tip) => {
      const left = nodes[tip].x < nodes[endL].x;
      const root = left ? endL : endR;
      const inner = left ? allTop[1] : allTop[allTop.length - 2];
      const ratio = (nodes[tip].x - nodes[root].x) / (nodes[inner].x - nodes[root].x);
      for (let k = 0; k < 2; k++) {
        dAll[tip * dpn + k] = dAll[root * dpn + k] + ratio * (dAll[inner * dpn + k] - dAll[root * dpn + k]);
      }
    });
    dispByCase[lc.id] = dAll;
    const line = new Float64Array(members.length * LINE);
    lineByCase[lc.id] = line;
    let Fx = 0;
    let Fz = 0;
    nodes.forEach((_, n) => {
      Fx += F[n * dpn];
      Fz += F[n * dpn + 1];
    });
    appliedByCase[lc.id] = { Fx, Fz };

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
      let P = isTail(m) ? 0 : EA_L * ((u2 - u1) * c + (w2 - w1) * s);
      let M = 0;
      let V = 0;
      const qnComb = (i: number) => parts.reduce((sum, [id, f]) => sum + f * (memberDistNormal[i][id] ?? 0), 0);
      if (isFrame && kLoc && T) {
        const dg = [u1, w1, dAll[m.n1 * dpn + 2], u2, w2, dAll[m.n2 * dpn + 2]];
        const dl = T.map((row) => row.reduce((sum, v, k) => sum + v * dg[k], 0));
        const fl = kLoc.map((row) => row.reduce((sum, v, k) => sum + v * dl[k], 0));
        const qn = qnComb(idx);
        const fem = (qn * m.L * m.L) / 12;
        const mStart = fl[2] - fem;
        const mEnd = fl[5] + fem;
        const mMid = Math.abs((mStart - mEnd) / 2 + (qn * m.L * m.L) / 8);
        M = Math.max(Math.abs(mStart), Math.abs(mEnd), mMid);
        V = Math.max(Math.abs(fl[1] - (qn * m.L) / 2), Math.abs(fl[4] - (qn * m.L) / 2));
        line.set([0, 0, fl[1] - (qn * m.L) / 2, qn, -mStart], idx * LINE);
      }
      if (isTail(m)) {
        M = Math.abs((qnComb(idx) * m.L * m.L) / 2);
        const tipIsN2 = tailNodes.has(m.n2);
        const dn = memberDistNormal[idx];
        V = Math.abs(qnComb(idx) * m.L);
        const vertical = (((dn.DL ?? 0) * lc.D + (dn.Lr ?? 0) * lc.Lr) * m.L) / Math.max(1e-6, Math.abs(c));
        P = vertical * (tipIsN2 ? s : -s);
        const q = qnComb(idx);
        line.set(tipIsN2 ? [0, 0, -q * m.L, q, (q * m.L * m.L) / 2] : [0, 0, 0, q, 0], idx * LINE);
      } else if (!isFrame && m.group === 'tc') {
        // End panel also carries the root moment of the overhang tail
        members.forEach((t, ti) => {
          if (!isTail(t)) return;
          const root = tailNodes.has(t.n1) ? t.n2 : t.n1;
          if (m.n1 !== root && m.n2 !== root) return;
          const Mr = (qnComb(ti) * t.L * t.L) / 2;
          M = Math.max(M, Math.abs(Mr));
          line.set(m.n1 === root ? [0, 0, -Mr / m.L, 0, Mr] : [0, 0, Mr / m.L, 0, 0], idx * LINE);
        });
      }
      line[idx * LINE] = P;
      memByCase[idx][lc.id] = { P, M, V };
    });
  });

  const stability: StabilityReport = {
    isStable: maxSingular === 0,
    singularDofCount: maxSingular,
    minPivotRatio: maxSingular === 0 ? 1 : 0,
    warnings: maxSingular > 0 ? [
            `โครงถักเป็นกลไก (Mechanism) ${maxSingular} DOF ผลคำนวณใช้ไม่ได้${
              isFrame ? ' กรุณาตรวจรูปทรงและจุดรองรับ' : ' กรุณาเปลี่ยนเป็นโหมด Frame หรือเพิ่มชิ้นส่วนเอว'
            }`,
          ] : [],
    warningsEn: maxSingular > 0 ? [
            `The truss is a mechanism (${maxSingular} DOF), so the results cannot be used. ${isFrame ? 'Check its shape and supports' : 'Switch to Frame mode or add web members'}`,
          ] : [],
  };

  const slsDisp = dispByCase['SLS'] || dispByCase[combos[0].id];
  // Between the supports L/240; a cantilever counts with twice its length. The one closest to its limit is reported.
  let [maxDeflM, deflSpanM] = [0, inp.span];
  nodes.forEach((nd) => {
    const side = nd.x < 0 ? 'left' : nd.x > inp.span ? 'right' : null;
    const span = side && model.out[side].top.length ? 2 * (side === 'left' ? -nd.x : nd.x - inp.span) : inp.span;
    const d = Math.abs(slsDisp[nd.id * dpn + 1]);
    if (d / span > maxDeflM / deflSpanM) [maxDeflM, deflSpanM] = [d, span];
  });
  const deflAllowCm = (deflSpanM * 100) / 240;
  const deflCm = maxDeflM * 100;

  let maxDC = 0;
  let weightOne = 0;
  onChecks?.();
  const memberResults: TrussMemberResult[] = elemInfo.map((ei, idx) => {
    weightOne += ei.sec.w * ei.m.L;
    let govP = 0;
    let govM = 0;
    let govV = 0;
    let govCombo = combos[0];
    let bestDC = -1;
    let bestChk = checkAISC360(
      { group: ei.m.group, L: ei.m.L, isOverhang: ei.m.isOH, unbracedLbM: lateralLength(ei.m, inp, pastSupport(model, ei.m)), deflSpanM, deflRatio: 240 },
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
          { group: ei.m.group, L: ei.m.L, isOverhang: ei.m.isOH, unbracedLbM: lateralLength(ei.m, inp, pastSupport(model, ei.m)), deflSpanM, deflRatio: 240 },
          ei.sec,
          { Pu: fm.P, Mux: fm.M, Muy: 0, Vu: fm.V, M1: fm.M, M2: fm.M },
          grade,
          inp.method,
          maxDeflM
        );
        if (chk.dc > maxDC) maxDC = chk.dc;
        if (bestDC < 0 || (!chk.pass && bestChk.pass) || (chk.pass === bestChk.pass && chk.dc > bestDC)) {
          bestDC = chk.dc;
          govCombo = c;
          govP = fm.P;
          govM = fm.M;
          govV = fm.V;
          bestChk = chk;
        }
      });

    return {
      ...ei.m,
      sec: ei.sec,
      P: govP,
      M: govM,
      V: govV,
      govCombo,
      chk: bestChk,
      dc: bestDC,
      pass: bestChk.pass,
      byCase: memByCase[idx],
    };
  });

  const deflPass = deflCm <= deflAllowCm;
  const system = lineLoad ? undefined : solveSystem(model, { members: memberResults, combos, grade, hOverL });
  return {
    combos,
    displayCases,
    grade,
    stability,
    memberResults,
    dispByCase,
    reactByCase,
    lineByCase,
    appliedByCase,
    maxDC: Math.max(maxDC, secondary?.maxDC ?? 0, system?.maxDC ?? 0),
    allPass: stability.isStable && deflPass && memberResults.every((m) => m.pass) && (secondary?.allPass ?? true) && (system?.allPass ?? true),
    weightOne,
    weightTotal: weightOne * inp.nBays + (secondary?.weightTotal ?? 0) + (system?.weightTotal ?? 0),
    deflCm,
    deflAllowCm,
    deflPass,
    ...(secondary && { secondary }),
    ...(system && { system }),
  };
}

/**
 * Export 2D Truss bay reactions (expanded across `nBays` along Y at `spacing`)
 * in `buildsmart.roof-reactions.v1` JSON contract for RC-FloorFEM import.
 */
export function exportTrussReactionsV1(
  model: TrussModel,
  result: TrussAnalysisResult,
  version = APP_VERSION
): RoofReactionsV1 {
  const { inp } = model;
  const strengthCombos = result.combos.filter((c) => c.isStrength);
  const toAction = (r: { Rx: number; Rz: number }): ForceAction3D => ({
    fxKgf: Number((-r.Rx).toFixed(2)),
    fyKgf: 0,
    fzDownKgf: Number(r.Rz.toFixed(2)),
  });

  const supports: SupportReactionExport[] = [];
  const directional = result.displayCases.filter((c) => c.wind === c.id).map((c) => c.id);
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
        restraint: side === 'right' && inp.support === 'pin-roller' ? 'rollerX' : 'pin',
        unfactored: { DL: dl, Lr: lr, Wp: wp, Wm: wm, ...(directional.length && { windCases: Object.fromEntries(directional.map((c) => [c, toAction(result.reactByCase[c][side])])) }) },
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

/** Sections of the shape in use come first, so that box webs do not turn into channels on box chords */
const sameShapeFirst = (list: readonly SteelSection[], now: SteelSection) => {
  const same = (s: SteelSection) => s.type === now.type && !!s.isColdFormed === !!now.isColdFormed;
  return [...list.filter(same), ...list.filter((s) => !same(s))];
};

/** Lightest section for each group of the main trusses and of the secondary ones, from the forces already found */
export function computeTrussRecommendations(
  model: TrussModel,
  result: TrussAnalysisResult,
  prefFamily: 'ALL' | SectionType = 'ALL'
): TrussGroupRecommendation[] {
  const candidates = SECTIONS.filter(
    (s) => !s.isColdFormed && (prefFamily === 'ALL' || s.type === prefFamily)
  ).sort((a, b) => a.w - b.w);
  const strength = result.combos.filter((c) => c.isStrength);

  /** `copies` trusses of `inp` are built; `sets` holds the results of one truss for each loading */
  const recommend = (own: TrussModel, sets: TrussMemberResult[][], copies: number, secondary: boolean) =>
    (['tc', 'bc', 'vt', 'dg'] as const).flatMap((g): TrussGroupRecommendation[] => {
      const { inp } = own;
      const past = (m: TrussMember) => pastSupport(own, m);
      const grpMems = sets.flat().filter((m) => m.group === g);
      if (grpMems.length === 0) return [];
      const curSec = SEC_MAP[inp.sections[g]] || grpMems[0].sec;
      const worst = grpMems.reduce((b, m) => (m.dc > b.dc ? m : b), grpMems[0]);
      const status = !grpMems.every((m) => m.pass) ? 'fail' : worst.dc < 0.38 ? 'over' : 'optimal';

      let worstCandDC = 0;
      const bestSec = sameShapeFirst(candidates, curSec).find((cand) => {
        worstCandDC = 0;
        return grpMems.every((m) => strength.every((c) => {
          const fm = m.byCase[c.id];
          const chk = checkAISC360(
            { group: m.group, L: m.L, isOverhang: m.isOH, unbracedLbM: lateralLength(m, inp, past(m)) },
            cand,
            { Pu: fm.P, Mux: fm.M, Muy: 0, Vu: fm.V, M1: fm.M, M2: fm.M },
            result.grade,
            inp.method,
            0
          );
          worstCandDC = Math.max(worstCandDC, chk.dc);
          return chk.pass && chk.dc <= 0.9;
        }));
      });
      const sec = bestSec ?? candidates[candidates.length - 1] ?? curSec;
      const length = sets[0].filter((m) => m.group === g).reduce((s, m) => s + m.L, 0) * copies;
      return [{
        group: g, ...(secondary && { secondary }), curSec, bestSec: sec, worstDC: worst.dc,
        bestDC: bestSec ? worstCandDC : worst.dc, status, diffKg: length * (sec.w - curSec.w),
      }];
    });

  const sub = result.secondary;
  const system = result.system && systemCases(model, { members: result.memberResults, combos: result.combos, grade: result.grade, hOverL: trussHOverL(model) });
  const between = (system?.cases ?? []).map((c, i): TrussGroupRecommendation => {
    const { sec: curSec, dc, pass } = result.system!.items[i];
    const fits = (s: SteelSection) => {
      const f = c.check(s);
      return f.pass && f.dc <= 0.9 && (f.chk?.deflPass ?? true);
    };
    const list = sameShapeFirst(c.candidates(), curSec);
    const best = list.find(fits) ?? list[list.length - 1] ?? curSec;
    return {
      group: c.group, curSec, bestSec: best, worstDC: dc, bestDC: c.check(best).dc, status: !pass ? 'fail' : dc < 0.38 ? 'over' : 'optimal',
      diffKg: c.parts.reduce((t, p) => t + p.L * p.count, 0) * (best.w - curSec.w),
    };
  });
  return [
    ...recommend(model, [result.memberResults], model.inp.nBays, false),
    ...(sub ? recommend(sub.model, sub.lines.map((l) => l.result.memberResults), sub.count, true) : []),
    ...between,
  ];
}

/** Fields of the purlins and bracing that hold the section of each group */
const SYSTEM_FIELD = {
  purlin: ['purlins', 'sec'], rafter: ['purlins', 'rafterSec'], sag: ['purlins', 'rod'], xb: ['bracing', 'dg'], xv: ['bracing', 'dg'], bst: ['bracing', 'strut'], btie: ['bracing', 'strut'],
} as const satisfies Record<SystemGroup, readonly ['purlins' | 'bracing', string]>;
const isSystem = (g: TrussMemberGroup | SystemGroup): g is SystemGroup => g in SYSTEM_FIELD;

export function autoOptimizeTrussSections(
  inp: TrussInputs,
  prefFamily: 'ALL' | SectionType = 'ALL'
): { next: TrussInputs; nextSections: TrussInputs['sections']; changedGroups: string[]; maxDC: number; allPass: boolean } {
  let next = inp;
  const changed = new Set<string>();
  let lastRes: TrussAnalysisResult | null = null;

  // Purlins and secondary trusses that change weight change the load on the main truss, so they take more rounds
  for (let pass = 0; pass < (hasSecondary(inp) || hasPurlins(inp) || hasBracing(inp) ? 4 : 2); pass++) {
    const model = buildTrussModel(next);
    lastRes = solve2DTruss(model);
    const before = next;
    const shared = new Map<string, SteelSection>();
    computeTrussRecommendations(model, lastRes, prefFamily).forEach((r) => {
      if (isSystem(r.group)) {
        // Members that share one section take the heavier choice
        const [part, field] = SYSTEM_FIELD[r.group];
        const old = shared.get(`${part}.${field}`);
        const best = old && old.w > r.bestSec.w ? old : r.bestSec;
        shared.set(`${part}.${field}`, best);
        const own = next[part] as unknown as Record<string, string>;
        if (own[field] === best.id) return;
        next = { ...next, [part]: { ...own, [field]: best.id } };
        changed.add(r.group);
        return;
      }
      const own = r.secondary ? next.secondary!.sections : next.sections;
      if (r.bestSec.id === own[r.group]) return;
      const sections = { ...own, [r.group]: r.bestSec.id };
      next = r.secondary ? { ...next, secondary: { ...next.secondary!, sections } } : { ...next, sections };
      changed.add(r.secondary ? `S-${r.group}` : r.group);
    });
    if (next === before) break;
  }
  if (changed.size > 0) lastRes = solve2DTruss(buildTrussModel(next));

  return { next, nextSections: next.sections, changedGroups: Array.from(changed), maxDC: lastRes?.maxDC ?? 0, allPass: lastRes?.allPass ?? false };
}
