import { describe, expect, it } from 'vitest';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { buildRoofModel, solve3DFEM } from '../fem3dSolver';
import { arrowPoints, roofCladding, trussCladding, type Cladding } from '../loadCladding';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';
import type { RoofInputs, TrussInputs } from '../../types/steel';

const total = (c: Cladding, id: string) => {
  const view = c.cases.find((k) => k.id === id)!;
  return c.faces.reduce((s, f) => c.load(view, f).total.map((v, i) => v + s[i]), [0, 0, 0]);
};

describe('load cladding on roofs', () => {
  it.each(['hip', 'gable', 'leanto', 'manila', 'L', 'T'] as const)('%s: the skin covers the eave line and carries the entered loads', (roofType) => {
    const inp: RoofInputs = { ...INITIAL_ROOF, roofType, W: 8, L: 12, oh: 0.8, slopeDeg: 30, wingW: 4, wingL: 5, dlRoof: 20, dlCeil: 10, ll: 50, wl: 60 };
    const c = roofCladding(buildRoofModel(inp));
    const plan = (8 + 1.6) * (12 + 1.6) + (roofType === 'L' || roofType === 'T' ? 5 * (4 + 1.6) : 0);
    const slope = plan / Math.cos(Math.PI / 6);
    expect(c.faces.reduce((s, f) => s + f.area, 0)).toBeCloseTo(slope, 1);
    expect(total(c, 'DL')[2]).toBeCloseTo(-30 * slope, 0);
    expect(total(c, 'Lr')[2]).toBeCloseTo(-50 * plan, 0);
    // Pressure is normal to the slopes, so its vertical part is the pressure times the plan area
    expect(total(c, 'Wp')[2]).toBeCloseTo(-60 * 0.6 * plan, 0);
    expect(total(c, 'Wm')[2]).toBeCloseTo(60 * 0.85 * plan, 0);
    c.faces.forEach((f) => arrowPoints(f, 1.5).forEach((p) => {
      const q = f.pieces[0][0];
      expect(Math.abs(p.reduce((s, v, i) => s + (v - q[i]) * f.normal[i], 0))).toBeLessThan(1e-6);
    }));
  });

  it('matches the live load the frame is analysed with', () => {
    const inp: RoofInputs = { ...INITIAL_ROOF, roofType: 'gable', W: 8, L: 12, oh: 0.6 };
    const model = buildRoofModel(inp);
    const run = solve3DFEM(model);
    const lr = { id: 'Lr' };

    const sum = Object.values(run.reactionsByCase[lr.id]).reduce((s, r) => s + r.Rz, 0);
    expect(sum / -total(roofCladding(model), 'Lr')[2]).toBeCloseTo(1, 1);
  });
});

describe('load cladding on trusses', () => {
  const inp: TrussInputs = { ...INITIAL_TRUSS, type: 'pratt', span: 12, rise: 2, oh: 0.6, spacing: 4, nBays: 5 };
  it('covers the top chords between the first and last truss', () => {
    const model = buildTrussModel(inp);
    const c = trussCladding(model);
    expect(c.faces).toHaveLength(2);
    expect(total(c, 'Lr')[2]).toBeCloseTo(-inp.ll * 13.2 * 16, 3);
    // One inner truss carries one bay of it
    const run = solve2DTruss(model);
    const lr = { id: 'Lr' };
    expect(run.reactByCase[lr.id].left.Rz + run.reactByCase[lr.id].right.Rz).toBeCloseTo(-total(c, 'Lr')[2] / 4, 1);
  });
  it('gives one face to each panel of an arch and a strip to a single truss', () => {
    expect(trussCladding(buildTrussModel({ ...inp, type: 'arch' })).faces.length).toBeGreaterThan(5);
    expect(total(trussCladding(buildTrussModel({ ...inp, nBays: 1 })), 'Lr')[2]).toBeCloseTo(-inp.ll * 13.2 * 4, 3);
  });
  it('windward and leeward slopes differ, and only the uniform cases stay without distribution by face', () => {
    const c = trussCladding(buildTrussModel({ ...inp, rise: 4 }));
    const v = c.faces.map((f) => c.load(c.cases.find((k) => k.id === 'X+d')!, f).value);
    expect(v[0]).toBeGreaterThan(v[1]);
    expect(trussCladding(buildTrussModel({ ...inp, windByFace: false })).cases).toHaveLength(4);
  });
});
