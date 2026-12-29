import { describe, expect, it } from 'vitest';
import type { MemberForces, SectionType, SteelSection } from '../../types/steel';
import { aiscEffectiveArea, aiscFlexure, checkAISC360, momentGradient, type MemberCheckContext } from '../aisc360';
import { cfFlexure, effectiveSx, upliftR } from '../aisiS100';
import { sectionProps } from '../sectionProps';
import { SEC_MAP, STEEL_GRADES } from '../sections';

/**
 * B12: section strengths against the worked examples of AISC "Design Examples" v16.0 (E.xx columns, F.xx beams).
 * Values are given in the units of the book and converted here.
 */
const IN = 2.54;
const KSI = 70.307;
const KIP = 453.592;
const KIPIN = KIP * IN;
const E = 29000 * KSI;

interface Us { d: number; b: number; t: number; tw?: number; tf?: number; A: number; Ix?: number; Iy?: number; Sx?: number; Sy?: number; Zx?: number; Zy?: number; rx?: number; ry?: number; J?: number }
const us = (type: SectionType, u: Us): SteelSection => ({
  id: 'x', name: 'x', type,
  d: u.d * 25.4, b: u.b * 25.4, t: u.t * 25.4, tw: u.tw && u.tw * 25.4, tf: u.tf && u.tf * 25.4,
  A: u.A * IN ** 2, Ix: (u.Ix ?? 1) * IN ** 4, Iy: (u.Iy ?? 1) * IN ** 4,
  Sx: (u.Sx ?? 1) * IN ** 3, Sy: (u.Sy ?? 1) * IN ** 3, Zx: (u.Zx ?? 1) * IN ** 3, Zy: (u.Zy ?? 1) * IN ** 3,
  rx: (u.rx ?? 1) * IN, ry: (u.ry ?? 1) * IN, J: u.J && u.J * IN ** 4, w: 1, priceKg: 1,
});
const none: MemberForces = { Pu: 0, Mux: 0, Muy: 0, Vu: 0, M1: 0, M2: 0 };
const within = (got: number, want: number, tol = 0.01) => expect(Math.abs(got / want - 1), `${got} vs ${want}`).toBeLessThan(tol);

/** φPn in kips of a column of length ft */
const column = (sec: SteelSection, Fy: number, ft: number, group: MemberCheckContext['group'] = 'tc') =>
  checkAISC360({ group, L: ft * 0.3048 }, sec, { ...none, Pu: -1 }, { id: 'x', name: 'x', Fy: Fy * KSI, Fu: 65 * KSI, E } as never, 'LRFD', 0);

describe('B12: compression against the AISC v16 examples', () => {
  const hss12x8 = us('BOX', { d: 12, b: 8, t: 0.174, A: 6.76, Ix: 140, Iy: 75.9, rx: 4.56, ry: 3.35 });
  it.each([[18, 177, 5.35], [24, 151, 5.77], [40, 74.8, 6.76]])('E.10 slender HSS12×8 at %d ft', (ft, phiPn, Ae) => {
    const c = column(hss12x8, 50, ft);
    within(c.Pc / KIP, phiPn);
    within(c.Ae / IN ** 2, Ae);
  });
  it('E.11 Pipe 10 Std at 30 ft', () => {
    const c = column(us('PIPE', { d: 10.8, b: 10.8, t: 0.34, A: 11.5, rx: 3.68, ry: 3.68 }), 35, 30);
    within(c.Fcr / KSI, 21.4);
    within(c.Pc / KIP, 221);
  });
  it('E.14A single angle L5×3×½ at 5 ft follows E5', () => {
    // The example enters E5 with L/ra = 60/0.824
    const angle = us('L', { d: 5, b: 5, t: 0.5, A: 3.75, rx: 0.824, ry: 0.642 });
    const c = column(angle, 50, 5, 'dg');
    expect(c.compMode).toBe('angle-e5');
    within(c.KLr, 127);
    within(c.Pc / KIP, 52.3, 0.012); // the book rounds the stress to 15.5 ksi before multiplying
  });
  it('E.5 double angle 2L4×3½×⅜ at 8 ft buckles about x, not by twisting', () => {
    const c = column(us('2L', { d: 4, b: 3.5, t: 0.375, A: 5.36, Ix: 8.3, Iy: 14.9, Sx: 2.96, rx: 1.25, ry: 1.67 }), 50, 8);
    expect(c.compMode).toBe('flexural');
    within(c.Fcr / KSI, 32.5);
    within(c.Pc / KIP, 157);
  });
});

describe('B12: bending against the AISC v16 examples', () => {
  const w18 = us('H', { d: 18, b: 7.5, t: 0.57, tf: 0.57, tw: 0.355, A: 14.7, Ix: 800, Iy: 40.1, Sx: 88.9, Zx: 101, rx: 7.38, ry: 1.65, J: 1.24 });
  it('F.1-2B W18×50 braced at third points', () => within(aiscFlexure(w18, 50 * KSI, E, 140 * IN, 1.01).Mn / KIPIN, 4060));
  it('F.1-3B W18×50 braced at midspan', () => within(aiscFlexure(w18, 50 * KSI, E, 210 * IN, 1.3).Mn / KIPIN, 3840));
  it('F.3B W21×48 noncompact flange', () => {
    const w21 = us('H', { d: 20.6, b: 8.14, t: 0.43, tf: 0.43, tw: 0.35, A: 14.1, Ix: 959, Iy: 38.7, Sx: 93, Zx: 107, ry: 1.66, J: 0.803 });
    const f = aiscFlexure(w21, 50 * KSI, E, 0);
    expect(f.limit).toBe('flb');
    within(f.Mn / KIPIN, 5310);
  });
  it('F.7B HSS10×6 noncompact flange, and Lp and Lr', () => {
    const s = us('BOX', { d: 10, b: 6, t: 0.174, A: 5.37, Ix: 74.6, Iy: 34.1, Sx: 14.9, Zx: 18, ry: 2.52, J: 73.8 });
    within(aiscFlexure(s, 50 * KSI, E, 0).Mn / KIPIN, 796);
    expect(aiscFlexure(s, 50 * KSI, E, 205 * IN).limit).toBe('flb');
    // At Lr = 5,580 in. the LTB strength reaches 0.7·Fy·Sx
    within(aiscFlexure(s, 50 * KSI, E, 5580 * IN).Mn / KIPIN, 0.7 * 50 * 14.9);
  });
  it('F.8B HSS8×8 slender flange', () =>
    within(aiscFlexure(us('BOX', { d: 8, b: 8, t: 0.174, A: 5.37, Ix: 54.4, Iy: 54.4, Sx: 13.6, Zx: 15.7, ry: 3.18 }), 50 * KSI, E, 0).Mn / KIPIN, 605));
  it('F.9B Pipe 8 XS', () =>
    within(aiscFlexure(us('PIPE', { d: 8.63, b: 8.63, t: 0.466, A: 11.9, Ix: 100, Iy: 100, Sx: 23.1, Zx: 31 }), 35 * KSI, E, 999).Mn / KIPIN, 1090));
  it('F.11A L4×4×¼ without lateral restraint', () => {
    const l4 = us('L', { d: 4, b: 4, t: 0.25, A: 1.93, Ix: 3, Iy: 3, Sx: 1.03, Zx: 1.82, rx: 1.25, ry: 0.783 });
    within(aiscFlexure(l4, 50 * KSI, E, 72 * IN, 1.14).Mn / KIPIN, Math.min(49.2, 0.8 * 50 * 1.03 * (2.43 - 1.72 * 16 * Math.sqrt(50 / 29000))));
  });
  it('Cb of a uniformly loaded simple span', () => {
    const w = (from: number, to: number) => {
      const m = (x: number) => 4 * x * (1 - x);
      const at = (k: number) => m(from + (to - from) * k);
      return momentGradient(from <= 0.5 && to >= 0.5 ? 1 : Math.max(m(from), m(to)), at(0.25), at(0.5), at(0.75));
    };
    expect(w(0, 1)).toBeCloseTo(1.14, 2);
    expect(w(0, 0.5)).toBeCloseTo(1.3, 2);
    expect(w(1 / 3, 2 / 3)).toBeCloseTo(1.01, 2);
    expect(w(0, 1 / 3)).toBeCloseTo(1.46, 1);
  });
  it('H-200×100 at Lb 4 m keeps its St. Venant torsion', () => {
    const h = SEC_MAP['H-200x100x5.5x8'];
    const M = (0.9 * aiscFlexure(h, 2400, 2.04e6, 400).Mn) / 100;
    expect(M).toBeGreaterThan(2400);
    expect(M).toBeLessThan(2900);
  });
});

describe('cold-formed sections follow AISI S100', () => {
  const Fy = 2400;
  const G = 2.04e6;
  it('never uses the plastic modulus: C-150×50 stays at or below φ·Fy·Sx', () => {
    const c = SEC_MAP['C-150x50x20x3.2'];
    const chk = checkAISC360({ group: 'rafter', L: 1, unbracedLbM: 0 }, c, { ...none, Mux: 1 }, STEEL_GRADES.SS400, 'LRFD', 0);
    expect(chk.code).toBe('AISI');
    expect(chk.Mcx).toBeLessThanOrEqual((0.9 * Fy * c.Sx) / 100 + 1e-6);
    expect(chk.Mcx).toBeGreaterThan((0.8 * Fy * c.Sx) / 100);
  });
  it('a thin G450 web and flange lose effective width', () => {
    const c = SEC_MAP['GC-100x50x15x1.2'];
    expect(effectiveSx(c, 4500, G)).toBeLessThan(c.Sx);
  });
  it('uplift between far apart braces cuts strength, sag rods give it back', () => {
    const c = SEC_MAP['GC-125x50x15x1.5'];
    const Mn = (Lb: number, Cb: number) => cfFlexure(c, 4500, G, Lb, Cb).Mn;
    expect(Mn(300, 1.14)).toBeLessThan(0.5 * Mn(0, 1));
    expect(Mn(150, 1.3)).toBeGreaterThan(1.8 * Mn(300, 1.14));
    expect(Mn(100, 1.01)).toBeGreaterThan(Mn(150, 1.3) * 0.99);
  });
  it('R factors by depth', () => {
    expect(upliftR(SEC_MAP['GC-100x50x15x1.2'])).toBe(0.7);
    expect(upliftR({ ...SEC_MAP['GC-100x50x15x1.2'], d: 200 })).toBe(0.65);
    expect(upliftR({ ...SEC_MAP['GC-100x50x15x1.2'], d: 250 })).toBe(0.4);
    expect(upliftR({ ...SEC_MAP['GZ-100x50x15x1.2'], d: 250 })).toBe(0.5);
  });
  it('a purlin under uplift is checked with its bottom flange unbraced, and not for web crippling', () => {
    const c = SEC_MAP['GC-125x50x15x1.5'];
    const ctx: MemberCheckContext = { group: 'purlin', L: 3, unbracedLbM: 0, lbBottomM: 3 };
    const down = checkAISC360(ctx, c, { ...none, Mux: 50, Mpos: 50, Mneg: 0, Vu: 60 }, STEEL_GRADES.SS400, 'LRFD', 0);
    const up = checkAISC360(ctx, c, { ...none, Mux: 50, Mpos: 0, Mneg: 50, CbNeg: 1.14, Vu: 60, uplift: true }, STEEL_GRADES.SS400, 'LRFD', 0);
    expect(up.bottomFlange).toBe(true);
    expect(up.rMx).toBeGreaterThan(2 * down.rMx);
    expect(down.rW).toBeGreaterThan(0);
    expect(up.rW).toBe(0);
    const byR = checkAISC360({ ...ctx, upliftByR: true }, c, { ...none, Mux: 50, Mpos: 0, Mneg: 50, uplift: true }, STEEL_GRADES.SS400, 'LRFD', 0);
    expect(byR.flexLimit).toBe('rfactor');
    expect(byR.rMx).toBeLessThan(up.rMx);
  });
});

describe('every catalogue section', () => {
  const all = Object.values(SEC_MAP);
  it.each(all.map((s) => [s.id, s] as const))('%s: strength falls with length and never exceeds yield', (_, s) => {
    const Fy = s.FyOvr ?? 2400;
    const chk = (L: number) =>
      checkAISC360({ group: 'tc', L }, s, { ...none, Pu: -1, Mux: 1 }, STEEL_GRADES.SS400, 'LRFD', 0);
    let last = chk(0.2);
    expect(last.Pc).toBeLessThanOrEqual(0.9 * Fy * s.A * 1.0001);
    expect(last.Mcx).toBeLessThanOrEqual((0.9 * Fy * s.Zx) / 100 * 1.0001);
    for (let L = 0.4; L <= 8; L += 0.2) {
      const c = chk(L);
      expect(Number.isFinite(c.dc)).toBe(true);
      expect(c.Pc).toBeGreaterThan(0);
      expect(c.Pc).toBeLessThanOrEqual(last.Pc * 1.0001);
      expect(c.Mcx).toBeLessThanOrEqual(last.Mcx * 1.0001);
      last = c;
    }
  });
  it.each(all.map((s) => [s.id, s] as const))('%s: torsion constant is positive and open sections are far weaker', (_, s) => {
    const { J, rMin } = sectionProps(s);
    expect(J).toBeGreaterThan(0);
    expect(rMin).toBeLessThanOrEqual(s.ry + 1e-9);
    if (['C', 'Z', 'L', '2L', 'H'].includes(s.type)) expect(J).toBeLessThan(0.05 * (s.Ix + s.Iy));
  });
  it('compact sections keep their full area', () =>
    expect(aiscEffectiveArea(SEC_MAP['BOX-100x100x3.2'], 2400, 2.04e6, 2400)).toBe(SEC_MAP['BOX-100x100x3.2'].A));
});
