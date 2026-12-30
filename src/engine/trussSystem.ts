import type {
  LoadCombination, MemberForces, SteelGrade, SteelSection, SystemGroup, SystemItem, SystemResult, TieCheck, TrussBracing, TrussInputs, TrussMember,
  TrussMemberResult, TrussModel, TrussPurlins,
} from '../types/steel';
import { checkAISC360 } from './aisc360';
import { evenPanels, hasSecondary, secondaryPanels } from './secondaryTruss';
import { sectionProps } from './sectionProps';
import { anySection, isRod, ROD_FU, RODS_ROUND, SECTIONS } from './sections';
import type { V3 } from './sectionOutline';
import { GCPI, GUST, netCoefficient, TRUSS_WIND_CASES, UNIFORM_PRESSURE, UNIFORM_SUCTION } from './wind';

/** What stands between the main trusses: purlins, sag rods, rafters over secondary trusses, and X-bracing. */

export const DEFAULT_PURLINS: TrussPurlins = { spacing: 1.2, sec: 'C-125x50x20x3.2', sagRods: 1, rod: 'RB12', uplift: 'lb', rafterSec: 'BOX-100x50x3.2' };
export const DEFAULT_BRACING: TrussBracing = { bays: 2, every: 2, dg: 'RB12', strut: 'PIPE-60.5x3.2', vertical: false, vertEvery: 2 };

/** Sections offered for each part, which are also the ones that automatic design picks from */
export const PURLIN_SECTIONS = SECTIONS.filter((s) => s.type === 'C' || s.type === 'Z' || s.type === 'BOX');
export const RAFTER_SECTIONS = SECTIONS.filter((s) => !s.isColdFormed && ['BOX', 'H', 'C', '2C'].includes(s.type));
export const STRUT_SECTIONS = SECTIONS.filter((s) => s.type === 'BOX' || s.type === 'PIPE');
export const BRACE_SECTIONS = SECTIONS.filter((s) => s.type === 'L');

type WithPurlins = TrussInputs & { purlins: TrussPurlins };
type WithBracing = TrussInputs & { bracing: TrussBracing };
export const hasPurlins = (inp: TrussInputs): inp is WithPurlins => !!inp.purlins && inp.nBays > 1;
export const hasBracing = (inp: TrussInputs): inp is WithBracing => !!inp.bracing && inp.nBays > 1;

/** Rafters are needed where secondary trusses, not the main ones, carry the purlins */
const rafterBays = (inp: TrussInputs) => (hasPurlins(inp) && hasSecondary(inp) ? evenPanels(inp.secondary.panels) : 0);
export const purlinSpan = (inp: TrussInputs) => inp.spacing / Math.max(1, rafterBays(inp));

export interface PurlinRow { x: number; z: number; nx: number; nz: number }

const unit = (model: TrussModel, m: TrussMember) => {
  const [a, b] = [model.nodes[m.n1], model.nodes[m.n2]];
  const flip = b.x < a.x;
  const [p, q] = flip ? [b, a] : [a, b];
  const [c, s] = [(q.x - p.x) / m.L, (q.z - p.z) / m.L];
  return { p, q, c, s, nx: -s, nz: c };
};
const roofPanels = (model: TrussModel) => model.members.filter((m) => m.group === 'tc').map((m) => ({ m, ...unit(model, m) })).sort((a, b) => a.p.x - b.p.x);
const gaps = (L: number, spacing: number) => Math.max(1, Math.ceil(L / spacing - 1e-6));

/** Purlin lines from the left eave to the right one. A ridge has one on each side. */
export function purlinRows(model: TrussModel): PurlinRow[] {
  const { inp } = model;
  if (!hasPurlins(inp)) return [];
  const panels = roofPanels(model);
  const rows: PurlinRow[] = [];
  panels.forEach(({ m, p, c, s, nx, nz }, i) => {
    const n = gaps(m.L, inp.purlins.spacing);
    const at = (d: number) => rows.push({ x: p.x + c * d, z: p.z + s * d, nx, nz });
    const ridge = (a?: { s: number }, b?: { s: number }) => !!a && !!b && a.s > 0 && b.s < 0 && a.s - b.s > 0.17;
    at(ridge(panels[i - 1], { s }) ? 0.08 : 0);
    for (let k = 1; k < n; k++) at((m.L * k) / n);
    if (ridge({ s }, panels[i + 1])) at(m.L - 0.08);
    else if (i === panels.length - 1) at(m.L);
  });
  return rows;
}

/** Weight of purlins, rafters and sag rods on each square metre of roof surface */
export function systemDead(model: TrussModel): number {
  const { inp } = model;
  if (!hasPurlins(inp)) return 0;
  const surface = roofPanels(model).reduce((t, { m }) => t + m.L, 0);
  const { sec, sagRods, rod, rafterSec } = inp.purlins;
  const w = (id: string) => anySection(id)?.w ?? 0;
  const n = rafterBays(inp);
  return (purlinRows(model).length * w(sec)) / surface + (n * w(rafterSec) + sagRods * Math.max(1, n) * w(rod)) / inp.spacing;
}

/** Bays with X-bracing, counted from 0 */
export function bracedBays(inp: WithBracing): number[] {
  const all = inp.nBays - 1;
  const n = Math.min(all, Math.max(1, Math.round(inp.bracing.bays)));
  return n === 1 ? [0] : [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (all - 1)) / (n - 1))))];
}

/** Panel points inside the span where a tie holds the bottom chord */
export const tiePanels = (inp: TrussInputs): number[] =>
  hasBracing(inp) && inp.bracing.vertical ? secondaryPanels(inp.panels, inp.bracing.vertEvery).slice(1, -1) : [];

/** Those of them with an upright X. Where the truss is shallower than 0.3 m the chord is next to the roof bracing. */
export const uprightPanels = ({ inp, nodes, topIds, botIds }: Pick<TrussModel, 'inp' | 'nodes' | 'topIds' | 'botIds'>): number[] =>
  tiePanels(inp).filter((i) => nodes[topIds[i]].z - nodes[botIds[i]].z > 0.3);

/** Most panels of the bottom chord between two points that the upright bracing or a support holds; 0 without it */
export function uprightGap(inp: TrussInputs): number {
  if (!hasBracing(inp) || !inp.bracing.vertical) return 0;
  const at = secondaryPanels(inp.panels, inp.bracing.vertEvery);
  return Math.max(...at.slice(1).map((v, i) => v - at[i]));
}

/** Tie load on every main truss at the panel points with upright bracing (kgf) */
export const tieLoad = (inp: TrussInputs) => (hasBracing(inp) && inp.bracing.vertical ? inp.spacing * (anySection(inp.bracing.strut)?.w ?? 0) : 0);

/** Strength of a bar in tension: threaded round bar AISC J3.7, angle D2 with U = 0.60 */
export function checkTie(sec: SteelSection, T: number, half: number, grade: SteelGrade, lrfd: boolean): TieCheck & { dc: number; pass: boolean } {
  const f = lrfd ? 0.75 : 0.5;
  if (isRod(sec.id)) {
    const cap = f * 0.75 * ROD_FU * sec.A;
    return { T, cap, Fy: sec.FyOvr ?? 2400, Fu: ROD_FU, dc: T / cap, pass: T <= cap };
  }
  const yieldCap = (lrfd ? 0.9 : 1 / 1.67) * grade.Fy * sec.A;
  const cap = f * grade.Fu * 0.6 * sec.A;
  const slender = (half * 100) / sectionProps(sec).rMin;
  const dc = T / Math.min(cap, yieldCap);
  return { T, yieldCap, cap, Fy: grade.Fy, Fu: grade.Fu, slender, dc, pass: dc <= 1 && slender <= 300 };
}

type Found = Omit<SystemItem, 'group' | 'sec' | 'parts'>;
const worse = (a: Found, b?: Found) => !b || (a.pass !== b.pass ? !a.pass : a.dc > b.dc);
const pick = (list: Found[]) => list.reduce<Found | undefined>((w, f) => (worse(f, w) ? f : w), undefined);

export interface SystemCase {
  group: SystemGroup;
  secId: string;
  parts: Array<{ L: number; count: number }>;
  check: (sec: SteelSection) => Found;
  candidates: () => SteelSection[];
}
export interface MainForces {
  members: Array<Pick<TrussMemberResult, 'group' | 'byCase' | 'isOH'>>;
  combos: LoadCombination[];
  grade: SteelGrade;
  hOverL: (dir: readonly number[]) => number;
}

/** Every kind of member with its loads, ready to be checked with any section */
export function systemCases(model: TrussModel, main: MainForces): { cases: SystemCase[]; eaveForce: number } {
  const { inp, nodes, topIds, botIds } = model;
  const { grade, hOverL } = main;
  const combos = main.combos.filter((c) => c.isStrength);
  const service = main.combos.find((c) => !c.isStrength) ?? combos[0];
  const lrfd = inp.method === 'LRFD';
  const E = grade.E * 1e4;
  const cases: SystemCase[] = [];
  const byWeight = (list: SteelSection[]) => [...list].sort((a, b) => a.w - b.w);
  const bays = inp.nBays - 1;

  /** Load per m² of slope: vertical, and outward along the normal */
  const area = (nx: number, nz: number, c: LoadCombination, extra: number) => {
    const k = c.wind ? TRUSS_WIND_CASES.find((w) => w.id === c.wind) : undefined;
    const wind = Math.abs(c.W) * inp.wl * (k ? -netCoefficient([nx, 0, nz], k, hOverL(k.dir)) : c.W >= 0 ? -UNIFORM_PRESSURE : UNIFORM_SUCTION);
    // The ceiling may hang from the bottom chord, so it does not hold a purlin down
    const dead = inp.dlRoof + (wind > 0 ? 0 : inp.dlCeil) + extra;
    return { down: c.D * dead + c.Lr * inp.ll * nz, wind };
  };

  if (hasPurlins(inp)) {
    const { purlins } = inp;
    const nR = rafterBays(inp);
    const span = purlinSpan(inp);
    const rows = purlinRows(model);
    const kinds = new Map<string, { nx: number; nz: number; s: number }>();
    const panels = roofPanels(model);
    panels.forEach(({ m, nx, nz }) => {
      const s = m.L / gaps(m.L, purlins.spacing);
      const key = nx.toFixed(4);
      if (s > (kinds.get(key)?.s ?? 0)) kinds.set(key, { nx, nz, s });
    });
    const rodsN = Math.min(2, Math.max(0, Math.round(purlins.sagRods)));

    cases.push({
      group: 'purlin', secId: purlins.sec, parts: [{ L: span, count: rows.length * bays * Math.max(1, nR) }],
      candidates: () => byWeight(PURLIN_SECTIONS),
      check: (sec) => pick([...kinds.values()].flatMap(({ nx, nz, s }) => {
        const line = (c: LoadCombination) => {
          const { down, wind } = area(nx, nz, c, sec.w / s);
          return { qn: (wind - down * nz) * s, qt: down * Math.abs(nx) * s };
        };
        const defl = Math.abs((5 * line(service).qn * span ** 4) / (384 * E * sec.Ix * 1e-8));
        return combos.map((gov): Found => {
          const { qn, qt } = line(gov);
          const M = (qn * span * span) / 8;
          const forces: MemberForces = {
            Pu: 0, Mux: Math.abs(M), Muy: qt * span * span * [1 / 8, 1 / 32, 1 / 90][rodsN], Vu: (Math.abs(qn) * span) / 2, M1: 0, M2: 0,
            Mpos: Math.max(0, -M), Mneg: Math.max(0, M), CbPos: 1, CbNeg: [1.14, 1.3, 1.01][rodsN], uplift: qn > 0,
          };
          const chk = checkAISC360({ group: 'purlin', L: span, designSpan: span, lbBottomM: span / (rodsN + 1), upliftByR: purlins.uplift === 'R' }, sec, forces, grade, inp.method, defl);
          return { L: span, gov, forces, chk, dc: chk.dc, pass: chk.pass && chk.deflPass, basis: { s, nx, nz, qn, qt, rows: rodsN } };
        });
      }))!,
    });

    const wp = anySection(purlins.sec)?.w ?? 0;
    if (rodsN) {
      const rowGaps = rows.slice(1).map((r, i) => Math.hypot(r.x - rows[i].x, r.z - rows[i].z)).filter((d) => d > 0.25);
      const lengths = new Map<string, { L: number; count: number }>();
      rowGaps.forEach((L) => {
        const old = lengths.get(L.toFixed(3));
        if (old) old.count += rodsN * bays * Math.max(1, nR);
        else lengths.set(L.toFixed(3), { L, count: rodsN * bays * Math.max(1, nR) });
      });
      const share = rodsN === 1 ? 5 / 8 : 11 / 30;
      const L = Math.max(...rowGaps);
      cases.push({
        group: 'sag', secId: purlins.rod, parts: [...lengths.values()], candidates: () => RODS_ROUND,
        check: (sec) => pick(combos.map((gov) => {
          // A rod carries every purlin below it on its slope, so the one next to the ridge governs
          const side = [0, 0];
          panels.forEach(({ m, nx, nz, s }) => {
            side[s >= 0 ? 0 : 1] += m.L * Math.abs(nx) * area(nx, nz, { ...gov, W: 0, wind: undefined }, wp / (m.L / gaps(m.L, purlins.spacing))).down;
          });
          const along = Math.max(...side);
          const { dc, pass, ...tie } = checkTie(sec, share * span * along, L, grade, lrfd);
          return { L, gov, forces: { Pu: tie.T, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 }, tie, dc, pass, basis: { share, along, span } };
        }))!,
      });
    }

    if (nR && hasSecondary(inp)) {
      const at = secondaryPanels(inp.panels, inp.secondary.every);
      const spans = at.slice(1).map((v, i) => {
        const [a, b] = [nodes[topIds[at[i]]], nodes[topIds[v]]];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        return { L, nx: -(b.z - a.z) / L, nz: (b.x - a.x) / L, tail: false };
      });
      const tails = panels.filter(({ m }) => m.isOH).map(({ m, nx, nz }) => ({ L: m.L, nx, nz, tail: true }));
      const B = span;
      // Rafters are cut over the secondary trusses; the end ones run on past the eave
      const lines = nR * bays + 1;
      cases.push({
        group: 'rafter', secId: purlins.rafterSec, parts: [...spans, ...tails].map(({ L }) => ({ L, count: lines })),
        candidates: () => byWeight(RAFTER_SECTIONS),
        check: (sec) => pick([...spans, ...tails].flatMap(({ L, nx, nz, tail }) => {
          const line = (c: LoadCombination) => {
            const { down, wind } = area(nx, nz, c, wp / Math.min(L, purlins.spacing) + sec.w / B);
            return { qn: (wind - down * nz) * B, qt: down * Math.abs(nx) * B };
          };
          const EI = E * sec.Ix * 1e-8;
          const defl = Math.abs(line(service).qn) * L ** 4 * (tail ? 1 / 8 : 5 / 384) / EI;
          return combos.map((gov): Found => {
            const { qn, qt } = line(gov);
            const M = Math.abs(qn) * L * L / (tail ? 2 : 8);
            // A tail bends the other way round: gravity compresses its bottom flange
            const topComp = tail ? qn > 0 : qn < 0;
            const forces: MemberForces = {
              Pu: -qt * L * (tail ? 1 : 0.5), Mux: M, Muy: 0, Vu: Math.abs(qn) * L * (tail ? 1 : 0.5), M1: 0, M2: 0,
              Mpos: topComp ? M : 0, Mneg: topComp ? 0 : M, CbPos: 1, CbNeg: 1,
            };
            const chk = checkAISC360({ group: 'rafter', L, designSpan: L, isOverhang: tail, unbracedLbM: Math.min(L, purlins.spacing), lbBottomM: L }, sec, forces, grade, inp.method, defl);
            return { L, gov, forces, chk, dc: chk.dc, pass: chk.pass && chk.deflPass, basis: { B, nx, nz, qn, qt, tail: tail ? 1 : 0 } };
          });
        }))!,
      });
    }
  }

  let eaveForce = 0;
  if (hasBracing(inp)) {
    const { bracing } = inp;
    const nX = bracedBays(inp).length;
    const each = inp.nBays / nX;
    const at = secondaryPanels(inp.panels, bracing.every);
    const pts = at.map((i) => nodes[topIds[i]]);
    // Gable wall posts bring half of the wall above ground to the roof: h(x) = (eave height + roof height) / 2
    const eave = inp.eaveH ?? 4;
    const tops = topIds.map((i) => nodes[i]);
    const load = pts.map(() => 0);
    const strips = 60;
    for (let k = 0; k < strips; k++) {
      const x = (inp.span * (k + 0.5)) / strips;
      const j = Math.max(1, tops.findIndex((n) => n.x >= x));
      const z = tops[j - 1].z + ((tops[j].z - tops[j - 1].z) * (x - tops[j - 1].x)) / (tops[j].x - tops[j - 1].x);
      const f = (((eave + z) / 2) * inp.span) / strips;
      const i = Math.max(1, pts.findIndex((n) => n.x >= x));
      const r = (x - pts[i - 1].x) / (pts[i].x - pts[i - 1].x);
      load[i - 1] += f * (1 - r);
      load[i] += f * r;
    }
    const wall = load.reduce((a, b) => a + b, 0);
    // With one braced bay it takes both gables; with more, the bay behind each gable takes its own
    const cw = nX === 1 ? GUST * 1.3 : GUST * 0.8 + GCPI;
    const left = pts.reduce((t, p, i) => t + load[i] * (1 - p.x / inp.span), 0);
    let run = left;
    const panels = pts.slice(1).map((p, i) => {
      run -= load[i];
      const a = Math.hypot(p.x - pts[i].x, p.z - pts[i].z);
      return { shear: Math.abs(run), a, L: Math.hypot(inp.spacing, a) };
    });
    const comp = (g: 'tc' | 'bc', c: LoadCombination) => Math.max(0, ...main.members.filter((m) => m.group === g && !m.isOH).map((m) => -m.byCase[c.id].P));
    const uprights = uprightPanels(model);
    // All of it, with what goes straight into the end struts, comes out at one of the two eaves
    const eaves = Math.max(left, wall - left);
    const roofShear = (c: LoadCombination, wallShear: number) => {
      const wind = Math.abs(c.W) * cw * inp.wl * wallShear;
      const hold = 0.01 * each * comp('tc', c) + (0.01 * each * comp('bc', c) * uprights.length) / 2;
      return { wind, hold, V: wind + hold };
    };
    const base = { spacing: inp.spacing, each, cw, wall };
    eaveForce = Math.max(...combos.map((c) => roofShear(c, eaves).V));

    const tension = (group: 'xb' | 'xv', parts: SystemCase['parts'], list: Array<{ L: number; a?: number; force: (c: LoadCombination) => { V: number } & Record<string, number> }>) => cases.push({
      group, secId: bracing.dg, parts, candidates: () => (isRod(bracing.dg) ? RODS_ROUND : byWeight(BRACE_SECTIONS)),
      check: (sec) => pick(list.flatMap(({ L, a, force }) => combos.map((gov) => {
        const f = force(gov);
        // Stiffness against what AISC Eq. A-6-2 asks of a panel brace, 2ΣPr / (φ·Lbr); one diagonal of the X works
        const stiff = a ? { have: ((isRod(sec.id) ? 2.04e6 : grade.E) * sec.A * inp.spacing ** 2) / (L ** 3 * 100), need: ((lrfd ? 1 / 0.75 : 2) * 2 * each * comp('tc', gov)) / (a * 100) } : undefined;
        const ratio = stiff ? stiff.need / stiff.have : 0;
        const { dc, pass, ...tie } = checkTie(sec, (f.V * L) / inp.spacing, L / 2, grade, lrfd);
        return { L, gov, forces: { Pu: tie.T, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 }, tie, dc: Math.max(dc, ratio), pass: pass && ratio <= 1, basis: { ...base, ...f, ...stiff } };
      })))!,
    });
    const strut = (group: 'bst' | 'btie', count: number, push: (c: LoadCombination) => number) => cases.push({
      group, secId: bracing.strut, parts: [{ L: inp.spacing, count }],
      candidates: () => byWeight(STRUT_SECTIONS),
      check: (sec) => pick(combos.map((gov) => {
        const own = gov.D * sec.w;
        const forces: MemberForces = { Pu: -push(gov), Mux: (own * inp.spacing ** 2) / 8, Muy: 0, Vu: (own * inp.spacing) / 2, M1: 0, M2: 0 };
        const defl = (5 * sec.w * inp.spacing ** 4) / (384 * E * sec.Ix * 1e-8);
        const chk = checkAISC360({ group: 'strut', L: inp.spacing, unbracedLbM: inp.spacing }, sec, forces, grade, inp.method, defl);
        return { L: inp.spacing, gov, forces, chk, dc: chk.dc, pass: chk.pass, basis: base };
      }))!,
    });

    tension('xb', panels.map((p) => ({ L: p.L, count: 2 * nX })), panels.map((p) => ({ L: p.L, a: p.a, force: (c) => ({ ...roofShear(c, p.shear), shear: p.shear }) })));
    strut('bst', pts.length * nX, (c) => roofShear(c, eaves).V);
    const ties = tiePanels(inp);
    if (ties.length) {
      const hold = (c: LoadCombination) => 0.01 * each * comp('bc', c);
      const L = uprights.map((i) => Math.hypot(inp.spacing, nodes[topIds[i]].z - nodes[botIds[i]].z));
      if (L.length) tension('xv', L.map((l) => ({ L: l, count: 2 * nX })), L.map((l) => ({ L: l, force: (c) => ({ V: hold(c), hold: hold(c) }) })));
      strut('btie', ties.length * bays, hold);
    }
  }
  return { cases, eaveForce };
}

export function solveSystem(model: TrussModel, main: MainForces): SystemResult | undefined {
  const { inp } = model;
  if (!hasPurlins(inp) && !hasBracing(inp)) return undefined;
  const { cases, eaveForce } = systemCases(model, main);
  const items = cases.map(({ group, secId, parts, check }): SystemItem => {
    const sec = anySection(secId)!;
    return { group, sec, parts, ...check(sec) };
  });
  return {
    items, eaveForce,
    weightTotal: items.reduce((t, i) => t + i.sec.w * i.parts.reduce((s, p) => s + p.L * p.count, 0), 0),
    maxDC: Math.max(...items.map((i) => i.dc)),
    allPass: items.every((i) => i.pass),
  };
}

/** A member between the trusses in space */
export interface SystemBar { group: SystemGroup; mark: string; from: V3; to: V3; up?: V3; open?: V3; lift?: number }

export function systemBars(model: TrussModel): SystemBar[] {
  const { inp, nodes, topIds, botIds } = model;
  const out: SystemBar[] = [];
  const s = inp.spacing;
  const bays = Array.from({ length: Math.max(0, inp.nBays - 1) }, (_, i) => i);
  const depth = (id: string) => (anySection(id)?.d ?? 0) / 1000;
  const chord = depth(inp.sections.tc) / 2;
  if (hasPurlins(inp)) {
    const { purlins } = inp;
    const nR = rafterBays(inp);
    const rows = purlinRows(model);
    const under = chord + (nR ? depth(purlins.rafterSec) : 0);
    const span = purlinSpan(inp);
    const lift = under + depth(purlins.sec) / 2;
    const above = (r: PurlinRow, y: number): V3 => [r.x + r.nx * lift, y, r.z + r.nz * lift];
    rows.forEach((r, i) => bays.forEach((b) => {
      for (let k = 0; k < Math.max(1, nR); k++) {
        out.push({
          group: 'purlin', mark: `P${i + 1}`, from: [r.x, b * s + k * span, r.z], to: [r.x, b * s + (k + 1) * span, r.z],
          up: [r.nx, 0, r.nz], open: [-r.nx, 0, 0], lift,
        });
      }
    }));
    for (let i = 1; i < rows.length && purlins.sagRods; i++) {
      const [a, b] = [rows[i - 1], rows[i]];
      if (Math.hypot(a.x - b.x, a.z - b.z) <= 0.25) continue;
      for (let k = 0; k < bays.length * Math.max(1, nR); k++) for (let j = 1; j <= purlins.sagRods; j++) {
        const y = (k + j / (purlins.sagRods + 1)) * span;
        out.push({ group: 'sag', mark: 'SR1', from: above(a, y), to: above(b, y) });
      }
    }
    if (nR && hasSecondary(inp)) {
      const pts = secondaryPanels(inp.panels, inp.secondary.every).map((i) => nodes[topIds[i]]);
      const ends = roofPanels(model).filter(({ m }) => m.isOH);
      const spans = [...pts.slice(1).map((q, i) => [pts[i], q]), ...ends.map(({ p, q }) => [p, q])];
      const upLift = chord + depth(purlins.rafterSec) / 2;
      spans.forEach(([p, q], i) => {
        const L = Math.hypot(q.x - p.x, q.z - p.z);
        for (let k = 0; k <= bays.length * nR; k++) {
          out.push({ group: 'rafter', mark: `R${i + 1}`, from: [p.x, k * span, p.z], to: [q.x, k * span, q.z], up: [-(q.z - p.z) / L, 0, (q.x - p.x) / L], lift: upLift });
        }
      });
    }
  }
  if (hasBracing(inp)) {
    const pts = secondaryPanels(inp.panels, inp.bracing.every).map((i) => nodes[topIds[i]]);
    const uprights = uprightPanels(model);
    bracedBays(inp).forEach((b) => {
      const [y0, y1] = [b * s, (b + 1) * s];
      pts.forEach((p, i) => {
        out.push({ group: 'bst', mark: `BS${i + 1}`, from: [p.x, y0, p.z], to: [p.x, y1, p.z] });
        if (i === 0) return;
        const q = pts[i - 1];
        out.push({ group: 'xb', mark: `X${i}`, from: [q.x, y0, q.z], to: [p.x, y1, p.z] }, { group: 'xb', mark: `X${i}`, from: [p.x, y0, p.z], to: [q.x, y1, q.z] });
      });
      uprights.forEach((i, k) => {
        const [t, u] = [nodes[topIds[i]], nodes[botIds[i]]];
        out.push({ group: 'xv', mark: `XV${k + 1}`, from: [t.x, y0, t.z], to: [u.x, y1, u.z] }, { group: 'xv', mark: `XV${k + 1}`, from: [u.x, y0, u.z], to: [t.x, y1, t.z] });
      });
    });
    tiePanels(inp).forEach((i, k) => bays.forEach((b) => {
      const u = nodes[botIds[i]];
      out.push({ group: 'btie', mark: `BT${k + 1}`, from: [u.x, b * s, u.z], to: [u.x, (b + 1) * s, u.z] });
    }));
  }
  return out;
}
