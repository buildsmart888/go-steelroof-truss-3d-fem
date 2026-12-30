import { describe, expect, it } from 'vitest';
import type { RoofInputs } from '../../types/steel';
import { runRoof } from '../analysis';
import { buildDrawingSheets } from '../drawingSheets';
import { buildRoofDXF } from '../dxfExporter';
import { INITIAL_ROOF, parseProjectState } from '../projectSchema';
import { longestRafter } from '../roofBridge';
import { outlineTemplate, withOutline, type TemplateId } from '../roofSketch';
import { generateSkp } from '../skpExporter';

const big: RoofInputs = { ...INITIAL_ROOF, W: 12, L: 20, wingW: 7, wingL: 6, rafterMax: 3 };
const on = (inp: RoofInputs) => runRoof({ ...inp, rafterBeam: true });
const mainRafters = (r: ReturnType<typeof runRoof>) => r.result.elemResults.filter((e) => e.group === 'rafter' && !e.isOverhang);
const worst = (v: number[]) => Math.max(0, ...v);

const cases: Array<[string, RoofInputs]> = [
  ...(['leanto', 'gable', 'hip', 'manila', 'L', 'T'] as const).flatMap((roofType): Array<[string, RoofInputs]> => [
    [roofType, { ...big, roofType }],
    [`${roofType} turned, no purlins, struts`, { ...big, W: 16, L: 10, roofType, enablePurlin: false, diagStrut: true }],
    [`${roofType} no overhang, 2 m`, { ...big, roofType, oh: 0, rafterMax: 2 }],
  ]),
  ...(['L', 'T', 'U', 'H', 'porch'] as TemplateId[]).map((t): [string, RoofInputs] => [`outline ${t}`, withOutline({ ...big, rafterMax: 1.75 }, outlineTemplate(t))]),
];

describe('beams under long rafters', () => {
  it.each(cases)('%s: no rafter spans more than the limit, the frame stands and carries the same load', (_, inp) => {
    const [a, b] = [runRoof(inp), on(inp)];
    expect(b.result.stability.isStable).toBe(true);
    expect(b.model.issues!.filter((i) => i.level === 'error')).toEqual([]);
    expect(b.result.appliedByCase.Lr.Fz / a.result.appliedByCase.Lr.Fz).toBeCloseTo(1, 3);
    expect(worst(mainRafters(a).map((e) => e.designSpan!))).toBeGreaterThan(inp.rafterMax!);
    expect(worst(mainRafters(b).map((e) => e.designSpan!))).toBeLessThanOrEqual(inp.rafterMax! * 1.03);
    expect(worst(mainRafters(b).map((e) => e.dc))).toBeLessThan(worst(mainRafters(a).map((e) => e.dc)));
    // The purlins are all still there
    const len = (r: typeof a) => r.model.elems.filter((e) => e.group === 'purlin').reduce((s, e) => s + e.L, 0);
    expect(len(b)).toBeCloseTo(len(a), 1);
  });

  it('12 m gable: posts stand on the tie beams under the beam and no beam spans much more than a bay', () => {
    const { model } = on({ ...big, roofType: 'gable' });
    const z = (n: number) => model.nodes[n].z;
    const beams = model.elems.filter((e) => e.group === 'bridge' && !e.isOverhang);
    const heads = new Set(beams.flatMap((e) => [e.n1, e.n2]));
    const posts = model.elems.filter((e) => e.group === 'king' && (heads.has(e.n1) || heads.has(e.n2)));
    expect(posts.length).toBeGreaterThanOrEqual(12);
    posts.forEach((e) => expect(Math.min(z(e.n1), z(e.n2))).toBe(0));
    expect(worst(beams.map((e) => e.designSpan!))).toBeLessThanOrEqual(big.colSp * 1.25 + 0.01);
  });

  it('changes nothing when it is off, or when no rafter is long enough', () => {
    expect(runRoof({ ...big, rafterBeam: false }).model.elems).toEqual(runRoof({ ...big, rafterBeam: undefined }).model.elems);
    expect(on({ ...INITIAL_ROOF, W: 5, L: 8, rafterMax: 4 }).model.elems.some((e) => e.group === 'bridge')).toBe(false);
  });

  it('measures the longest rafter on the slope', () => {
    const cos = Math.cos((big.slopeDeg * Math.PI) / 180);
    expect(longestRafter({ ...big, roofType: 'gable' })).toBeCloseTo(6 / cos, 2);
    expect(longestRafter({ ...big, roofType: 'leanto' })).toBeCloseTo(12 / cos, 2);
  });

  it('is listed in the BOQ, drawings, DXF and SketchUp, and survives a saved file', async () => {
    const run = on(big);
    expect(run.boq.rows.some((r) => r.groups.includes('bridge'))).toBe(true);
    const sheets = buildDrawingSheets({ mode: 'roof', roofModel: run.model, roofResult: run.result, boq: run.boq });
    expect(sheets.map((s) => s.svg).join('')).toContain('สะพานรับจันทัน');
    expect(buildRoofDXF(run.model, run.result)).toContain('S_RAFTER_BEAM');
    expect((await generateSkp({ mode: 'roof', roofModel: run.model, roofResult: run.result })).pieces).toBeGreaterThan(0);
    const back = parseProjectState(JSON.parse(JSON.stringify({ module: 'roof', roofInp: run.inp })));
    expect(back.issues).toEqual([]);
    expect(back.state.roofInp).toMatchObject({ rafterBeam: true, rafterMax: 3 });
    const { bridge: _old, ...sections } = run.inp.sections;
    const before = parseProjectState({ module: 'roof', roofInp: { ...run.inp, sections, rafterBeam: undefined } });
    expect(before.issues).toEqual([]);
    expect(before.state.roofInp.rafterBeam).toBe(false);
  });
});
