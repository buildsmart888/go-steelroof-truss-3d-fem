import { parseSkp } from 'openskp';
import { describe, expect, it } from 'vitest';
import type { TrussInputs } from '../../types/steel';
import { runTruss } from '../analysis';
import { buildDrawingSheets } from '../drawingSheets';
import { buildTrussDXF } from '../dxfExporter';
import { generateSteelIFC4 } from '../ifcExporter';
import { INITIAL_TRUSS, parseProjectState } from '../projectSchema';
import { DEFAULT_SECONDARY, secondaryPanels, tooDeep } from '../secondaryTruss';
import { RODS_ROUND, SEC_MAP, SECTIONS } from '../sections';
import { generateSkp } from '../skpExporter';
import { trussParts, trussPieces } from '../steelPieces';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';
import { autoOptimizeTrussSections, buildTrussModel, solve2DTruss } from '../truss2dSolver';
import { bracedBays, DEFAULT_BRACING, DEFAULT_PURLINS, purlinRows, systemBars } from '../trussSystem';

const plain: TrussInputs = { ...INITIAL_TRUSS, type: 'pratt', span: 12, rise: 2, edgeH: 0.6, panels: 8, oh: 0.6, spacing: 6, nBays: 5, dlRoof: 15, dlCeil: 5, ll: 50, wl: 60, ptTop: 0, ptBot: 0 };
const full: TrussInputs = { ...plain, secondary: DEFAULT_SECONDARY, purlins: DEFAULT_PURLINS, bracing: { ...DEFAULT_BRACING, vertical: true } };
const solve = (inp: TrussInputs) => solve2DTruss(buildTrussModel(inp));
const rz = (r: ReturnType<typeof solve>, id: string) => r.reactByCase[id].left.Rz + r.reactByCase[id].right.Rz;
const cos = 6 / Math.hypot(6, 2);

describe('section catalogue', () => {
  it('has every section once, with weight and area that belong together', () => {
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    expect(SECTIONS.length).toBeGreaterThanOrEqual(158);
    [...SECTIONS, ...RODS_ROUND].forEach((s) => {
      expect(s.w / (s.A * 0.785), s.id).toBeGreaterThan(0.93);
      expect(s.w / (s.A * 0.785), s.id).toBeLessThan(1.07);
      expect(Math.sqrt(s.Ix / s.A) / s.rx, s.id).toBeCloseTo(1, 1);
      expect(s.Zx, s.id).toBeGreaterThan(s.Sx);
    });
  });
});

describe('secondary trusses', () => {
  it('stand at the supports, at the ridge and at every n-th panel point', () => {
    expect(secondaryPanels(8, 2)).toEqual([0, 2, 4, 6, 8]);
    expect(secondaryPanels(8, 3)).toEqual([0, 1, 4, 7, 8]);
  });
  it('pass the whole roof on to the main truss, once', () => {
    const [a, b] = [solve(plain), solve({ ...plain, secondary: DEFAULT_SECONDARY })];
    ['Lr', 'Wp', 'Wm'].forEach((id) => expect(rz(b, id)).toBeCloseTo(rz(a, id), 3));
    const sub = b.secondary!;
    // One of each line hangs on an inner truss: half from either side
    expect(rz(b, 'DL') - rz(a, 'DL')).toBeCloseTo(sub.lines.length * sub.lines[0].result.weightOne, 3);
    const live = sub.lines.reduce((s, l) => s + rz(l.result, 'Lr'), 0);
    expect(live).toBeCloseTo(50 * 13.2 * 6, 3);
    expect(sub.count).toBe(5 * 4);
  });
  it('turn chord compression round under uplift', () => {
    const sub = solve({ ...plain, secondary: DEFAULT_SECONDARY }).secondary!;
    const bc = sub.lines[2].result.memberResults.filter((m) => m.group === 'bc');
    expect(Math.max(...bc.map((m) => m.byCase.Lr?.P ?? 1))).toBeGreaterThan(0);
    expect(Math.min(...sub.lines[2].result.memberResults.filter((m) => m.group === 'bc').flatMap((m) => Object.values(m.byCase).map((f) => f.P)))).toBeLessThan(0);
  });
  it('are left out with a single main truss, and warned about when deeper than it', () => {
    expect(solve({ ...plain, nBays: 1, secondary: DEFAULT_SECONDARY }).secondary).toBeUndefined();
    expect(tooDeep(buildTrussModel({ ...plain, secondary: { ...DEFAULT_SECONDARY, depth: 2 } }), 2).length).toBeGreaterThan(0);
  });
});

describe('purlins, sag rods and X-bracing', () => {
  const pur = { ...plain, purlins: DEFAULT_PURLINS };
  it('put a purlin at every panel point and never further apart than asked', () => {
    const rows = purlinRows(buildTrussModel(pur));
    const model = buildTrussModel(pur);
    model.topIds.forEach((id) => expect(rows.some((r) => Math.abs(r.x - model.nodes[id].x) < 0.13)).toBe(true));
    rows.slice(1).forEach((r, i) => expect(Math.hypot(r.x - rows[i].x, r.z - rows[i].z)).toBeLessThanOrEqual(1.2 + 1e-6));
  });
  it('check the purlin with the moment of a simple span', () => {
    const it1 = solve(pur).system!.items.find((i) => i.group === 'purlin')!;
    expect(it1.L).toBe(6);
    expect(Math.abs(it1.forces.Mux)).toBeCloseTo((Math.abs(it1.basis.qn) * 36) / 8, 4);
    // 1.5 m panels on plan cut in two along the slope
    expect(it1.basis.s).toBeCloseTo(1.5 / cos / 2, 2);
  });
  it('load a sag rod with the slope load of everything below it', () => {
    const [one, two] = [1, 2].map((sagRods) => solve({ ...pur, purlins: { ...DEFAULT_PURLINS, sagRods } }).system!.items.find((i) => i.group === 'sag')!);
    expect(one.tie!.T).toBeCloseTo((5 / 8) * 6 * one.basis.along, 3);
    expect(two.tie!.T).toBeCloseTo((11 / 30) * 6 * two.basis.along, 3);
    expect(one.tie!.cap).toBeCloseTo((plain.method === 'LRFD' ? 0.75 : 0.5) * 0.75 * 3900 * 1.131, 0);
  });
  it('spread the braced bays from the first to the last', () => {
    const bays = (n: number) => bracedBays({ ...plain, bracing: { ...DEFAULT_BRACING, bays: n } });
    expect(bays(1)).toEqual([0]);
    expect(bays(2)).toEqual([0, 3]);
    expect(bays(9)).toEqual([0, 1, 2, 3]);
  });
  it('carry the diagonal tension of the bay shear', () => {
    const xb = solve({ ...plain, bracing: DEFAULT_BRACING }).system!.items.find((i) => i.group === 'xb')!;
    expect(xb.tie!.T).toBeCloseTo((xb.basis.V * xb.L) / 6, 3);
    // X over two panels: 3 m on plan, 6 m along the building
    expect(xb.L).toBeCloseTo(Math.hypot(6, 3 / cos), 4);
    // Upper half of a gable wall with the eave 4 m up and the roof 0.6 to 2.6 m above it, by hand
    expect(xb.basis.wall).toBeCloseTo((12 * (4 + 1.6)) / 2, 1);
    // Wind of the end panel: what the wall brings, less the part that goes straight into the end strut
    expect(xb.basis.wind).toBeCloseTo(Math.abs(xb.gov.W) * 0.86 * 60 * xb.basis.shear, 3);
    expect(xb.basis.shear).toBeLessThan(xb.basis.wall / 2);
  });
  it('add their weight to the roof and to nothing else', () => {
    const [a, b] = [solve(plain), solve(pur)];
    expect(rz(b, 'DL')).toBeGreaterThan(rz(a, 'DL') + 100);
    expect(rz(b, 'Lr')).toBeCloseTo(rz(a, 'Lr'), 6);
    // Without any of the new parts nothing is added
    expect(a.system).toBeUndefined();
    expect(a.secondary).toBeUndefined();
  });
});

describe('everything together', () => {
  const auto = autoOptimizeTrussSections(full);
  const run = runTruss(auto.next);
  const { model, result } = run;

  it('is designed until it passes, box webs staying boxes', () => {
    expect(auto.allPass).toBe(true);
    expect(result.maxDC).toBeLessThanOrEqual(1);
    expect(trussParts(result).every((p) => p.pass)).toBe(true);
    ['tc', 'bc', 'vt', 'dg'].forEach((g) => expect(SEC_MAP[auto.next.secondary!.sections[g as 'tc']].type).toBe('BOX'));
    expect(new Set(trussParts(result).map((p) => p.group)).size).toBe(15);
  });
  it('is ordered once: pieces, solver and quantities agree', () => {
    const pieces = trussPieces(model, result);
    const kg = pieces.reduce((s, p) => s + p.L * p.sec.w, 0);
    expect(run.boq.totalPieces).toBeGreaterThanOrEqual(pieces.length);
    expect(kg / (run.boq.rows.reduce((s, r) => s + r.netLengthM * r.sec.w, 0))).toBeCloseTo(1, 3);
    const between = pieces.filter((p) => result.system!.items.some((i) => i.group === p.group)).reduce((s, p) => s + p.L * p.sec.w, 0);
    expect(between / result.system!.weightTotal).toBeCloseTo(1, 2);
    expect(systemBars(model).length).toBe(pieces.filter((p) => !p.truss && !p.secondary).length);
  });
  it('goes into every document without gaps', async () => {
    const html = buildSteelFullCalcReportHTML({ mode: 'truss', trussModel: model, trussResult: result, exchange: run.exchange, detailed: true });
    const sheets = buildDrawingSheets({ mode: 'truss', trussModel: model, trussResult: result, boq: run.boq });
    const dxf = [false, true].map((d) => buildTrussDXF(model, result, d));
    const ifc = generateSteelIFC4({ mode: 'truss', trussModel: model, trussResult: result, projectId: 'sys' });
    [html, ...dxf, ...sheets.map((s) => s.svg)].forEach((t) => expect(t).not.toMatch(/NaN|undefined|Infinity/));
    expect(html).not.toMatch(/katex-error|\\phiR/);
    expect(html).toContain('โครงถักรอง');
    expect(sheets.map((s) => s.title)).toContain('รูปด้านโครงถักรอง');
    expect(dxf[1]).toContain('S_SAG_ROD');
    expect(ifc.match(/IFC(BEAM|MEMBER|COLUMN)\(/g)!.length).toBe(trussPieces(model, result).length);
    const skp = await generateSkp({ mode: 'truss', trussModel: model, trussResult: result });
    expect(parseSkp(skp.bytes).root.instances.length).toBeGreaterThan(5);
  });
});

describe('saved projects', () => {
  const load = (trussInp: unknown) => parseProjectState({ version: '0.1.0', module: 'truss', roofInp: {}, trussInp });
  it('keep the new parts', () => {
    const { state } = load(full) as never as { state: { trussInp: TrussInputs } };
    expect(state.trussInp).toMatchObject({ secondary: full.secondary, purlins: full.purlins, bracing: full.bracing });
  });
  it('correct what cannot be used', () => {
    const { state } = load({ ...full, purlins: { spacing: 99, sagRods: 7, sec: 'H-bogus', rod: 'BOX-50x50x2.3' }, bracing: { bays: 1e9, dg: 'C-125x50x20x3.2', strut: 5 } }) as never as { state: { trussInp: TrussInputs } };
    expect(state.trussInp.purlins).toEqual({ ...DEFAULT_PURLINS, spacing: 3, sagRods: 2 });
    expect(state.trussInp.bracing).toEqual({ ...DEFAULT_BRACING, bays: 19 });
    expect(solve(state.trussInp).system).toBeTruthy();
  });
});
