import { describe, expect, it } from 'vitest';
import { trussSupportForces } from '../baseConnection';
import { buildRoofModel, solve3DFEM } from '../fem3dSolver';
import { comboParts, roofMemberSheet, trussMemberSheet } from '../memberSheet';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { DEFAULT_SECONDARY } from '../secondaryTruss';
import { roofPieces, trussPieces } from '../steelPieces';
import { rodPositions, rollerTravel, trussSupportDetails } from '../supportDetail';
import { supportWords, trussSupportFigure } from '../supportFigure';
import { DEFAULT_BRACING, DEFAULT_PURLINS } from '../trussSystem';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';
import { forceArrows, memberTags, roofColumnForces, trussColumnForces } from '../viewMarks';

const roofModel = buildRoofModel(INITIAL_ROOF);
const roof = solve3DFEM(roofModel);
const trussModel = buildTrussModel({ ...INITIAL_TRUSS, purlins: DEFAULT_PURLINS, bracing: DEFAULT_BRACING, secondary: DEFAULT_SECONDARY });
const truss = solve2DTruss(trussModel);

describe('tags in the 3D view', () => {
  it.each([['roof', roofPieces(roofModel, roof)], ['truss', trussPieces(trussModel, truss)]] as const)('%s: one for every group and section, each on a member of its own', (_, pieces) => {
    const tags = memberTags(pieces);
    const kinds = new Set(pieces.map((p) => `${p.group}|${p.sec.id}`));
    expect(new Set(tags.map((t) => `${t.group}|${t.sec.id}`))).toEqual(kinds);
    expect(tags.reduce((s, t) => s + t.count, 0)).toBe(pieces.length);
    expect(new Set(tags.map((t) => t.at.map((v) => v.toFixed(2)).join())).size).toBe(tags.length);
  });
});

describe('forces on the columns', () => {
  it('press down with the whole service load of the roof', () => {
    const f = roofColumnForces(roofModel, roof, 'SLS');
    expect(f).toHaveLength(roofModel.supports.length);
    const down = f.reduce((s, x) => s + x.down, 0);
    expect(down / -roof.appliedByCase.SLS.Fz).toBeCloseTo(1, 4);
    // Horizontal pushes balance when nothing pushes from outside
    expect(Math.abs(f.reduce((s, x) => s + x.X, 0))).toBeLessThan(0.01 * down);
  });

  it('are repeated on every truss, with values on the first', () => {
    const f = trussColumnForces(trussModel, truss, 'SLS');
    expect(f).toHaveLength(2 * trussModel.inp.nBays);
    expect(f.filter((x) => !x.repeat).map((x) => x.name)).toEqual(['L1', 'R1']);
    expect(f[0].down).toBe(truss.reactByCase.SLS.left.Rz);
  });

  it('are drawn as long as they are large, and turn round under uplift', () => {
    const at: [number, number, number] = [0, 0, 0];
    const f = (down: number, X = 0) => ({ name: 'a', at, down, X, Y: 0, repeat: false });
    const arrows = forceArrows([f(1000), f(-500), f(250, 400), f(1000, 5)]);
    expect(arrows.map((a) => [a.kind, a.size])).toEqual([['down', 1], ['up', 0.5], ['down', 0.25], ['side', 0.4], ['down', 1]]);
    expect(arrows[0].dir).toEqual([0, 0, -1]);
    expect(arrows[1].dir).toEqual([0, 0, 1]);
    expect(forceArrows([f(0)])).toEqual([]);
  });
});

describe('calculation of a picked member', () => {
  it('exists for every member of a roof and adds up to its governing combination', () => {
    roof.elemResults.filter((_, i) => i % 7 === 0).forEach((e) => {
      const s = roofMemberSheet(roofModel, roof, e.id)!;
      expect(s.sec.id).toBe(e.secId);
      expect(s.cases.filter((c) => c.gov)).toHaveLength(1);
      (['N', 'V', 'M'] as const).forEach((k) => {
        const byHand = s.sum!.parts.reduce((t, p) => t + p.factor * p[k], 0);
        expect(Math.abs(byHand - s.sum!.total[k])).toBeLessThan(1e-3 * Math.abs(s.sum!.total[k]) + 0.01);
      });
    });
  });

  it('covers the main truss, the secondary trusses and what stands between them', () => {
    const ids = [truss.memberResults[0].id, truss.secondary!.model.members[0].id, ...truss.system!.items.map((i) => `SYS-${i.group}`)];
    ids.forEach((id) => {
      const s = trussMemberSheet(trussModel, truss, id)!;
      expect(s, id).toBeDefined();
      expect(s.chk ?? s.tie, id).toBeDefined();
    });
    expect(trussMemberSheet(trussModel, truss, truss.secondary!.model.members[0].id)!.line).toMatch(/^ST/);
    expect(trussMemberSheet(trussModel, truss, 'none')).toBeUndefined();
  });

  it('knows which wind case a combination uses', () => {
    expect(comboParts({ id: 'x', name: '', D: 0.9, Lr: 0, W: 1.6, isStrength: true, wind: 'WL' })).toEqual([{ id: 'DL', factor: 0.9 }, { id: 'WL', factor: 1.6 }]);
  });
});

describe('supports of a truss', () => {
  const run = (over: object) => {
    const m = buildTrussModel({ ...INITIAL_TRUSS, ...over });
    const r = solve2DTruss(m);
    return { m, r, both: trussSupportDetails(m, r) };
  };

  it('pin and roller: standard holes on the left, slots and no thrust on the right', () => {
    const { m, r, both: [L, R] } = run({ support: 'pin-roller' });
    expect([L.slides, R.slides]).toEqual([false, true]);
    expect(L.hole.l).toBe(L.hole.w);
    expect(R.hole.l).toBe(R.hole.w + 2 * R.move);
    expect(R.move).toBe(rollerTravel(m, r));
    // Temperature alone: 1.2e-5 × 40 °C × 12 m = 5.8 mm
    expect(R.move).toBeGreaterThanOrEqual(10);
    // The end of a slot is as far from the plate edge as a round hole is
    expect(R.plateN).toBeCloseTo(L.plateN + (2 * R.move) / 10);
    expect(R.design.maxV.value).toBeLessThan(1);
    expect(L.design.dc).toBeLessThanOrEqual(1);
  });

  it('pin and pin: the same detail on both sides, both taking the thrust', () => {
    const { both: [L, R], r } = run({ support: 'pin-pin' });
    expect([L.slides, R.slides, R.move]).toEqual([false, false, 0]);
    expect(R.design.maxV.value).toBeGreaterThan(1);
    const all = trussSupportForces(r);
    expect(R.design.maxN.value).toBe(Math.max(...all.filter((l) => l.support === 'R').map((l) => l.N)));
  });

  it('a long span needs more travel', () => {
    expect(run({ span: 30, panels: 16 }).both[1].move).toBeGreaterThan(run({ span: 6 }).both[1].move);
  });

  it('draws rods, plate, slot and weld of both kinds', () => {
    const { both } = run({ support: 'pin-roller' });
    const svg = both.map((d) => trussSupportFigure(d, undefined, supportWords(d, (_, en) => en)));
    expect(svg[0]).toContain('Pin'.toLowerCase());
    expect(svg[0]).not.toContain('SLOT');
    expect(svg[1]).toContain(`SLOT ${both[1].hole.w}×${both[1].hole.l}`);
    expect(svg[1]).toContain('PTFE');
    svg.forEach((s, i) => {
      expect(s).toContain(`${both[i].inp.nBolts}-M${both[i].inp.boltD}`);
      expect(s).not.toContain('NaN');
    });
  });

  it('puts two or four rods on the plate', () => {
    const g = run({}).both[0].inp;
    expect(rodPositions({ ...g, nBolts: 4 })).toHaveLength(4);
    expect(rodPositions({ ...g, nBolts: 2 }).every((r) => r.v === 0)).toBe(true);
  });
});
