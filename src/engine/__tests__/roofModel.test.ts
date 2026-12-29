import { describe, expect, it } from 'vitest';
import type { RoofAnalysisResult, RoofInputs, RoofType } from '../../types/steel';
import { autoOptimizeRoofSections, buildRoofModel, exportRoofReactionsV1, solve3DFEM, type RoofModel } from '../fem3dSolver';
import { INITIAL_ROOF, INITIAL_TRUSS, parseProjectState } from '../projectSchema';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';
import { autoOptimizeTrussSections, buildTrussModel, exportTrussReactionsV1, solve2DTruss } from '../truss2dSolver';

const ROOF: RoofInputs = { ...INITIAL_ROOF, memberOverrides: {} };
const SHAPES: RoofType[] = ['gable', 'hip', 'leanto', 'manila', 'L', 'T'];

/** Every defect of the member network, found from coordinates alone and independently of the generator. */
function networkDefects(m: RoofModel): string[] {
  const out: string[] = [];
  const pt = (n: number) => [m.nodes[n].x, m.nodes[n].y, m.nodes[n].z];
  const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const degree = m.nodes.map(() => [] as string[]);
  m.elems.forEach((e) => [e.n1, e.n2].forEach((n) => degree[n].push(e.group)));
  const held = new Set(m.supports.map((s) => s.nodeId));
  const tips = new Set(m.elems.filter((e) => e.isOverhang).flatMap((e) => [e.n1, e.n2]));
  degree.forEach((groups, n) => {
    if (groups.length === 0) out.push(`node ${n} has no member`);
    else if (groups.length === 1 && !held.has(n) && !tips.has(n)) out.push(`${groups[0]} ends in the air at ${pt(n)}`);
    else if (groups.every((g) => g === 'purlin')) out.push(`purlins without a rafter at ${pt(n)}`);
  });
  const segs = m.elems.map((e) => ({ e, a: pt(e.n1), b: pt(e.n2) }));
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const p = segs[i];
      const q = segs[j];
      if ([0, 1, 2].some((k) => Math.min(p.a[k], p.b[k]) > Math.max(q.a[k], q.b[k]) + 0.01 || Math.min(q.a[k], q.b[k]) > Math.max(p.a[k], p.b[k]) + 0.01)) continue;
      const d1 = sub(p.b, p.a);
      const d2 = sub(q.b, q.a);
      const share = [p.e.n1, p.e.n2].filter((n) => n === q.e.n1 || n === q.e.n2);
      const cos = dot(d1, d2) / (p.e.L * q.e.L);
      if (share.length) {
        const from = (s: typeof p) => (s.e.n1 === share[0] ? sub(s.b, s.a) : sub(s.a, s.b));
        if (dot(from(p), from(q)) / (p.e.L * q.e.L) > 0.99995) out.push(`${p.e.id} lies on ${q.e.id}`);
        continue;
      }
      // Sampled distance between the two segments
      let gap = Infinity;
      const den = 1 - cos * cos;
      const r = sub(p.a, q.a);
      const cand: Array<[number, number]> = [];
      if (den > 1e-6) {
        const [A, E, B, C, F] = [dot(d1, d1), dot(d2, d2), dot(d1, d2), dot(d1, r), dot(d2, r)];
        cand.push([(B * F - C * E) / (A * E - B * B), (A * F - B * C) / (A * E - B * B)]);
      }
      for (const s of [0, 1]) cand.push([s, dot(sub([p.a[0] + s * d1[0], p.a[1] + s * d1[1], p.a[2] + s * d1[2]], q.a), d2) / dot(d2, d2)]);
      for (const t of [0, 1]) cand.push([dot(sub([q.a[0] + t * d2[0], q.a[1] + t * d2[1], q.a[2] + t * d2[2]], p.a), d1) / dot(d1, d1), t]);
      for (const [s, t] of cand) {
        if (s < 0 || s > 1 || t < 0 || t > 1) continue;
        gap = Math.min(gap, Math.hypot(...[0, 1, 2].map((k) => r[k] + s * d1[k] - t * d2[k])));
      }
      if (gap < 0.01) out.push(`${p.e.id} crosses ${q.e.id} without a joint near ${p.a.map((v) => v.toFixed(2))}`);
    }
  }
  return out;
}

const planArea = (i: RoofInputs): number => {
  const wing = i.roofType === 'L' || i.roofType === 'T' ? i.wingL! * (i.wingW! + 2 * i.oh) : 0;
  return (i.W + 2 * i.oh) * (i.L + 2 * i.oh) + wing;
};

const variants: Array<[string, Partial<RoofInputs>]> = [
  ['8×12', {}],
  ['12×8 (W > L)', { W: 12, L: 8 }],
  ['9×9 square', { W: 9, L: 9, colSp: 3 }],
  ['6×9 with struts', { W: 6, L: 9, diagStrut: true, wingW: 3.5, wingL: 4, colSp: 3 }],
  ['11×7 with struts, no overhang', { W: 11, L: 7, oh: 0, diagStrut: true, colSp: 3.5 }],
  ['no purlins', { enablePurlin: false }],
  ['odd sizes', { W: 7.35, L: 13.1, rafSp: 1.05, purSp: 0.9, wingW: 5.2, wingL: 6.7, colSp: 3.7, slopeDeg: 33, oh: 1.1 }],
  ['odd sizes, W > L', { W: 14.3, L: 8.45, rafSp: 0.95, purSp: 1.15, wingW: 6.1, wingL: 7.7, colSp: 4.3, slopeDeg: 17 }],
  ['wing as wide as the body', { W: 8, L: 12, wingW: 8, wingL: 6 }],
  ['wing as wide as the body, W > L', { W: 12, L: 7, wingW: 7, wingL: 6 }],
];

describe('B11: member network of every roof shape', () => {
  it.each(SHAPES.flatMap((s) => variants.map(([name, v]) => [s, name, v] as const)))(
    '%s %s: no loose end, no crossing without a joint, stable, and the full roof area is carried',
    (roofType, _name, v) => {
      const inp = { ...ROOF, roofType, ...v };
      const model = buildRoofModel(inp);
      expect(networkDefects(model)).toEqual([]);
      expect(model.issues).toEqual([]);
      const r = solve3DFEM(model);
      expect(r.stability.warnings).toEqual([]);
      const lr = Object.values(r.reactionsByCase.Lr).reduce((s, q) => s + q.Rz, 0);
      const ratio = lr / (inp.ll * planArea(inp));
      expect(ratio).toBeGreaterThan(0.97);
      expect(ratio).toBeLessThan(1.03);
    }
  );
});

const sumR = (r: RoofAnalysisResult, lc: string) =>
  Object.values(r.reactionsByCase[lc]).reduce((s, q) => [s[0] + q.Rx, s[1] + q.Ry, s[2] + q.Rz], [0, 0, 0]);

describe('B9: horizontal restraint of the column heads', () => {
  const gable = (over: Partial<RoofInputs>) => {
    const model = buildRoofModel({ ...ROOF, roofType: 'gable', ...over });
    return { model, r: solve3DFEM(model) };
  };
  /** Horizontal force on the left column and axial force in the tie beam of the inner frame at y = 4 */
  const frame = ({ model, r }: ReturnType<typeof gable>) => {
    const s = model.supports.find((c) => c.x === 0 && Math.abs(c.y - 4) < 0.01)!;
    const tie = r.elemResults.find(
      (e) => e.group === 'eave' && [e.n1, e.n2].every((n) => Math.abs(model.nodes[n].y - 4) < 0.01 && model.nodes[n].z === 0)
    )!;
    return { thrust: r.reactionsByCase.SLS[s.id].Rx, tie: tie.byCase.SLS.Pu };
  };

  it('is pinned by default, and the columns take the thrust instead of the tie beam', () => {
    const f = frame(gable({}));
    expect(gable({}).model.supports.every((s) => s.type === 'pin')).toBe(true);
    expect(f.thrust).toBeGreaterThan(300);
    expect(Math.abs(f.tie)).toBeLessThan(0.1 * f.thrust);
  });

  it('on rollers the far columns take no thrust, the tie beam takes it over, and the forces still balance', () => {
    const pinned = frame(gable({}));
    const g = gable({ supportMode: 'roller' });
    expect(g.r.stability.isStable).toBe(true);
    g.model.supports.filter((s) => s.x > 0.1).forEach((s) => {
      expect(s.type).toBe('rollerX');
      expect(Math.abs(g.r.reactionsByCase.SLS[s.id].Rx)).toBeLessThan(0.01);
    });
    // All thrust of the row must now cross the building in the ties: Σ tie = Σ pinned thrust, within the stiffness of the eaves
    expect(frame(g).tie).toBeGreaterThan(0.75 * pinned.thrust);
    expect(frame(g).tie).toBeLessThan(1.25 * pinned.thrust);
    const [x, y, z] = sumR(g.r, 'SLS');
    expect(Math.abs(x)).toBeLessThan(1e-3 * z);
    expect(Math.abs(y)).toBeLessThan(1e-3 * z);
    expect(z).toBeCloseTo(sumR(gable({}).r, 'SLS')[2], 1);
  });

  it('a spring gives F = k·u, tends to the pin when stiff, and lets the thrust fall as it softens', () => {
    const g = gable({ supportMode: 'spring', supportK: 350 });
    g.model.supports.forEach((s) => {
      const u = g.r.dispByCase.SLS;
      expect(g.r.reactionsByCase.SLS[s.id].Rx).toBeCloseTo(-350 * 100 * u[s.nodeId * 6], 1);
      expect(g.r.reactionsByCase.SLS[s.id].Ry).toBeCloseTo(-350 * 100 * u[s.nodeId * 6 + 1], 1);
    });
    const thrust = [1e8, 5000, 350, 10].map((supportK) => frame(gable({ supportMode: 'spring', supportK })).thrust);
    expect(thrust[0] / frame(gable({})).thrust).toBeGreaterThan(0.95);
    for (let i = 1; i < thrust.length; i++) expect(thrust[i]).toBeLessThan(thrust[i - 1]);
  });

  it('one column can be set on its own, and keeps the setting when the column spacing changes', () => {
    const over = { supportOverrides: { 'C@800,0': 'rollerX' as const } };
    for (const colSp of [4, 6, 3]) {
      const { model } = gable({ ...over, colSp });
      expect(model.supports.filter((s) => s.type === 'rollerX').map((s) => [s.x, s.y])).toEqual([[8, 0]]);
    }
  });

  it('reports a mechanism when nothing holds the roof sideways', () => {
    const { model } = gable({});
    const all = Object.fromEntries(model.supports.map((s) => [s.key!, 'rollerXY' as const]));
    const { r } = gable({ supportOverrides: all });
    expect(r.stability.isStable).toBe(false);
    expect(r.allPass).toBe(false);
  });

  it.each(SHAPES.flatMap((s) => [[8, 12], [12, 8]].map(([W, L]) => [s, W, L] as const)))(
    'roller and spring options keep %s %i×%i stable', (roofType, W, L) => {
      for (const supportMode of ['roller', 'spring'] as const) {
        const r = solve3DFEM(buildRoofModel({ ...ROOF, roofType, W, L, supportMode }));
        expect(r.stability.isStable).toBe(true);
      }
    }
  );
});

describe('B10: imported columns are all used, or named in an error', () => {
  const at = (pts: Array<[number, number]>) => pts.map(([x, y], i) => ({ id: `C${i + 1}`, label: `C${i + 1}`, x, y }));
  const corners: Array<[number, number]> = [[0, 0], [8, 0], [0, 12], [8, 12]];
  const layouts: Array<[string, Array<[number, number]>]> = [
    ['corners only', corners],
    ['a column in the middle of the building', [...corners, [4, 6]]],
    ['interior columns off the frame lines', [...corners, [2.7, 3.35], [5.2, 8.9]]],
    ['columns on the short sides', [...corners, [4, 0], [3.1, 12]]],
    ['columns 10 cm off the edge', [[0.1, 0], [8, 0.08], [0, 11.9], [7.9, 12], [0.1, 6], [7.9, 6.1]]],
    ['uneven rows on the two sides', [...corners, [0, 4], [8, 4.1], [0, 7], [8, 8.3], [4, 4.05]]],
  ];

  it.each(SHAPES.flatMap((s) => layouts.map(([name, l]) => [s, name, l] as const)))(
    '%s, %s: support count = imported count, connected and stable', (roofType, _name, pts) => {
      const model = buildRoofModel({ ...ROOF, roofType, customSupports: at(pts) });
      expect(model.supports).toHaveLength(pts.length);
      expect(new Set(model.supports.map((s) => s.nodeId)).size).toBe(pts.length);
      expect(model.issues!.filter((i) => i.level === 'error')).toEqual([]);
      expect(networkDefects(model)).toEqual([]);
      const r = solve3DFEM(model);
      expect(r.stability.isStable).toBe(true);
      const file = exportRoofReactionsV1(model, r);
      pts.forEach(([x, y], i) => expect(file.supports[i]).toMatchObject({ label: `C${i + 1}`, x, y, restraint: 'pin' }));
    }
  );

  it('works the same when W > L', () => {
    const pts: Array<[number, number]> = [[0, 0], [12, 0], [0, 8], [12, 8], [6, 0], [6, 8], [5.5, 4], [0, 4]];
    for (const roofType of ['hip', 'manila', 'L', 'T'] as const) {
      const model = buildRoofModel({ ...ROOF, roofType, W: 12, L: 8, customSupports: at(pts) });
      expect(model.supports).toHaveLength(8);
      expect(networkDefects(model)).toEqual([]);
      expect(solve3DFEM(model).stability.isStable).toBe(true);
    }
  });

  it('uses columns under the wing of an L or T roof and adds none of its own', () => {
    const pts: Array<[number, number]> = [...corners, [8, 4], [13, 0], [13, 4], [10.5, 0], [10.5, 4], [11, 2]];
    const model = buildRoofModel({ ...ROOF, roofType: 'L', customSupports: at(pts) });
    expect(model.supports.map((s) => s.label)).toEqual(at(pts).map((p) => p.label));
    expect(networkDefects(model)).toEqual([]);
  });

  it('names columns outside the roof and refuses to call the roof passing', () => {
    const inp = { ...ROOF, customSupports: at([...corners, [9.5, 6], [4, -2]]) };
    const model = buildRoofModel(inp);
    expect(model.supports).toHaveLength(4);
    const err = model.issues!.find((i) => i.level === 'error')!;
    expect(err.th).toContain('C5, C6');
    expect(err.th).toContain('2 จาก 6');
    const r = solve3DFEM(model);
    expect(r.allPass).toBe(false);
    expect(r.stability.warnings.join()).toContain('C5, C6');
  });

  it('never invents columns when none of the imported ones fit', () => {
    const model = buildRoofModel({ ...ROOF, customSupports: at([[30, 30], [40, 40]]) });
    expect(model.supports).toHaveLength(0);
    expect(solve3DFEM(model).allPass).toBe(false);
  });

  it('reports two columns at the same position', () => {
    const model = buildRoofModel({ ...ROOF, customSupports: at([...corners, [0, 0]]) });
    expect(model.supports).toHaveLength(4);
    expect(model.issues!.some((i) => i.level === 'error' && i.th.includes('C5'))).toBe(true);
  });
});

describe('section overrides follow the member, not its running number', () => {
  const SEC = 'BOX-150x75x3.2';
  const pick = (m: RoofModel, y: number) =>
    m.elems.find((e) => e.group === 'rafter' && !e.isOverhang && [e.n1, e.n2].every((n) => Math.abs(m.nodes[n].y - y) < 0.01 && m.nodes[n].x < 4.01))!;

  it('stays on the same rafter when purlin and column spacing change', () => {
    const base = { ...ROOF, roofType: 'gable' as const };
    const key = pick(buildRoofModel(base), 6).key!;
    for (const v of [{}, { purSp: 0.7 }, { colSp: 6 }, { diagStrut: true }, { rafSp: 2 }]) {
      const m = buildRoofModel({ ...base, ...v, memberOverrides: { [key]: SEC } });
      const hit = m.elems.filter((e) => e.isOverridden);
      expect(hit).toHaveLength(1);
      expect(hit[0].secId).toBe(SEC);
      expect(hit[0].group).toBe('rafter');
      expect(m.nodes[hit[0].n1].y).toBeCloseTo(6, 6);
    }
  });

  it('is reported, not moved to another member, when the rafter is gone', () => {
    const base = { ...ROOF, roofType: 'gable' as const };
    const key = pick(buildRoofModel(base), 1.2).key!;
    const m = buildRoofModel({ ...base, rafSp: 1.7, memberOverrides: { [key]: SEC } });
    expect(m.elems.some((e) => e.isOverridden)).toBe(false);
    expect(m.issues!.some((i) => i.level === 'info' && i.th.includes('1 รายการ'))).toBe(true);
  });

  it('survives Auto-Pass, which reports an override that is too weak', () => {
    const base = { ...ROOF, roofType: 'gable' as const };
    const key = pick(buildRoofModel(base), 6).key!;
    const strong = autoOptimizeRoofSections({ ...base, memberOverrides: { [key]: SEC } });
    expect(strong.allPass).toBe(true);
    const weak = autoOptimizeRoofSections({ ...base, memberOverrides: { [key]: 'L-50x50x4' } });
    expect(weak.allPass).toBe(false);
    expect(weak.overriddenFails).toBeGreaterThan(0);
  });

  it('project files keep valid support and override settings and drop the rest', () => {
    const roofInp = {
      ...INITIAL_ROOF, supportMode: 'spring', supportK: 500,
      supportOverrides: { 'C@800,0': 'rollerX', 'C@0,0': 'glue', '<b>': 'pin' },
      memberOverrides: { 'rafter@200,600,93': SEC, RF12: SEC },
    };
    const p = parseProjectState({ roofInp });
    expect(p.state.roofInp).toMatchObject({
      supportMode: 'spring', supportK: 500,
      supportOverrides: { 'C@800,0': 'rollerX' }, memberOverrides: { 'rafter@200,600,93': SEC },
    });
    expect(p.issues).toEqual(expect.arrayContaining(['supportOverrides', 'memberOverrides']));
  });
});

describe('lateral bracing of the truss bottom chord', () => {
  const bc = (bcBraceM: number | undefined) => {
    const inp = { ...INITIAL_TRUSS, bcBraceM };
    const res = solve2DTruss(buildTrussModel(inp));
    return res.memberResults.filter((m) => m.group === 'bc').reduce((a, b) => (a.dc > b.dc ? a : b));
  };
  it('buckling length is the brace spacing, and the whole span when there is no brace', () => {
    expect(bc(1.5).chk.Lby).toBeCloseTo(150, 6);
    expect(bc(3).chk.Lby).toBeCloseTo(300, 6);
    expect(bc(0).chk.Lby).toBeCloseTo(1200, 6);
    expect(bc(undefined).chk.Lby).toBeCloseTo(1200, 6);
    expect(bc(3).chk.KLr).toBeCloseTo(2 * bc(1.5).chk.KLr, 3);
  });
  it('an unbraced chord in uplift compression fails, and Auto-Pass checks the same length', () => {
    expect(bc(0).chk.isComp).toBe(true);
    expect(bc(0).pass).toBe(false);
    const opt = autoOptimizeTrussSections({ ...INITIAL_TRUSS, bcBraceM: 6 });
    expect(opt.allPass).toBe(true);
    const re = solve2DTruss(buildTrussModel({ ...INITIAL_TRUSS, bcBraceM: 6, sections: opt.nextSections }));
    expect(re.allPass).toBe(true);
  });
});

describe('the report states the support assumptions', () => {
  const html = (over: Partial<RoofInputs>) => {
    const roofModel = buildRoofModel({ ...ROOF, ...over });
    const roofResult = solve3DFEM(roofModel);
    const exchange = exportRoofReactionsV1(roofModel, roofResult);
    return { exchange, text: buildSteelFullCalcReportHTML({ mode: 'roof', roofModel, roofResult, exchange, detailed: false }) };
  };
  it('names the restraint, the stiffness and the largest thrust', () => {
    const pin = html({});
    const h = Math.max(...pin.exchange.supports.map((s) => s.envelope.maxHorizontalKgf)).toFixed(0);
    expect(pin.text).toContain('Pin ยึดแน่น 8 ต้น');
    expect(pin.text).toContain(`${h} kgf ต่อต้น`);
    const spring = html({ supportMode: 'spring', supportK: 420, supportOverrides: { 'C@0,0': 'pin' } });
    expect(spring.text).toContain('Spring ตามความแข็งเสา 7 ต้น');
    expect(spring.text).toContain('k = 420');
  });
  it('names the brace spacing of the truss bottom chord', () => {
    const report = (bcBraceM: number) => {
      const trussModel = buildTrussModel({ ...INITIAL_TRUSS, bcBraceM });
      const trussResult = solve2DTruss(trussModel);
      return buildSteelFullCalcReportHTML({
        mode: 'truss', trussModel, trussResult, exchange: exportTrussReactionsV1(trussModel, trussResult), detailed: false,
      });
    };
    expect(report(3)).toContain('ค้ำข้างไม่ห่างกว่า <strong>3 ม.');
    expect(report(0)).toContain('ไม่มีค้ำข้าง');
  });
});
