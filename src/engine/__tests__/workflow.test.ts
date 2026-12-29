import ExcelJS from 'exceljs';
import { parseSkp } from 'openskp';
import { describe, expect, it } from 'vitest';
import type { RoofInputs } from '../../types/steel';
import { runRoof, runTruss } from '../analysis';
import { designRoofBase, proposeBase } from '../baseConnection';
import { buildBoqWorkbook } from '../boqExcel';
import { buildDrawingSheets, drawingScale, wrapText } from '../drawingSheets';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import {
  addColumn, bodyFromDrag, columnSpot, insidePlan, longestEdgeSpan, moveColumn, planColumns, planOutline, removeColumn, reshapeRoof, snapTo, wingFromDrag,
} from '../roofSketch';
import { supportKey } from '../roofSupports';
import { generateSkp, skpTag } from '../skpExporter';
import { GROUP_ORDER, roofPieces, sectionMarks, trussPieces } from '../steelPieces';
import { modelStamp, nextStep, stepAfter, STEPS, stepStates } from '../workflow';

const roof = (over: Partial<RoofInputs> = {}) => runRoof({ ...INITIAL_ROOF, ...over });
const hip = roof();
const ell = roof({ roofType: 'L', W: 8, L: 14, projectName: 'บ้านคุณ <A> & B' });
const truss = runTruss(INITIAL_TRUSS);

describe('drawing the roof outline', () => {
  it('snaps, and ignores a drag too small to be a roof', () => {
    expect(snapTo(3.13, 0.25)).toBe(3.25);
    expect(bodyFromDrag({ x: 9, y: 13 }, { x: 0.98, y: 1.03 }, 0.5)).toEqual({ W: 8, L: 12 });
    expect(bodyFromDrag({ x: 0, y: 0 }, { x: 0.3, y: 9 }, 0.25)).toBeNull();
  });

  it('makes an L near the lower corner and a T near the middle', () => {
    const inp = { ...INITIAL_ROOF, W: 8, L: 14 };
    expect(wingFromDrag(inp, { x: 8, y: 0 }, { x: 13, y: 4 }, 0.25)).toEqual({ roofType: 'L', wingW: 4, wingL: 5 });
    expect(wingFromDrag(inp, { x: 8, y: 5 }, { x: 13, y: 9 }, 0.25)?.roofType).toBe('T');
    expect(wingFromDrag(inp, { x: 2, y: 0 }, { x: 7, y: 4 }, 0.25)).toBeNull();
  });

  it('outlines a rectangle, an L and a T without doubled corners', () => {
    expect(planOutline(INITIAL_ROOF)).toHaveLength(4);
    expect(planOutline({ ...INITIAL_ROOF, roofType: 'L', L: 14 })).toHaveLength(6);
    expect(planOutline({ ...INITIAL_ROOF, roofType: 'T', L: 14 })).toHaveLength(8);
  });
});

describe('placing columns', () => {
  const cols = planColumns(INITIAL_ROOF, hip.model);

  it('starts from the automatic columns, and the same columns by hand give the same reactions', () => {
    expect(cols).toHaveLength(hip.model.supports.length);
    const byHand = roof({ customSupports: cols });
    expect(byHand.model.issues ?? []).toEqual([]);
    expect(byHand.result.maxDC).toBeCloseTo(hip.result.maxDC, 6);
    expect(byHand.exchange.totals.totalServiceDownKgf).toBeCloseTo(hip.exchange.totals.totalServiceDownKgf, 3);
  });

  it('puts a column on the edge when the pointer is close, and nowhere outside the roof', () => {
    expect(columnSpot(INITIAL_ROOF, [], { x: 0.2, y: 2.1 }, 0.25)).toEqual({ x: 0, y: 2 });
    expect(columnSpot(INITIAL_ROOF, [], { x: 20, y: 2 }, 0.25)).toBeNull();
  });

  it('refuses two columns in one place, and keeps the last three', () => {
    expect(addColumn(cols, { x: cols[0].x, y: cols[0].y })).toBeNull();
    expect(addColumn(cols, { x: 4, y: 0 })?.at(-1)).toMatchObject({ x: 4, y: 0, label: `C${cols.length + 1}` });
    expect(removeColumn(INITIAL_ROOF, cols.slice(0, 3), cols[0].id)).toBeNull();
    expect(moveColumn(INITIAL_ROOF, cols, cols[0].id, cols[1])).toBeNull();
  });

  it('a moved column takes its own restraint along, and a deleted one leaves none behind', () => {
    const c = cols[2];
    const inp: RoofInputs = { ...INITIAL_ROOF, customSupports: cols, supportOverrides: { [supportKey(c.x, c.y)]: 'spring' } };
    expect(moveColumn(inp, cols, c.id, { x: c.x, y: c.y + 0.5 })?.supportOverrides).toEqual({ [supportKey(c.x, c.y + 0.5)]: 'spring' });
    expect(removeColumn(inp, cols, c.id)?.supportOverrides).toEqual({});
  });

  it('an added column carries load and shortens the longest span', () => {
    const more = addColumn(addColumn(cols, { x: 4, y: 0 })!, { x: 4, y: 12 })!;
    expect(longestEdgeSpan(INITIAL_ROOF, cols)).toBeCloseTo(8);
    expect(longestEdgeSpan(INITIAL_ROOF, more)).toBeCloseTo(4);
    const run = roof({ customSupports: more });
    expect(run.model.supports).toHaveLength(more.length);
    expect(run.result.stability.isStable).toBe(true);
  });

  it('columns placed by hand stretch with the outline; imported ones never move', () => {
    const inp: RoofInputs = { ...INITIAL_ROOF, customSupports: cols };
    const wide = reshapeRoof(inp, { W: 10, L: 15 });
    expect(Math.max(...wide.customSupports!.map((c) => c.x))).toBe(10);
    expect(Math.max(...wide.customSupports!.map((c) => c.y))).toBe(15);
    expect(wide.customSupports!.every((c) => insidePlan(wide, c))).toBe(true);
    const withWing = reshapeRoof(inp, { roofType: 'L', wingW: 4, wingL: 5 });
    expect(withWing.customSupports!.filter((c) => c.x === INITIAL_ROOF.W + 5)).toHaveLength(2);
    expect(roof(withWing).result.stability.isStable).toBe(true);
    expect(reshapeRoof({ ...inp, importedFromLabel: 'ชั้น 2' }, { W: 10 }).customSupports).toBe(cols);
  });
});

describe('work steps', () => {
  const all = (stamp: string) => Object.fromEntries(STEPS.map((s) => [s, stamp]));

  it('names do not count as a change of the model, a load does, and key order does not matter', () => {
    const { W, ...rest } = INITIAL_ROOF;
    expect(modelStamp({ ...INITIAL_ROOF, projectName: 'x', engineer: 'y', licenseNo: 'z' })).toBe(modelStamp(INITIAL_ROOF));
    expect(modelStamp({ ...rest, W })).toBe(modelStamp(INITIAL_ROOF));
    expect(modelStamp({ ...INITIAL_ROOF, ll: INITIAL_ROOF.ll + 1 })).not.toBe(modelStamp(INITIAL_ROOF));
  });

  it('a change of the model puts every result step back, but not the inputs', () => {
    const s = stepStates(all('a'), 'b', {});
    expect([s.outline, s.load]).toEqual(['done', 'done']);
    expect([s.analyse, s.design, s.report, s.drawing, s.export]).toEqual(Array(5).fill('stale'));
    expect(nextStep(s)).toBe('analyse');
    expect(nextStep(stepStates(all('a'), 'a', {}))).toBeNull();
  });

  it('shows a problem even when the step was marked done, but not on a result nobody asked for yet', () => {
    expect(stepStates(all('a'), 'a', { design: true }).design).toBe('fix');
    expect(stepStates({}, 'a', { design: true, load: true })).toMatchObject({ design: 'todo', load: 'fix' });
    expect(stepAfter('export')).toBeNull();
  });
});

describe('base plate proposal', () => {
  it('stays on the present column when something fits', () => {
    expect(proposeBase(hip)).toMatchObject({ enlarged: false, base: { colB: 25, colN: 25 } });
  });
  it('otherwise gives the smallest larger column, and that one passes', () => {
    const run = roof({ W: 9.5, sections: { ...INITIAL_ROOF.sections, eave: 'H-200x200x8x12' } });
    const fit = proposeBase(run)!;
    expect(fit.enlarged).toBe(true);
    expect(fit.base.colB).toBeGreaterThan(25);
    expect(designRoofBase(run.model, run.result, fit.base).pass).toBe(true);
  });
});

describe('SketchUp export', () => {
  it.each(['roof', 'truss'] as const)('%s: every piece sits in a named group on the tag of its kind', async (mode) => {
    const pieces = mode === 'roof' ? roofPieces(ell.model, ell.result) : trussPieces(truss.model, truss.result);
    const out = await generateSkp({ mode, roofModel: ell.model, roofResult: ell.result, trussModel: truss.model, trussResult: truss.result });
    expect(out.pieces).toBe(pieces.length);
    const m = parseSkp(out.bytes);
    const tags = new Set(m.layers.map((l) => l.name));
    GROUP_ORDER.filter((g) => pieces.some((p) => p.group === g)).forEach((g) => expect(tags).toContain(skpTag(g)));
    expect(m.root.instances.length).toBeGreaterThan(1);
    expect(m.root.instances.every((i) => !!i.name)).toBe(true);
    const members = [...m.definitions.values()].flatMap((d) => d.instances).filter((i) => / m$/.test(i.name ?? ''));
    expect(new Set(members.map((i) => i.name)).size).toBe(pieces.length);
  });
});

describe('BOQ workbook', () => {
  it('lists what the BOQ says, with totals as formulas', async () => {
    const pieces = roofPieces(ell.model, ell.result);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildBoqWorkbook(ell.boq, pieces, 'บ้านทดสอบ')) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['สรุปเหล็กที่ต้องซื้อ', 'รายการชิ้นส่วน', 'แผนการตัด']);
    const cells: unknown[] = [];
    wb.worksheets[0].eachRow((r) => r.eachCell((c) => cells.push(c.value)));
    ell.boq.rows.forEach((r) => expect(cells).toContain(r.sec.name));
    const formulas = cells.filter((c): c is { formula: string; result?: number } => !!c && typeof c === 'object' && 'formula' in c);
    expect(formulas.length).toBeGreaterThan(ell.boq.rows.length);
    expect(formulas.some((f) => Math.abs((f.result ?? NaN) - ell.boq.totalWeightKg) < 0.5)).toBe(true);
  });
});

describe('construction drawings', () => {
  const sheets = buildDrawingSheets({ mode: 'roof', roofModel: ell.model, roofResult: ell.result, boq: ell.boq, date: new Date('2026-12-29T00:00:00Z') });

  it('makes seven roof sheets and five truss sheets, numbered, without a bad number or raw markup in them', () => {
    const t = buildDrawingSheets({ mode: 'truss', trussModel: truss.model, trussResult: truss.result, boq: truss.boq, lang: 'en' });
    expect(sheets.map((s) => s.no)).toEqual(['S-01', 'S-02', 'S-03', 'S-04', 'S-05', 'S-06', 'S-07']);
    expect(t).toHaveLength(5);
    [...sheets, ...t].forEach((s) => {
      expect(s.svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(s.svg).toContain('width="420mm" height="297mm"');
    });
    expect(sheets[0].svg).not.toContain('<A>');
    expect(t.map((s) => s.svg).join('')).not.toMatch(/[\u0E00-\u0E7F]/);
  });

  it('draws to a standard scale: an 8 m span at 1:N is 8000/N mm on paper', () => {
    const { n, perM } = drawingScale(8, 14, 1000, 800);
    expect(perM * 8).toBeCloseTo((8000 / n) * 3.6);
    expect(perM * 14).toBeLessThanOrEqual(800);
    expect(sheets.find((s) => s.no === 'S-03')!.scale).toMatch(/^1:\d+$/);
  });

  it('writes every section mark on the plans, and says so when the design does not pass', () => {
    const marks = [...sectionMarks(roofPieces(ell.model, ell.result)).values()];
    const text = sheets.map((s) => s.svg).join('');
    marks.forEach((m) => expect(text).toContain(`>${m.mark}<`));
    expect(ell.result.allPass).toBe(false);
    sheets.forEach((s) => expect(s.svg).toContain('ห้ามใช้ก่อสร้าง'));
  });

  it('leaves the purlin plan out when there are no purlins', () => {
    const bare = roof({ enablePurlin: false });
    expect(buildDrawingSheets({ mode: 'roof', roofModel: bare.model, roofResult: bare.result, boq: bare.boq })).toHaveLength(6);
  });

  it('never breaks a Thai line in front of a vowel or tone mark', () => {
    const lines = wrapText('รายละเอียดแผ่นเหล็กหัวเสาและรอยเชื่อมทั้งหมดของโครงหลังคา', 9);
    expect(lines.join('')).toBe('รายละเอียดแผ่นเหล็กหัวเสาและรอยเชื่อมทั้งหมดของโครงหลังคา');
    lines.forEach((l) => expect(l).not.toMatch(/^[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]/));
  });
});
