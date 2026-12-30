import { parseSkp } from 'openskp';
import { describe, expect, it } from 'vitest';
import type { RoofEdge, RoofInputs } from '../../types/steel';
import { runRoof } from '../analysis';
import { buildDrawingSheets } from '../drawingSheets';
import { buildRoofDXF } from '../dxfExporter';
import { generateSteelIFC4 } from '../ifcExporter';
import { INITIAL_ROOF, MAX_CORNERS, parseProjectState } from '../projectSchema';
import { canBeGable, cleanOutline, heightOn, isSimple, outlineArea, roofPlan, solveRoofPlan } from '../roofPlanes';
import {
  addPorch, edgeLength, moveCorner, moveEdge, nextCorner, outlineTemplate, planColumns, removeCorner, removePorch, reshapeRoof, setEdge, setEdgeLength, usableOutline, withOutline, type TemplateId,
} from '../roofSketch';
import { generateSkp } from '../skpExporter';
import { roofPieces } from '../steelPieces';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';

const TEMPLATES: TemplateId[] = ['rect', 'L', 'T', 'U', 'C', 'Z', 'plus', 'H', 'porch'];
const S = (x: number, y: number, slopeDeg?: number): RoofEdge => ({ x, y, ...(slopeDeg !== undefined && { slopeDeg }) });
const G = (x: number, y: number): RoofEdge => ({ x, y, gable: true });
const free = (outline: RoofEdge[], patch: Partial<RoofInputs> = {}) => withOutline({ ...INITIAL_ROOF, slopeDeg: 30, ...patch }, outline);
const kinds = (p: ReturnType<typeof solveRoofPlan>) => p.arcs.reduce<Record<string, number>>((n, a) => ({ ...n, [a.kind]: (n[a.kind] ?? 0) + 1 }), {});
const t30 = Math.tan(Math.PI / 6);

/** Random plan made of grid rectangles, so it can have wings, courts and inner corners */
let seed = 4242;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function randomPlan(): RoofEdge[] | null {
  const [nx, ny] = [2 + Math.floor(rnd() * 3), 2 + Math.floor(rnd() * 3)];
  const line = (n: number) => Array.from({ length: n }).reduce<number[]>((v) => [...v, v[v.length - 1] + 2.5 + Math.round(rnd() * 14) * 0.25], [0]);
  const [xs, ys] = [line(nx), line(ny)];
  const on = new Set([`${Math.floor(rnd() * nx)},${Math.floor(rnd() * ny)}`]);
  for (let k = 0; k < nx * ny; k++) {
    const [i, j] = [...on][Math.floor(rnd() * on.size)].split(',').map(Number);
    const [di, dj] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rnd() * 4)];
    if (i + di >= 0 && j + dj >= 0 && i + di < nx && j + dj < ny) on.add(`${i + di},${j + dj}`);
  }
  const next = new Map<string, string>();
  let touching = false;
  const add = (a: string, b: string) => {
    touching ||= next.has(a);
    next.set(a, b);
  };
  on.forEach((s) => {
    const [i, j] = s.split(',').map(Number);
    if (!on.has(`${i},${j - 1}`)) add(`${i},${j}`, `${i + 1},${j}`);
    if (!on.has(`${i + 1},${j}`)) add(`${i + 1},${j}`, `${i + 1},${j + 1}`);
    if (!on.has(`${i},${j + 1}`)) add(`${i + 1},${j + 1}`, `${i},${j + 1}`);
    if (!on.has(`${i - 1},${j}`)) add(`${i},${j + 1}`, `${i},${j}`);
  });
  if (touching) return null;
  const ring = [[...next.keys()][0]];
  for (let k = next.get(ring[0])!; k !== ring[0]; k = next.get(k)!) ring.push(k);
  if (ring.length !== next.size) return null; // has a hole
  return cleanOutline(ring.map((s) => S(xs[Number(s.split(',')[0])], ys[Number(s.split(',')[1])])));
}

describe('roof planes from an outline', () => {
  it('hip over 12×8: ridge 4 m long at half the span times the slope', () => {
    const p = solveRoofPlan([S(0, 0), S(12, 0), S(12, 8), S(0, 8)], 30, 0);
    expect(kinds(p)).toEqual({ ridge: 1, hip: 4 });
    const r = p.arcs.find((a) => a.kind === 'ridge')!;
    expect(Math.hypot(r.a.x - r.b.x, r.a.y - r.b.y)).toBeCloseTo(4, 3);
    expect(heightOn(p.planes[r.planes[0]], r.a)).toBeCloseTo(4 * t30, 3);
    expect(p.surface).toBeCloseTo(96 / Math.cos(Math.PI / 6), 2);
  });

  it('two gable ends give one ridge over the whole length and no hips', () => {
    const p = solveRoofPlan([S(0, 0), G(12, 0), S(12, 8), G(0, 8)], 30, 0);
    expect(kinds(p).hip).toBeUndefined();
    const r = p.arcs.find((a) => a.kind === 'ridge')!;
    expect(Math.abs(r.a.x - r.b.x)).toBeCloseTo(12, 3);
  });

  it('one hip end and one gable end can be mixed', () => {
    expect(kinds(solveRoofPlan([S(0, 0), G(12, 0), S(12, 8), S(0, 8)], 30, 0))).toMatchObject({ ridge: 1, hip: 2 });
  });

  it('a steeper side moves the ridge towards itself, where both planes are level', () => {
    const p = solveRoofPlan([S(0, 0, 45), G(12, 0), S(12, 8, 20), G(0, 8)], 30, 0);
    const [a, b] = [1, Math.tan((20 * Math.PI) / 180)];
    const r = p.arcs.find((x) => x.kind === 'ridge')!;
    expect(r.a.y).toBeCloseTo((8 * b) / (a + b), 3);
  });

  it('keeps the eave tips level: the steeper side overhangs less', () => {
    const p = solveRoofPlan([S(0, 0, 45), S(12, 0), S(12, 8), S(0, 8)], 30, 0.6);
    const tip = (d: number) => p.planes[d].oh * p.planes[d].tan;
    expect(tip(0)).toBeCloseTo(tip(1), 4);
    expect(p.planes[0].oh).toBeLessThan(0.6);
  });

  it.each([['L', 1], ['T', 2], ['U', 2], ['C', 2], ['Z', 2], ['plus', 4], ['H', 4], ['porch', 4]] as Array<[TemplateId, number]>)('%s: one valley or more from each of its %i inner corners', (id, inner) => {
    const p = solveRoofPlan(outlineTemplate(id), 30, 0);
    expect(p.issues).toEqual([]);
    expect(kinds(p).valley).toBeGreaterThanOrEqual(inner);
    expect(p.area).toBeCloseTo(outlineArea(outlineTemplate(id)), 3);
  });

  it('solves 3,000 random plans with mixed sides without a hole or an overlap', () => {
    let n = 0;
    while (n < 3000) {
      const pts = randomPlan();
      if (!pts || !isSimple(pts)) continue;
      n++;
      const o = pts.map((c, i) => ({ ...c, ...(i && canBeGable(pts, i) && rnd() < 0.35 && { gable: true }), ...(rnd() < 0.3 && { slopeDeg: 15 + Math.round(rnd() * 6) * 5 }) }));
      const p = solveRoofPlan(o, 30, 0);
      expect(p.issues.filter((x) => /could not/i.test(x.en)), JSON.stringify(o)).toEqual([]);
      expect(p.area / outlineArea(pts), JSON.stringify(o)).toBeCloseTo(1, 3);
    }
  }, 60000);
});

describe('frame of a free roof', () => {
  it.each(TEMPLATES)('%s: stands, and carries exactly the live load on its plan', (id) => {
    const { model, result, boq } = runRoof(free(outlineTemplate(id)));
    expect(result.stability.isStable).toBe(true);
    expect(model.issues!.filter((i) => i.level === 'error')).toEqual([]);
    expect(-result.appliedByCase.Lr.Fz / model.inp.ll / roofPlan(model.inp).area).toBeCloseTo(1, 2);
    expect(boq.totalWeightKg).toBeGreaterThan(0);
  });

  it('weighs the same roof the same: a plain hip drawn by hand against the ready-made hip', () => {
    const inp = { ...INITIAL_ROOF, W: 8, L: 12, roofType: 'hip' as const };
    const [a, b] = [runRoof(inp), runRoof(reshapeRoof(inp, { roofType: 'free' }))];
    expect(b.result.appliedByCase.Lr.Fz / a.result.appliedByCase.Lr.Fz).toBeCloseTo(1, 1);
  });

  it('30 random plans with mixed sides stand and carry their live load', () => {
    let n = 0;
    while (n < 30) {
      const pts = randomPlan();
      if (!pts || !isSimple(pts)) continue;
      n++;
      const o = pts.map((c, i) => ({ ...c, ...(i && canBeGable(pts, i) && rnd() < 0.35 && { gable: true }) }));
      const { model, result } = runRoof(free(o));
      expect(result.stability.isStable, JSON.stringify(o)).toBe(true);
      expect(Math.abs(-result.appliedByCase.Lr.Fz / model.inp.ll / roofPlan(model.inp).area - 1), JSON.stringify(o)).toBeLessThan(0.03);
    }
  }, 60000);

  it('feeds the report, sheets, SketchUp, IFC, DXF and a saved file', async () => {
    const inp = free(setEdge(setEdge(outlineTemplate('U'), 0, { gable: true }), 6, { slopeDeg: 40 }));
    const run = runRoof(inp);
    const { model, result, boq } = run;
    const html = buildSteelFullCalcReportHTML({ mode: 'roof', roofModel: model, roofResult: result, exchange: run.exchange, detailed: true });
    const sheets = buildDrawingSheets({ mode: 'roof', roofModel: model, roofResult: result, boq });
    const dxf = buildRoofDXF(model, result);
    const ifc = generateSteelIFC4({ mode: 'roof', roofModel: model, roofResult: result, projectId: 'free' });
    [html, ...sheets.map((s) => s.svg), dxf].forEach((t) => expect(t).not.toMatch(/NaN|undefined|Infinity/));
    expect(ifc).not.toMatch(/[(,]-?(NaN|undefined|Infinity)/); // a GlobalId may hold these letters
    expect(html).toContain('30 / 40');
    const skp = await generateSkp({ mode: 'roof', roofModel: model, roofResult: result });
    expect(skp.pieces).toBe(roofPieces(model, result).length);
    expect(parseSkp(skp.bytes).root.instances.length).toBeGreaterThan(1);
    const back = parseProjectState(JSON.parse(JSON.stringify({ module: 'roof', roofInp: inp })));
    expect(back.issues).toEqual([]);
    expect(back.state.roofInp.outline).toEqual(inp.outline);
  });

  it('a damaged or oversized outline in a file falls back instead of crashing', () => {
    const load = (outline: unknown) => parseProjectState({ module: 'roof', roofInp: { ...INITIAL_ROOF, roofType: 'free', outline } }).state.roofInp;
    [null, 'x', [], [{ x: 0, y: 0 }], [S(0, 0), S(8, 8), S(8, 0), S(0, 8)], Array.from({ length: MAX_CORNERS + 5 }, (_, i) => ({ x: i, y: NaN }))].forEach((bad) => {
      const inp = load(bad);
      expect(runRoof(inp).result.stability.isStable).toBe(true);
    });
  });
});

describe('editing the outline', () => {
  const rect = outlineTemplate('rect');

  it('every ready-made shape opens as a free outline of the same area', () => {
    (['hip', 'gable', 'leanto', 'manila', 'L', 'T'] as const).forEach((roofType) => {
      const inp = { ...INITIAL_ROOF, roofType };
      const next = reshapeRoof(inp, { roofType: 'free' });
      expect(next.roofType).toBe('free');
      expect(roofPlan(next).issues).toEqual([]);
      expect(runRoof(next).result.stability.isStable).toBe(true);
    });
  });

  it('adds a porch where the side was clicked, and takes it away again', () => {
    const p = addPorch(rect, 0, 0.8)!;
    expect(p).toHaveLength(8);
    const front = p.findIndex((e) => e.gable);
    expect(p[front].x).toBeGreaterThan(6);
    expect(outlineArea(p)).toBeGreaterThan(outlineArea(rect));
    expect(removePorch(p, front)).toEqual(rect);
    expect(removePorch(p, 0)).toBeNull();
    expect(addPorch([S(0, 0), S(2, 0), S(2, 8), S(0, 8)], 0)).toBeNull();
  });

  it('sets the length and position of a side, and refuses an outline that crosses itself', () => {
    expect(edgeLength(setEdgeLength(rect, 0, 15)!, 0)).toBeCloseTo(15);
    expect(outlineArea(moveEdge(rect, 1, 1)!)).toBeCloseTo(outlineArea(rect) + 8);
    expect(moveEdge(rect, 1, -13)).toBeNull();
    expect(moveCorner(outlineTemplate('L'), 3, { x: 5, y: -2 })).toBeNull();
    expect(removeCorner(rect, 0)).toHaveLength(3);
    expect(usableOutline([S(0, 0), S(8, 8), S(8, 0), S(0, 8)])).toBe(false);
  });

  it('a side next to an inner corner cannot be a gable', () => {
    const l = outlineTemplate('L');
    expect(canBeGable(l, 0)).toBe(true);
    expect(canBeGable(l, 2)).toBe(false);
    expect(withOutline(INITIAL_ROOF, setEdge(l, 2, { gable: true })).outline![2].gable).toBeUndefined();
  });

  it('columns placed by hand stay on their side when the side moves', () => {
    const inp = free(rect);
    const cols = planColumns(inp, runRoof(inp).model);
    const next = withOutline({ ...inp, customSupports: cols }, moveEdge(rect, 1, 2)!);
    expect(next.customSupports).toHaveLength(cols.length);
    expect(next.customSupports!.filter((c) => c.x === 14).length).toBe(cols.filter((c) => c.x === 12).length);
  });

  it('draws square corners unless any angle is allowed, and lines up with the first corner', () => {
    const done = [{ x: 0, y: 0 }, { x: 8, y: 0 }];
    expect(nextCorner(done, { x: 8.3, y: 5.02 }, 0.25, false, 0.2)).toEqual({ x: 8, y: 5 });
    expect(nextCorner(done, { x: 10.02, y: 5.02 }, 0.25, true, 0.2)).toEqual({ x: 10, y: 5 });
    expect(nextCorner([...done, { x: 8, y: 6 }], { x: 0.1, y: 6.4 }, 0.25, false, 0.2)).toEqual({ x: 0, y: 6 });
  });
});
