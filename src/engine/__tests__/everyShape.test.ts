import { describe, expect, it } from 'vitest';
import type { RoofInputs, RoofType, TrussInputs, TrussType } from '../../types/steel';
import { runRoof, runTruss, type RoofRun, type TrussRun } from '../analysis';
import { baseOf, carryOut } from '../carryOut';
import { buildDrawingSheets } from '../drawingSheets';
import { roofMemberSheet, trussMemberSheet } from '../memberSheet';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { insidePlan, outlineTemplate, withOutline, type TemplateId } from '../roofSketch';
import { buildSheetsDXF } from '../sheetsDxf';
import { generateSkp } from '../skpExporter';
import { roofPieces, trussPieces, type SteelPiece } from '../steelPieces';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';
import { trussSupportDetails } from '../supportDetail';
import { DEFAULT_BRACING, DEFAULT_PURLINS } from '../trussSystem';
import { forceArrows, memberTags, roofColumnForces, trussColumnForces } from '../viewMarks';

const READY: RoofType[] = ['gable', 'hip', 'leanto', 'manila', 'L', 'T'];
const DRAWN: TemplateId[] = ['rect', 'L', 'T', 'U', 'C', 'Z', 'plus', 'H', 'porch'];
const ROOFS: Array<[string, RoofInputs]> = [
  ...READY.map((roofType): [string, RoofInputs] => [`${roofType} (ready-made)`, { ...INITIAL_ROOF, roofType }]),
  ...DRAWN.map((id): [string, RoofInputs] => [`${id} (drawn)`, withOutline(INITIAL_ROOF, outlineTemplate(id))]),
];
const TYPES: TrussType[] = ['pratt', 'howe', 'warren', 'fink', 'flat-pratt', 'mono', 'arch', 'scissors'];
const TRUSSES: Array<[string, TrussInputs]> = TYPES.flatMap((type): Array<[string, TrussInputs]> => {
  const inp: TrussInputs = { ...INITIAL_TRUSS, type, edgeH: 0.6 };
  return [
    [`${type}, pin and roller`, { ...inp, support: 'pin-roller' }],
    [`${type}, two pins, panels past both supports, purlins and bracing`, { ...inp, support: 'pin-pin', cantilever: { left: 1, right: 2, width: 1 }, purlins: DEFAULT_PURLINS, bracing: DEFAULT_BRACING }],
  ];
});

const near = (a: number, b: number, scale: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(scale)));
const clean = (text: string) => expect(text).not.toMatch(/NaN|undefined|Infinity/);
const dist = (p: SteelPiece) => Math.hypot(...p.from.map((v, k) => v - p.to[k]));

/** Tags name every group and section once, on pieces that have a length */
const checkPieces = (pieces: SteelPiece[]) => {
  pieces.forEach((p) => {
    expect([...p.from, ...p.to].every(Number.isFinite)).toBe(true);
    expect(dist(p)).toBeGreaterThan(0.01);
  });
  expect(new Set(pieces.map((p) => p.key)).size).toBe(pieces.length);
  const tags = memberTags(pieces);
  expect(tags.reduce((s, t) => s + t.count, 0)).toBe(pieces.length);
};
const checkRun = (run: RoofRun | TrussRun) => {
  const r = run.result;
  expect(r.stability).toMatchObject({ isStable: true, warnings: [] });
  expect(r.maxDC).toBeGreaterThan(0);
  Object.values(r.lineByCase).forEach((l) => expect(l.every(Number.isFinite)).toBe(true));
  expect(run.boq.totalWeightKg).toBeGreaterThanOrEqual(run.exchange.totals.totalSteelWeightKg * 0.99);
  const base = baseOf(run);
  expect(Number.isFinite(base.dc) && base.dc > 0).toBe(true);
};

describe('every shape of roof', () => {
  describe.each(ROOFS)('%s', (_, inp) => {
    const run = runRoof(inp);
    const { model, result } = run;

    it('stands, and its columns carry exactly what is put on it in every combination', () => {
      checkRun(run);
      expect((model.issues ?? []).filter((i) => i.level === 'error')).toEqual([]);
      Object.entries(result.appliedByCase).forEach(([id, f]) => {
        const sum = Object.values(result.reactionsByCase[id]).reduce((s, q) => [s[0] + q.Rx, s[1] + q.Ry, s[2] + q.Rz], [0, 0, 0]);
        const scale = 1000 + Math.hypot(f.Fx, f.Fy, f.Fz);
        [f.Fx, f.Fy, f.Fz].forEach((v, k) => near(sum[k], -v, scale));
      });
    });

    it('has whole members, columns under the roof and a tag for every kind', () => {
      checkPieces(roofPieces(model, result));
      model.supports.forEach((s) => expect(insidePlan(inp, { x: s.x, y: s.y }), s.id).toBe(true));
      const pairs = model.elems.map((e) => [e.n1, e.n2].sort((a, b) => a - b).join());
      expect(new Set(pairs).size).toBe(pairs.length);
    });

    it('gives a calculation for every group and forces on every column', () => {
      new Map(result.elemResults.map((e) => [e.group, e])).forEach((e) => {
        const s = roofMemberSheet(model, result, e.id)!;
        expect(s.dc).toBe(e.dc);
        expect(s.sum?.total.M ?? 0).toBeCloseTo(s.sum?.parts.reduce((t, p) => t + p.factor * p.M, 0) ?? 0, 3);
      });
      const forces = roofColumnForces(model, result, 'SLS');
      expect(forces).toHaveLength(model.supports.length);
      expect(forceArrows(forces).filter((a) => a.kind === 'down').length).toBeGreaterThan(0);
    });

    it('comes out of report, drawings and SketchUp without gaps', async () => {
      clean(buildSteelFullCalcReportHTML({ mode: 'roof', roofModel: model, roofResult: result, exchange: run.exchange, detailed: true, lang: 'th' }));
      const sheets = buildDrawingSheets({ mode: 'roof', roofModel: model, roofResult: result, boq: run.boq });
      sheets.forEach((s) => clean(s.svg));
      clean(buildSheetsDXF(sheets, 'roof'));
      const skp = await generateSkp({ mode: 'roof', roofModel: model, roofResult: result });
      expect(skp.pieces).toBe(roofPieces(model, result).length);
    });

    it('is designed to sections that pass', async () => {
      const { next, summary } = await carryOut('roof', 'design', inp, () => undefined);
      expect(summary).toMatchObject({ stable: true, fails: 0 });
      expect(runRoof(next).result.allPass).toBe(true);
    });
  });
});

describe('every shape of truss', () => {
  describe.each(TRUSSES)('%s', (_, inp) => {
    const run = runTruss(inp);
    const { model, result } = run;

    it('stands, and both supports carry exactly what is put on it in every combination', () => {
      checkRun(run);
      Object.entries(result.appliedByCase).forEach(([id, f]) => {
        const { left, right } = result.reactByCase[id];
        const scale = 1000 + Math.hypot(f.Fx, f.Fz);
        near(left.Rx + right.Rx, -f.Fx, scale);
        near(left.Rz + right.Rz, -f.Fz, scale);
        if (inp.support === 'pin-roller') near(right.Rx, 0, scale);
      });
    });

    it('has whole members and a tag for every kind', () => {
      checkPieces(trussPieces(model, result));
      const pairs = model.members.map((m) => [m.n1, m.n2].sort((a, b) => a - b).join());
      expect(new Set(pairs).size).toBe(pairs.length);
    });

    it('gives a calculation for every group, forces on the columns and a plate for both supports', () => {
      new Map(result.memberResults.map((m) => [m.group, m])).forEach((m) => expect(trussMemberSheet(model, result, m.id)!.dc).toBe(m.dc));
      expect(trussColumnForces(model, result, 'SLS').filter((f) => !f.repeat)).toHaveLength(2);
      const [left, right] = trussSupportDetails(model, result);
      expect([left.slides, right.slides]).toEqual([false, inp.support === 'pin-roller']);
      [left, right].forEach((d) => {
        expect(d.plateN).toBeGreaterThan(0);
        expect(d.hole.l).toBeGreaterThanOrEqual(d.hole.w);
      });
    });

    it('comes out of report, drawings and SketchUp without gaps', async () => {
      clean(buildSteelFullCalcReportHTML({ mode: 'truss', trussModel: model, trussResult: result, exchange: run.exchange, detailed: true, lang: 'th' }));
      const sheets = buildDrawingSheets({ mode: 'truss', trussModel: model, trussResult: result, boq: run.boq });
      sheets.forEach((s) => clean(s.svg));
      clean(buildSheetsDXF(sheets, 'truss'));
      const skp = await generateSkp({ mode: 'truss', trussModel: model, trussResult: result });
      expect(skp.pieces).toBe(trussPieces(model, result).length);
    });

    it('is designed to sections that pass', async () => {
      const { next, summary } = await carryOut('truss', 'design', inp, () => undefined);
      expect(summary).toMatchObject({ stable: true, fails: 0 });
      expect(runTruss(next).result.allPass).toBe(true);
    });
  });
});
