import { describe, expect, it } from 'vitest';
import type { TrussInputs, TrussType } from '../../types/steel';
import { INITIAL_TRUSS, sanitizeTrussInputs } from '../projectSchema';
import { DEFAULT_SECONDARY, secondaryInputs } from '../secondaryTruss';
import { buildTrussModel, lateralLength, MIN_END_DEPTH, pastSupport, solve2DTruss } from '../truss2dSolver';

const TRUSSES: TrussType[] = ['pratt', 'howe', 'warren', 'fink', 'flat-pratt', 'mono', 'arch', 'scissors'];
const base: TrussInputs = { ...INITIAL_TRUSS, edgeH: 0.6 };
const near = (a: number, b: number, rel = 1e-3) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.abs(b) * rel + 1e-6);

describe('panels past the supports', () => {
  it.each(TRUSSES)('%s: panels are counted per side and the frame is stable and in balance', (type) => {
    const inp = { ...base, type, cantilever: { left: 2, right: 1, width: 1 } };
    const m = buildTrussModel(inp);
    expect([m.out.left.top.length, m.out.left.bot.length, m.out.right.top.length]).toEqual([2, 2, 1]);
    expect(m.nodes[m.out.left.bot[1]].x).toBeCloseTo(-2);
    expect(m.nodes[m.out.right.bot[0]].x).toBeCloseTo(inp.span + 1);
    // The supports stay where they were and every joint lies on its chord
    expect([m.nodes[m.supLeftId].x, m.nodes[m.supRightId].x]).toEqual([0, inp.span]);
    [...m.out.left.top.map((t, i) => [t, m.out.left.bot[i]]), ...m.out.right.top.map((t, i) => [t, m.out.right.bot[i]])]
      .forEach(([t, b]) => expect(m.nodes[t].z - m.nodes[b].z).toBeGreaterThan(0.1));
    const keys = m.members.map((x) => [x.n1, x.n2].sort((a, b) => a - b).join('_'));
    expect(new Set(keys).size).toBe(keys.length);

    const r = solve2DTruss(m);
    expect(r.stability.isStable).toBe(true);
    near(r.reactByCase.Lr.left.Rz + r.reactByCase.Lr.right.Rz, inp.ll * inp.spacing * (inp.span + 3 + 2 * inp.oh));
    // The longer side loads its own support more
    expect(r.reactByCase.Lr.left.Rz).toBeGreaterThan(r.reactByCase.Lr.right.Rz);
  });

  it.each(TRUSSES.filter((t) => t !== 'warren'))('%s: the overhang moment is carried as a couple in the chords', (type) => {
    // Pinned bars, no tail: M over the support = w L²/2 = T × depth, a check by hand
    const inp = { ...base, type, modelMode: 'truss' as const, oh: 0, dlRoof: 0, dlCeil: 0, cantilever: { left: 2, right: 0, width: 1 } };
    const m = buildTrussModel(inp);
    const r = solve2DTruss(m);
    expect(r.stability.isStable).toBe(true);
    const [t0, t1, b0, b1] = [m.topIds[0], m.out.left.top[0], m.botIds[0], m.out.left.bot[0]].map((i) => m.nodes[i]);
    // Half of the end panel's load sits on the tip joint, a full panel on the first one, the rest over the support
    const w = inp.ll * inp.spacing;
    const cut = (w / 2) * 2 + w * 1; // about the support line
    const chord = (a: typeof t0, b: typeof t0) => r.memberResults.find((x) => (x.n1 === a.id && x.n2 === b.id) || (x.n1 === b.id && x.n2 === a.id))!;
    const [tc, bc] = [chord(t0, t1), chord(b0, b1)];
    const depth = t0.z - b0.z;
    // The diagonal runs through one of the two support joints, so the other chord carries the whole couple
    const cos = (e: { L: number }) => 1 / e.L;
    const diagonalFromTop = m.members.some((x) => x.group === 'dg' && [x.n1, x.n2].includes(t0.id) && [x.n1, x.n2].includes(b1.id));
    const force = diagonalFromTop ? -bc.byCase.Lr.P * cos(bc) : tc.byCase.Lr.P * cos(tc);
    near(force, cut / depth, 0.01);
  });

  it('changes nothing for a truss without them', () => {
    const plain = buildTrussModel(base);
    const none = buildTrussModel({ ...base, cantilever: { left: 0, right: 0, width: 1 } });
    expect(none.members).toEqual(plain.members);
    expect(plain.out).toEqual({ left: { top: [], bot: [] }, right: { top: [], bot: [] } });
  });

  it('needs depth over the support', () => {
    const at = (edgeH: number) => buildTrussModel({ ...base, edgeH, cantilever: { left: 1, right: 0, width: 1 } }).out.left.top.length;
    expect(at(MIN_END_DEPTH - 0.05)).toBe(0);
    expect(at(MIN_END_DEPTH)).toBe(1);
  });

  it('braces the bottom chord past the support over the whole cantilever, or less where a brace is closer', () => {
    const inp = { ...base, bcBraceM: 3, cantilever: { left: 2, right: 0, width: 1 } };
    const m = buildTrussModel(inp);
    const bc = m.members.find((x) => x.group === 'bc' && m.nodes[x.n1].x < 0)!;
    expect(lateralLength(bc, inp, pastSupport(m, bc))).toBeCloseTo(2);
    expect(lateralLength(bc, { ...inp, bcBraceM: 1.2 }, pastSupport(m, bc))).toBeCloseTo(1.2);
  });

  it('measures the tip against twice its length', () => {
    const r = solve2DTruss(buildTrussModel({ ...base, span: 6, sections: { ...base.sections }, cantilever: { left: 0, right: 4, width: 1.5 } }));
    expect(r.deflAllowCm).toBeCloseTo((2 * (6 + base.oh) * 100) / 240, 1);
  });

  it('is left out with secondary trusses, and out of the secondary truss itself', () => {
    const inp = { ...base, cantilever: { left: 1, right: 1, width: 1 }, secondary: DEFAULT_SECONDARY };
    expect(buildTrussModel(inp).out.left.top).toEqual([]);
    expect(secondaryInputs(inp).cantilever).toBeUndefined();
  });

  it('is read back from a file, clamped, and dropped when no side has any', () => {
    const issues: string[] = [];
    expect(sanitizeTrussInputs({ ...base, cantilever: { left: 9, right: 1, width: 1 } }, issues).cantilever).toMatchObject({ left: 4, right: 1 });
    expect(issues.length).toBeGreaterThan(0);
    expect(sanitizeTrussInputs({ ...base, cantilever: { left: 0, right: 0, width: 1 } }).cantilever).toBeUndefined();
    expect(sanitizeTrussInputs(base).cantilever).toBeUndefined();
  });
});
