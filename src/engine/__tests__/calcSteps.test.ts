import { describe, expect, it } from 'vitest';
import type { MemberForces } from '../../types/steel';
import { checkAISC360, type MemberCheckContext } from '../aisc360';
import { memberSteps } from '../calcSteps';
import { tex } from '../mathTex';
import { SECTIONS, STEEL_GRADES } from '../sections';
import { digits, readDigits } from '../stepWriter';

const near = (a: number, b: number, rel: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.abs(b) * rel + 1e-9);

const CASES: Array<[string, MemberCheckContext, MemberForces]> = [
  ['compression, short braces', { group: 'rafter', L: 1.2, designSpan: 3, unbracedLbM: 1, lbBottomM: 3 }, { Pu: -900, Mux: 80, Muy: 6, Vu: 200, M1: 0, M2: 0, Mpos: 80, Mneg: 10 }],
  ['compression, long braces, bottom flange', { group: 'eave', L: 4, designSpan: 6, unbracedLbM: 4, lbBottomM: 6 }, { Pu: -400, Mux: 90, Muy: 9, Vu: 150, M1: 0, M2: 0, Mpos: 2, Mneg: 90, CbNeg: 1.3 }],
  ['truss web', { group: 'dg', L: 1.8 }, { Pu: -1500, Mux: 4, Muy: 0, Vu: 9, M1: 0, M2: 0 }],
  ['tension with bending', { group: 'bc', L: 2, unbracedLbM: 3 }, { Pu: 2500, Mux: 30, Muy: 0, Vu: 40, M1: 0, M2: 0 }],
  ['purlin under gravity', { group: 'purlin', L: 1.2, unbracedLbM: 0, lbBottomM: 1.2 }, { Pu: -20, Mux: 25, Muy: 5, Vu: 90, M1: 0, M2: 0, Mpos: 25, Mneg: 0 }],
  ['purlin under uplift, R factor', { group: 'purlin', L: 1.2, unbracedLbM: 0, lbBottomM: 1.2, upliftByR: true }, { Pu: 0, Mux: 25, Muy: 5, Vu: 90, M1: 0, M2: 0, Mpos: 0, Mneg: 25, uplift: true }],
  ['purlin under uplift, LTB', { group: 'purlin', L: 3, unbracedLbM: 0, lbBottomM: 3 }, { Pu: 0, Mux: 25, Muy: 5, Vu: 90, M1: 0, M2: 0, Mpos: 0, Mneg: 25, CbNeg: 1.14, uplift: true }],
];

describe('the printed equations give the strengths the program used', () => {
  describe.each(CASES)('%s', (_n, ctx, forces) => {
    it.each(SECTIONS.map((s) => [s.id, s] as const))('%s', (_id, sec) => {
      for (const method of ['LRFD', 'ASD'] as const) {
        const grade = STEEL_GRADES.SS400;
        const chk = checkAISC360(ctx, sec, forces, grade, method, 0);
        const steps = memberSteps(sec, chk, forces);
        const last = (g: string, sym: string) => steps.filter((s) => s.group === g && s.latex.startsWith(`${sym} =`)).pop()!.result;
        near(last('axial', 'P_c'), chk.Pc, 1e-4); // 1.052 in S100 is itself rounded
        near(last('flex', 'M_{cx}'), chk.Mcx, 1e-6);
        near(last('weak', 'M_{cy}'), chk.Mcy, 1e-6);
        near(last('shear', 'V_c'), chk.Vc, 1e-6);
        near(last('inter', 'D/C'), chk.dcInt, 1e-6);
        if (chk.rW > 0) near(steps.filter((s) => s.group === 'bearing').pop()!.result, chk.rW, 1e-6);
        // By hand with the printed digits, line by line
        steps.forEach((s) => {
          if (!s.calc) return;
          expect(Number.isFinite(s.result)).toBe(true);
          // A small area left out is the difference of two near-equal widths; its last digits do not matter to Ae
          if (s.latex.startsWith('\\Delta A')) expect(Math.abs(s.calc(...s.printed!) - s.result)).toBeLessThan(0.02);
          else near(s.calc(...s.printed!), s.result, 0.004);
        });
      }
    });
  });

  it('typesets every line without an error and without a leftover placeholder', () => {
    for (const [, ctx, forces] of CASES) {
      for (const sec of SECTIONS) {
        memberSteps(sec, checkAISC360(ctx, sec, forces, STEEL_GRADES.SM490, 'LRFD', 0), forces).forEach((s) => {
          expect(s.latex).not.toMatch(/#\d|NaN|undefined/);
          expect(tex(s.latex)).not.toMatch(/katex-error|#cc0000/);
        });
      }
    }
  }, 60_000);

  it('prints numbers that read back to at least four digits', () => {
    for (const v of [2040000, 1234.5, 215.37, 12.346, 1.23456, 0.012345, 0.000234567, -45.678]) near(readDigits(digits(v)), v, 0.0051);
    expect(digits(Infinity)).toBe('\\infty');
  });
});
