import { checkAISC360 } from '../aisc360';
import { describe, expect, it } from 'vitest';
import type { RoofInputs, RoofType, TrussInputs, TrussType } from '../../types/steel';
import {
  autoOptimizeRoofSections,
  buildRoofModel,
  exportRoofReactionsV1,
  localFrameMatrix,
  solve3DFEM,
  type RoofModel,
} from '../fem3dSolver';
import { getLoadCombinations } from '../loadCombinations';
import { getLoadWarnings } from '../loadLimits';
import {
  estimateRoofMembers,
  INITIAL_ROOF,
  INITIAL_TRUSS,
  MAX_ROOF_MEMBERS,
  parseProjectState,
} from '../projectSchema';
import { forcesAt } from '../memberLines';
import { parseRcTopColumnsJSON } from '../rcColumnsImport';
import { SEC_MAP, STEEL_GRADES } from '../sections';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';
import { APP_VERSION, ENGINE_REV } from '../../version';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';

const ROOF: RoofInputs = { ...INITIAL_ROOF, memberOverrides: {} };
const TRUSS: TrussInputs = { ...INITIAL_TRUSS };
const SHAPES: RoofType[] = ['gable', 'hip', 'leanto', 'manila', 'L', 'T'];
const TRUSSES: TrussType[] = ['pratt', 'howe', 'warren', 'fink', 'flat-pratt', 'mono', 'arch', 'scissors'];
const E = STEEL_GRADES.SS400.E * 1e4; // kg/m²
const near = (a: number, b: number, rel = 1e-3) => expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.abs(b) * rel + 1e-6);

/** Bending moment of element i at x/L = t */
const at = (line: Float64Array, i: number, t: number, len = 4) => forcesAt(line, i, t * len).M;

/** Straight beam along `dir`, loaded by self-weight only, meshed with n elements. */
function beam(opts: {
  L: number;
  n: number;
  dir?: [number, number, number];
  ends: 'simple' | 'fixed' | 'cantilever';
  secId?: string;
}): RoofModel {
  const { L, n, ends } = opts;
  const dir = opts.dir ?? [1, 0, 0];
  const secId = opts.secId ?? 'BOX-150x75x3.2';
  const nodes = Array.from({ length: n + 1 }, (_, i) => ({
    id: i,
    x: (dir[0] * L * i) / n,
    y: (dir[1] * L * i) / n,
    z: (dir[2] * L * i) / n,
  }));
  const fix = ends !== 'simple';
  const sup = (nodeId: number) => ({
    id: `S${nodeId}`, nodeId, x: nodes[nodeId].x, y: nodes[nodeId].y, z: nodes[nodeId].z,
    // A simple beam still needs one torsional restraint
    fixRx: fix || nodeId === 0, fixRy: fix, fixRz: fix,
  });
  return {
    inp: { ...ROOF, dlRoof: 0, dlCeil: 0, ll: 0, wl: 0 },
    nodes,
    supports: ends === 'cantilever' ? [sup(0)] : [sup(0), sup(n)],
    elems: Array.from({ length: n }, (_, i) => ({
      id: `e${i}`, group: 'rafter' as const, n1: i, n2: i + 1, L: L / n, secId, tribW: 0,
      designSpan: L, isOverhang: ends === 'cantilever',
    })),
  };
}

describe('B1-B3: beam theory', () => {
  const sec = SEC_MAP['BOX-150x75x3.2'];
  const EI = E * sec.Ix * 1e-8;
  const L = 4;

  it.each([1, 2, 5])('B1 simple beam, %i elements: M = wL²/8, δ = 5wL⁴/384EI', (n) => {
    const r = solve3DFEM(beam({ L, n, ends: 'simple' }));
    expect(r.stability.isStable).toBe(true);
    near(Math.max(...r.elemResults.map((e) => e.byCase.DL.Mux)), (sec.w * L * L) / 8);
    near(r.elemResults[0].chk.deflCm, ((5 * sec.w * L ** 4) / (384 * EI)) * 100);
    expect(r.elemResults[0].chk.deflAllowCm).toBeCloseTo(400 / 240, 6);
  });

  it.each([1, 2, 4])('B2 fixed-fixed beam, %i elements: ends −wL²/12, midspan +wL²/24', (n) => {
    if (n === 1) {
      const m = beam({ L, n, ends: 'fixed' });
      const f = solve3DFEM(m).lineByCase.DL;
      near(at(f, 0, 0), (-sec.w * L * L) / 12);
      near(at(f, 0, 0.5), (sec.w * L * L) / 24);
      near(at(f, 0, 1), (-sec.w * L * L) / 12);
      return;
    }
    const r = solve3DFEM(beam({ L, n, ends: 'fixed' }));
    const bmd = r.lineByCase.DL;
    near(at(bmd, 0, 0), (-sec.w * L * L) / 12);
    near(at(bmd, n / 2 - 1, 1, L / n), (sec.w * L * L) / 24);
    near(at(bmd, n - 1, 1, L / n), (-sec.w * L * L) / 12);
    near(r.elemResults[0].byCase.DL.Mux, (sec.w * L * L) / 12);
    near(r.elemResults[0].chk.deflCm, ((sec.w * L ** 4) / (384 * EI)) * 100);
  });

  it('bending moment is continuous across every internal node', () => {
    const bmd = solve3DFEM(beam({ L, n: 6, ends: 'fixed' })).lineByCase.DL;
    for (let i = 0; i < 5; i++) expect(at(bmd, i, 1, L / 6)).toBeCloseTo(at(bmd, i + 1, 0), 6);
  });

  it.each([
    ['level', [1, 0, 0]],
    ['skewed in 3D', [Math.cos(0.5) * Math.cos(0.7), Math.cos(0.5) * Math.sin(0.7), Math.sin(0.5)]],
  ] as Array<[string, [number, number, number]]>)('B3 cantilever %s: M = wL²/2, δ = wL⁴/8EI', (_n, dir) => {
    const r = solve3DFEM(beam({ L: 2, n: 4, dir, ends: 'cantilever' }));
    const w = sec.w * Math.hypot(dir[0], dir[1]);
    near(r.elemResults[0].byCase.DL.Mux, (w * 4) / 2);
    near(at(r.lineByCase.DL, 0, 0), (-w * 4) / 2);
    near(r.elemResults[0].chk.deflCm, ((w * 16) / (8 * EI)) * 100);
  });
});

describe('B4-B5: global equilibrium of all six roofs', () => {
  const cases = SHAPES.flatMap((s) => [true, false].map((p) => [s, p] as const));

  it.each([true, false])('B4 wind on a lean-to equals pressure × slope area along the slope normal (purlins %s)', (enablePurlin) => {
    const inp = { ...ROOF, roofType: 'leanto' as const, enablePurlin };
    const r = solve3DFEM(buildRoofModel(inp));
    const a = (inp.slopeDeg * Math.PI) / 180;
    const F = 0.6 * inp.wl * ((inp.W + 2 * inp.oh) / Math.cos(a)) * (inp.L + 2 * inp.oh);
    const R = Object.values(r.reactionsByCase.Wp).reduce((t, q) => [t[0] + q.Rx, t[1] + q.Rz], [0, 0]);
    expect(Math.abs(R[0] / (-F * Math.sin(a)) - 1)).toBeLessThan(0.01);
    expect(Math.abs(R[1] / (F * Math.cos(a)) - 1)).toBeLessThan(0.01);
  });

  it.each(cases)('B4 %s (purlins %s): reactions balance the applied load in X, Y and Z', (roofType, enablePurlin) => {
    const inp = { ...ROOF, roofType, enablePurlin };
    const model = buildRoofModel(inp);
    const r = solve3DFEM(model);
    expect(r.stability.isStable).toBe(true);
    const cos = Math.cos((inp.slopeDeg * Math.PI) / 180);
    // Applied resultants rebuilt here from the element list, independently of the solver's load vectors
    const applied = { DL: [0, 0, 0], Lr: [0, 0, 0], Wp: [0, 0, 0], Wm: [0, 0, 0] } as Record<string, number[]>;
    model.elems.forEach((e) => {
      const fr = localFrameMatrix(model.nodes[e.n1], model.nodes[e.n2]);
      const level = Math.abs(fr.ex[2]) < 1e-3;
      const proj = level ? cos : Math.hypot(fr.ex[0], fr.ex[1]);
      applied.DL[2] -= (SEC_MAP[e.secId].w + (inp.dlRoof + inp.dlCeil) * e.tribW) * e.L;
      applied.Lr[2] -= inp.ll * e.tribW * e.L * proj;
      // Eaves carry the edge of one slope, ridges the edges of two: wind stays normal to each slope
      const normals = e.roofNormal ? [e.roofNormal] : e.windNormals ?? [fr.ez];
      normals.forEach((n) => {
        for (let k = 0; k < 3; k++) {
          applied.Wp[k] -= (0.6 * inp.wl * e.tribW * e.L * n[k]) / normals.length;
          applied.Wm[k] += (0.85 * inp.wl * e.tribW * e.L * n[k]) / normals.length;
        }
      });
    });
    for (const [lc, load] of Object.entries(applied)) {
      const sum = [0, 0, 0];
      Object.values(r.reactionsByCase[lc]).forEach((q) => {
        sum[0] += q.Rx;
        sum[1] += q.Ry;
        sum[2] += q.Rz;
      });
      const tol = 1e-3 * Math.max(...load.map(Math.abs));
      for (let k = 0; k < 3; k++) expect(Math.abs(sum[k] + load[k])).toBeLessThanOrEqual(tol);
    }
  });

  it.each([true, false])('B4 gable (purlins %s): Lr total = Lr × plan area, DL cladding = DL × slope area', (enablePurlin) => {
    const inp = { ...ROOF, roofType: 'gable' as const, enablePurlin };
    const r = solve3DFEM(buildRoofModel(inp));
    const sum = (lc: string) => Object.values(r.reactionsByCase[lc]).reduce((s, q) => s + q.Rz, 0);
    const plan = (inp.W + 2 * inp.oh) * (inp.L + 2 * inp.oh);
    near(sum('Lr'), inp.ll * plan, 0.01);
    const slope = plan / Math.cos((inp.slopeDeg * Math.PI) / 180);
    near(sum('DL') - r.totalWeightKg, (inp.dlRoof + inp.dlCeil) * slope, 0.01);
  });

  it('B5 wind on a gable: vertical resultant = p × plan area, horizontal resultants cancel by symmetry', () => {
    const inp = { ...ROOF, roofType: 'gable' as const };
    const r = solve3DFEM(buildRoofModel(inp));
    const q = Object.values(r.reactionsByCase.Wm);
    const plan = (inp.W + 2 * inp.oh) * (inp.L + 2 * inp.oh);
    near(q.reduce((s, x) => s + x.Rz, 0), -0.85 * inp.wl * plan, 0.06);
    expect(Math.abs(q.reduce((s, x) => s + x.Rx, 0))).toBeLessThan(1e-3 * inp.wl * plan);
    expect(Math.abs(q.reduce((s, x) => s + x.Ry, 0))).toBeLessThan(1e-3 * inp.wl * plan);
  });
});

describe('B6: load combinations', () => {
  const table = (m: 'LRFD' | 'ASD', c: 'thai2566' | 'aisc' | 'both') =>
    getLoadCombinations(m, c).filter((x) => x.isStrength).map((x) => [x.D, x.Lr, x.W]);

  it('Ministerial Regulation 2566 clause 7 (strength)', () => {
    expect(table('LRFD', 'thai2566')).toEqual([
      [1.4, 1.7, 0], [1.05, 1.275, 1.6], [1.05, 1.275, -1.6], [0.9, 0, 1.6], [0.9, 0, -1.6],
    ]);
  });
  it('Ministerial Regulation 2566 clause 6 (working stress)', () => {
    expect(table('ASD', 'thai2566')).toEqual([
      [1, 1, 0], [1, 0.75, 0.75], [1, 0.75, -0.75], [0.6, 0, 1], [0.6, 0, -1],
    ]);
  });
  it('ASCE 7 uses strength-level wind', () => {
    expect(table('LRFD', 'aisc').slice(2)).toEqual([[1.2, 0.5, 1], [1.2, 0.5, -1], [0.9, 0, 1], [0.9, 0, -1]]);
    expect(table('ASD', 'aisc')[2]).toEqual([1, 0.75, 0.45]);
  });
  it('"both" scales the ASCE set to the same service-level wind and keeps ids unique', () => {
    expect(table('LRFD', 'both')).toContainEqual([1.2, 0.5, 1.6]);
    expect(table('ASD', 'both')).toContainEqual([1, 0.75, 0.72]);
    for (const m of ['LRFD', 'ASD'] as const) {
      const ids = getLoadCombinations(m, 'both').map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
  it('warns when loads are below the legal minimum, and the defaults are not', () => {
    expect(getLoadWarnings(INITIAL_ROOF)).toEqual([]);
    expect(getLoadWarnings(INITIAL_TRUSS)).toEqual([]);
    expect(getLoadWarnings({ ...INITIAL_ROOF, ll: 30, wl: 50, loadCode: 'thai2566' }).map((w) => w.field)).toEqual(['ll', 'wl']);
    expect(getLoadWarnings({ ...INITIAL_ROOF, ll: 30, wl: 50, loadCode: 'aisc' })).toEqual([]);
  });
});

describe('B7: purlins on a sloping roof bend about both axes', () => {
  it('Mx = w·cosθ·L²/8 and My = w·sinθ·L²/8 under gravity; wind bends the strong axis only', () => {
    const inp = { ...ROOF, roofType: 'gable' as const };
    const r = solve3DFEM(buildRoofModel(inp));
    const th = (inp.slopeDeg * Math.PI) / 180;
    const purlins = r.elemResults.filter((e) => e.group === 'purlin');
    expect(purlins.every((p) => p.roofNormal)).toBe(true);
    purlins.forEach((p) => {
      const w = p.sec.w + (inp.dlRoof + inp.dlCeil) * p.tribW;
      near(p.byCase.DL.Mux, (w * Math.cos(th) * p.L ** 2) / 8);
      near(p.byCase.DL.Muy, (w * Math.sin(th) * p.L ** 2) / 8);
      near(p.byCase.Wm.Mux, (0.85 * inp.wl * p.tribW * p.L ** 2) / 8);
      expect(p.byCase.Wm.Muy).toBeCloseTo(0, 6);
    });
  });
});

describe('B8: trusses', () => {
  it.each(TRUSSES.flatMap((t) => (['frame', 'truss'] as const).map((m) => [t, m] as const)))(
    '%s in %s mode balances vertical load, or is reported unstable',
    (type, modelMode) => {
      const inp = { ...TRUSS, type, modelMode, ptBot: 40 };
      const model = buildTrussModel(inp);
      const r = solve2DTruss(model);
      if (type === 'warren' && modelMode === 'truss') {
        // Mid-panel chord joints of this layout have no web member, so pinned bars form a mechanism
        expect(r.stability.isStable).toBe(false);
        expect(r.allPass).toBe(false);
        return;
      }
      expect(r.stability.isStable).toBe(true);
      expect(r.deflCm).toBeLessThan(10);
      const cladding = model.members.filter((m) => m.tribH > 0);
      const dl =
        r.weightOne +
        cladding.reduce((s, m) => s + (inp.dlRoof + inp.dlCeil) * m.L * inp.spacing, 0) +
        40 * (model.botIds.length - 2);
      near(r.reactByCase.DL.left.Rz + r.reactByCase.DL.right.Rz, dl);
      near(r.reactByCase.Lr.left.Rz + r.reactByCase.Lr.right.Rz, inp.ll * inp.spacing * (inp.span + 2 * inp.oh));
    }
  );

  it.each(TRUSSES.filter((t) => t !== 'warren'))('%s: pinned and frame models agree on chord force with an overhang', (type) => {
    const chord = (modelMode: 'truss' | 'frame') => {
      const r = solve2DTruss(buildTrussModel({ ...TRUSS, type, modelMode }));
      return Math.max(...r.memberResults.filter((m) => m.group === 'bc').map((m) => m.byCase.U1.P));
    };
    near(chord('truss'), chord('frame'), 0.03);
  });

  it('pinned mode designs the overhang tail as a cantilever', () => {
    const inp = { ...TRUSS, modelMode: 'truss' as const };
    const r = solve2DTruss(buildTrussModel(inp));
    const tail = r.memberResults.find((m) => m.isOH)!;
    near(tail.byCase.Lr.M, (inp.ll * inp.spacing * inp.oh ** 2) / 2);
  });

  it.each(TRUSSES)('%s has no duplicated members', (type) => {
    for (const edgeH of [0, 0.5]) {
      const keys = buildTrussModel({ ...TRUSS, type, edgeH }).members.map((m) => [m.n1, m.n2].sort((a, b) => a - b).join('_'));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('member deflection is measured over the whole span', () => {
  it('every segment of a rafter reports the same span and deflection', () => {
    const model = buildRoofModel({ ...ROOF, roofType: 'leanto' });
    const r = solve3DFEM(model);
    const mid = r.elemResults.filter(
      (e) => e.group === 'rafter' && !e.isOverhang && Math.abs(model.nodes[e.n1].y - 6) < 0.05
    );
    expect(mid.length).toBeGreaterThan(3);
    const slopeLen = 8 / Math.cos((25 * Math.PI) / 180);
    mid.forEach((e) => near(e.chk.deflSpanM, slopeLen));
    expect(new Set(mid.map((e) => e.chk.deflCm.toFixed(6))).size).toBe(1);
  });
  it('the ridge is measured between king posts and the eave between columns', () => {
    const r = solve3DFEM(buildRoofModel({ ...ROOF, roofType: 'gable' }));
    const max = (g: string) =>
      Math.max(...r.elemResults.filter((e) => e.group === g && !e.isOverhang).map((e) => e.chk.deflSpanM));
    near(max('ridge'), 4);
    near(max('eave'), 8); // transverse tie beam
  });
});

describe('one pass/fail rule everywhere', () => {
  const report = (inp: RoofInputs) => {
    const roofModel = buildRoofModel(inp);
    const roofResult = solve3DFEM(roofModel);
    return {
      roofResult,
      html: buildSteelFullCalcReportHTML({
        mode: 'roof', roofModel, roofResult, exchange: exportRoofReactionsV1(roofModel, roofResult), detailed: true,
      }),
    };
  };
  const headline = (html: string) => html.slice(html.indexOf('Max D/C ='), html.indexOf('Max D/C =') + 260);

  it('the report says FAIL when D/C ≤ 1 but deflection fails', () => {
    const { roofResult, html } = report({ ...ROOF, ll: 30, wl: 50 });
    expect(roofResult.maxDC).toBeLessThan(1);
    expect(roofResult.elemResults.some((e) => !e.pass)).toBe(true);
    expect(roofResult.allPass).toBe(false);
    expect(headline(html)).toContain('FAIL');
    expect(html).toContain('ต่ำกว่าค่าขั้นต่ำ');
  });

  it('a combination that fails slenderness is not hidden by a higher passing D/C', () => {
    const r = solve3DFEM(
      buildRoofModel({ ...ROOF, roofType: 'leanto', sections: { ...ROOF.sections, eave: 'C-100x50x20x2.3' } })
    );
    const strength = r.combos.filter((c) => c.isStrength);
    const checks = r.elemResults.map((e) =>
      strength.map((c) => checkAISC360(e, e.sec, e.byCase[c.id], r.grade, 'LRFD', 0))
    );
    r.elemResults.forEach((e, i) => {
      expect(e.pass).toBe(checks[i].every((c) => c.pass) && e.chk.deflPass);
    });
    expect(r.maxDC).toBeCloseTo(Math.max(...checks.flat().map((c) => c.dc)), 10);
  });

  it.each(SHAPES)('Auto-Pass on %s ends with every check passing', (roofType) => {
    const inp = { ...ROOF, roofType };
    const opt = autoOptimizeRoofSections(inp);
    expect(opt.allPass).toBe(true);
    const { roofResult, html } = report({ ...inp, sections: opt.nextSections });
    expect(roofResult.allPass).toBe(true);
    expect(headline(html)).toContain('PASS');
  });
});

describe('untrusted project files', () => {
  const evil = '<img src=x onerror=alert(1)>';

  it('replaces non-numeric, out-of-range and unknown values and lists them', () => {
    const p = parseProjectState(
      {
        version: 'v0.9.8',
        module: 'roof',
        roofInp: {
          W: 315, L: '12', purSp: evil, slopeDeg: null, roofType: evil, enablePurlin: false,
          sections: { eave: evil, rafter: 'constructor' }, memberOverrides: { [evil]: 'BOX-100x50x3.2', RF1: evil },
          customSupports: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: evil, y: 1 }],
        },
        trussInp: { panels: 7.4, span: Infinity },
      }
    );
    const { roofInp, trussInp } = p.state;
    expect(roofInp.W).toBe(40);
    expect(roofInp.L).toBe(12);
    expect(roofInp.purSp).toBe(INITIAL_ROOF.purSp);
    expect(roofInp.roofType).toBe(INITIAL_ROOF.roofType);
    expect(roofInp.sections).toEqual(INITIAL_ROOF.sections);
    expect(roofInp.memberOverrides).toEqual({});
    expect(roofInp.customSupports).toHaveLength(1);
    expect(trussInp.panels).toBe(7);
    expect(trussInp.span).toBe(INITIAL_TRUSS.span);
    expect(p.issues).toEqual(expect.arrayContaining(['W', 'purSp', 'sections.eave', 'sections.rafter', 'memberOverrides', 'customSupports', 'span']));
    expect(p.needsRecheck).toBe(true);
    expect(JSON.stringify(p.state)).not.toContain('onerror');
  });

  it('keeps a valid project unchanged', () => {
    const state = { version: APP_VERSION, engineRev: ENGINE_REV, projectId: 'project-1', module: 'truss' as const, roofInp: { ...INITIAL_ROOF, ll: 30 }, trussInp: { ...INITIAL_TRUSS } };
    const p = parseProjectState(JSON.parse(JSON.stringify(state)));
    expect(p).toEqual({ state, issues: [], needsRecheck: false });
  });

  it('the report escapes markup even when a bad value reaches it directly', () => {
    const roofModel = buildRoofModel({ ...ROOF, enablePurlin: false, projectName: evil, engineer: evil });
    const roofResult = solve3DFEM(roofModel);
    const bad = { ...roofModel, inp: { ...roofModel.inp, purSp: evil as unknown as number, rafSp: evil as unknown as number } };
    const html = buildSteelFullCalcReportHTML({
      mode: 'roof', roofModel: bad, roofResult, exchange: exportRoofReactionsV1(roofModel, roofResult), detailed: true,
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('rejects RC column files with non-numeric coordinates', () => {
    const file = (x: unknown) =>
      JSON.stringify({ schema: 'buildsmart.rc-columns.v1', columns: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x, y: 5 }] });
    expect(() => parseRcTopColumnsJSON(file(evil))).toThrow();
    expect(parseRcTopColumnsJSON(file(8)).planBounds).toEqual({ minX: 0, minY: 0, maxX: 8, maxY: 5 });
  });

  it('refuses models that would freeze the page, and the estimate is close to the real count', () => {
    expect(() => parseProjectState({ roofInp: { W: 40, L: 80, rafSp: 0.6, purSp: 0.5 } })).toThrow();
    for (const roofType of SHAPES) {
      const inp = { ...ROOF, roofType, W: 12, L: 24 };
      const real = buildRoofModel(inp).elems.length;
      const est = estimateRoofMembers(inp);
      expect(est).toBeGreaterThan(real * 0.75);
      expect(est).toBeLessThan(real * 1.8);
    }
    expect(estimateRoofMembers(ROOF)).toBeLessThan(MAX_ROOF_MEMBERS);
  });

  it('asks for a recheck when the engine revision differs, whatever the app version says', () => {
    expect(APP_VERSION).toBe('v0.1.0');
    expect(parseProjectState({ version: 'v0.9.8' }).needsRecheck).toBe(true);
    expect(parseProjectState({ version: 'v0.1.0', engineRev: ENGINE_REV - 1 }).needsRecheck).toBe(true);
    expect(parseProjectState({ version: 'v0.9.8', engineRev: ENGINE_REV }).needsRecheck).toBe(false);
  });
});
