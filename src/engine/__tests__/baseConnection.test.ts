import { describe, expect, it } from 'vitest';
import type { BaseInputs } from '../../types/steel';
import { autoSizeBase, DEFAULT_BASE, designBase, designRoofBase, designTrussBase, roofMemberWelds, trussMemberWelds, type SupportForce } from '../baseConnection';
import { buildRoofModel, solve3DFEM } from '../fem3dSolver';
import { INITIAL_ROOF, INITIAL_TRUSS, sanitizeRoofInputs } from '../projectSchema';
import { SEC_MAP } from '../sections';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';
import { forcesAt } from '../memberLines';

const KSI = 70.307;
const KIP = 453.592;
const IN = 2.54;
const load = (N: number, V = 0): SupportForce[] => [{ support: 'C1', combo: 'U1', N, V }];
const box = SEC_MAP['BOX-100x100x4.5'];
const result = (r: ReturnType<typeof designBase>, sym: string) => r.steps.filter((s) => s.latex.startsWith(`${sym} =`)).at(-1)!.result;
const check = (r: ReturnType<typeof designBase>, id: string) => r.checks.find((c) => c.id === id)!;

describe('anchor rods against AISC Design Guide 1', () => {
  // Rods 4×4 in., 4000 psi, far from any edge unless stated
  const guide = (o: Partial<BaseInputs>): BaseInputs => ({ ...DEFAULT_BASE, fc: 4 * KSI, colB: 400, colN: 400, plateB: 4 * IN + 7, plateN: 4 * IN + 7, boltEdge: 3.5, boltD: 24, hef: 15 * IN, ...o });

  it('Example 4.7-3: breakout in tension with 15 in. embedment', () => {
    // The guide takes the 16·hef^(5/3) option, 92.3 kips per rod; here Nb is the general 24·√f′c·hef^1.5 = 88.2 kips
    const r = designBase(guide({}), box, 'LRFD', load(-1000));
    expect(result(r, 'A_{Nc}') / IN ** 2).toBeCloseTo(2401, 0);
    const Nb = (24 * Math.sqrt(4000) * 15 ** 1.5) / 1000;
    expect(result(r, 'N_{cbg}') / KIP / ((2401 / 2025) * Nb)).toBeCloseTo(1, 1);
    expect(result(r, 'N_{cbg}') / KIP).toBeLessThan((2401 / 2025) * Nb); // ACI metric k = 10 is slightly lower
  });

  it('Example 4.7-4: breakout in shear 12 in. from the edge is 26.3 kips', () => {
    const s = 4 * IN;
    const r = designBase(guide({ colB: s + 24 * IN, boltD: 20 }), box, 'LRFD', load(1000, 1000));
    expect(check(r, 'breakoutV').capacity / 0.7 / KIP).toBeCloseTo(26.3, 0);
  });

  it('bearing with confinement: 14×16 in. plate on a 24 in. pier, Example 4.7-2', () => {
    const r = designBase({ ...DEFAULT_BASE, fc: 3 * KSI, plateB: 14 * IN, plateN: 16 * IN, colB: 24 * IN, colN: 24 * IN }, box, 'LRFD', load(1000));
    const phiPp = 0.65 * 0.85 * 3 * 224 * Math.sqrt(528 / 224);
    expect(check(r, 'bearing').capacity / KIP).toBeCloseTo(phiPp, 0);
    const asd = designBase({ ...DEFAULT_BASE, fc: 3 * KSI, plateB: 14 * IN, plateN: 16 * IN, colB: 24 * IN, colN: 24 * IN }, box, 'ASD', load(1000));
    expect(check(r, 'bearing').capacity / check(asd, 'bearing').capacity).toBeCloseTo(1.5, 6);
  });

  it('plate thickness follows l·√(2P/φFyBN)', () => {
    const r = designBase({ ...DEFAULT_BASE, plateT: 12 }, box, 'LRFD', load(20000));
    const l = (20 - 0.95 * 10) / 2;
    expect(check(r, 'plateN').demand).toBeCloseTo(10 * l * Math.sqrt((2 * 20000) / (0.9 * 2400 * 400)), 6);
  });
});

describe('anchor rods in a small column', () => {
  it('uses the reduced embedment when every edge is close, so deeper rods do not add breakout strength', () => {
    const a = designBase({ ...DEFAULT_BASE, hef: 20 }, box, 'LRFD', load(-1000));
    const b = designBase({ ...DEFAULT_BASE, hef: 50 }, box, 'LRFD', load(-1000));
    expect(check(b, 'breakoutT').capacity).toBeCloseTo(check(a, 'breakoutT').capacity, 6);
  });

  it('column bars replace the breakout checks and their area is printed', () => {
    const r = designBase({ ...DEFAULT_BASE, anchorReinf: true }, box, 'LRFD', load(-3000, 1500));
    expect(r.checks.some((c) => c.id.startsWith('breakout'))).toBe(false);
    expect(r.reinf!.tension).toBeCloseTo(3000 / (0.75 * 4000), 9);
    expect(r.reinf!.shear).toBeCloseTo(1500 / (0.75 * 4000), 9);
  });

  it('tension with shear: the sum may reach 1.2, and a small one is ignored', () => {
    const alone = designBase(DEFAULT_BASE, box, 'LRFD', load(-1000, 0));
    const Nc = result(alone, 'N_c');
    const Vc = result(designBase(DEFAULT_BASE, box, 'LRFD', load(-1000, 100)), 'V_c');
    const dc = (t: number, v: number) => check(designBase(DEFAULT_BASE, box, 'LRFD', load(-t * Nc, v * Vc)), 'interaction').ratio;
    expect(dc(0.6, 0.6)).toBeCloseTo(1, 6);
    expect(dc(0.9, 0.1)).toBeCloseTo(0.9, 6);
  });

  it('rejects details that cannot be built', () => {
    const fatal = (o: Partial<BaseInputs>) => designBase({ ...DEFAULT_BASE, ...o }, box, 'LRFD', load(1000)).issues.some((i) => i.fatal);
    expect(fatal({})).toBe(false);
    expect(fatal({ plateB: 30 })).toBe(true);
    expect(fatal({ boltEdge: 6 })).toBe(true);
    expect(fatal({ colB: 20, colN: 20, boltEdge: 2.5 })).toBe(true);
  });

  it('auto size gives a passing detail on the same column', () => {
    for (const loads of [load(3000, 200), load(-2500, 600), load(-4000, 1200)]) {
      const r = autoSizeBase(DEFAULT_BASE, box, 'LRFD', loads);
      expect(r).toBeDefined();
      expect(r!.colB).toBe(DEFAULT_BASE.colB);
      expect(designBase(r!, box, 'LRFD', loads).pass).toBe(true);
    }
    expect(autoSizeBase(DEFAULT_BASE, box, 'LRFD', load(-40000, 9000))).toBeUndefined();
  });
});

describe('printed base calculation', () => {
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(0.004 * Math.max(Math.abs(b), 1e-9) + 1e-9);
  it.each(['LRFD', 'ASD'] as const)('%s: every line repeats from its printed digits', (method) => {
    for (const o of [{}, { nBolts: 2 as const }, { anchorReinf: true }, { colB: 60, colN: 60, hef: 15 }, { boltGrade: '8.8' as const, hef: 40 }]) {
      for (const sec of ['BOX-100x100x4.5', 'H-150x150x7x10', 'PIPE-114.3x3.6', '2C-150x50x3.2']) {
        const r = designBase({ ...DEFAULT_BASE, ...o }, SEC_MAP[sec], method, [...load(8000, 900), ...load(-2500, 700)]);
        r.steps.forEach((s) => s.calc && near(s.calc(...s.printed!), s.result));
        expect(r.dc).toBeGreaterThan(0);
      }
    }
  });
});

describe('from the analysis', () => {
  const model = buildRoofModel({ ...INITIAL_ROOF, wl: 120 });
  const roof = solve3DFEM(model);

  it('takes the largest reactions over supports and strength combinations', () => {
    const r = designRoofBase(model, roof);
    const all = roof.combos.filter((c) => c.isStrength).flatMap((c) => Object.values(roof.reactionsByCase[c.id]));
    expect(r.maxN.value).toBeCloseTo(Math.max(...all.map((x) => x.Rz)), 6);
    expect(r.maxT.value).toBeCloseTo(Math.max(0, ...all.map((x) => -x.Rz)), 6);
    expect(r.maxV.value).toBeCloseTo(Math.max(...all.map((x) => Math.hypot(x.Rx, x.Ry))), 6);
    expect(r.isDefault).toBe(true);
    expect(r.pass).toBe(true); // proposed on a 25×25 cm column
  });

  it('member welds carry the end forces', () => {
    const welds = roofMemberWelds(model, roof);
    expect(new Set(welds.map((w) => w.group))).toEqual(new Set(roof.elemResults.map((e) => e.group)));
    welds.forEach((w) => {
      expect(w.leg).toBeGreaterThanOrEqual(3);
      expect(w.q).toBeLessThanOrEqual(0.75 * 0.6 * 4920 * 0.707 * (w.leg / 10) + 1e-6);
    });
    const tm = buildTrussModel(INITIAL_TRUSS);
    const tr = solve2DTruss(tm);
    const dg = trussMemberWelds(tm, tr).find((w) => w.group === 'dg')!;
    const i = tr.memberResults.findIndex((m) => m.id === dg.memberId);
    const f = [0, tr.memberResults[i].L].map((x) => forcesAt(tr.lineByCase[dg.combo], i, x));
    const s = dg.sec;
    const q = Math.max(...f.map((a) => Math.hypot((Math.abs(a.N) / s.A + (Math.abs(a.M) * 100) / s.Sx) * (s.t / 10), Math.abs(a.V) / (2 * s.d / 10))));
    expect(dg.q).toBeCloseTo(q, 6);
    expect(designTrussBase(tm, tr).checks.length).toBeGreaterThan(5);
  });

  it('stored plates are read back within limits', () => {
    const issues: string[] = [];
    const r = sanitizeRoofInputs({ base: { ...DEFAULT_BASE, plateT: 900, boltD: 13, nBolts: 7, boltGrade: 'x' } }, issues);
    expect(r.base).toMatchObject({ plateT: 50, boltD: 16, nBolts: 4, boltGrade: 'SS400' });
    expect(issues).toContain('plateT');
    expect(sanitizeRoofInputs({}).base).toBeUndefined();
  });
});
