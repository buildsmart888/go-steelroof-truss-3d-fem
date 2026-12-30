import { describe, expect, it } from 'vitest';
import type { RoofInputs } from '../../types/steel';
import { runRoof } from '../analysis';
import { INITIAL_ROOF, parseProjectState } from '../projectSchema';
import { gridColumns, gridLines } from '../roofGrid';
import { outlineTemplate, planColumns, removeColumn, withOutline, type TemplateId } from '../roofSketch';

const house: RoofInputs = { ...INITIAL_ROOF, W: 8, L: 12, colSp: 4, gridBeams: true };
type Run = ReturnType<typeof runRoof>;
const floor = (r: Run) => r.model.elems.filter((e) => e.group === 'eave' && !e.isOverhang && r.model.nodes[e.n1].z === 0 && r.model.nodes[e.n2].z === 0);
/** Length of level beam on the line x = v or y = v */
const onLine = (r: Run, axis: 'x' | 'y', v: number) =>
  floor(r).filter((e) => [e.n1, e.n2].every((n) => Math.abs(r.model.nodes[n][axis] - v) < 0.03)).reduce((s, e) => s + e.L, 0);

describe('column grid with beams both ways', () => {
  it('8×12 m house at 4 m: columns inside, and a beam over the full length of every line', () => {
    const r = runRoof(house);
    expect(gridLines(house)).toEqual({ xs: [0, 4, 8], ys: [0, 4, 8, 12] });
    expect(r.model.supports).toHaveLength(12);
    expect(r.model.supports.filter((s) => s.x === 4 && s.y > 0 && s.y < 12)).toHaveLength(2);
    [0, 4, 8].forEach((x) => expect(onLine(r, 'x', x)).toBeCloseTo(12));
    [0, 4, 8, 12].forEach((y) => expect(onLine(r, 'y', y)).toBeCloseTo(8));
  });

  it.each([
    ...(['leanto', 'gable', 'hip', 'manila', 'L', 'T'] as const).map((roofType): [string, RoofInputs] => [roofType, { ...house, W: 10, roofType, wingW: 5, wingL: 6 }]),
    ['wide hip with rafter beams', { ...house, W: 16, L: 12, rafterBeam: true }],
    ...(['L', 'U', 'T', 'H', 'Z', 'porch'] as TemplateId[]).map((t): [string, RoofInputs] => [`outline ${t}`, withOutline({ ...house, rafterBeam: true }, outlineTemplate(t))]),
  ] as Array<[string, RoofInputs]>)('%s: stands, same load, no error, and columns inside take load', (_, inp) => {
    const [a, b] = [runRoof({ ...inp, gridBeams: false }), runRoof(inp)];
    expect(b.result.stability.isStable).toBe(true);
    expect(b.model.issues!.filter((i) => i.level === 'error')).toEqual([]);
    expect(b.result.appliedByCase.Lr.Fz / a.result.appliedByCase.Lr.Fz).toBeCloseTo(1, 2);
    // No member lies twice on the same line
    const mids = floor(b).map((e) => [e.n1, e.n2].sort((p, q) => p - q).join('_'));
    expect(new Set(mids).size).toBe(mids.length);
    b.model.supports.forEach((s) => expect(floor(b).some((e) => e.n1 === s.nodeId || e.n2 === s.nodeId)).toBe(true));
  });

  it('follows typed bays; the last bay is what remains to the wall', () => {
    expect(gridLines({ ...house, gridX: [3], gridY: [3.5, 4, 40] })).toEqual({ xs: [0, 3, 8], ys: [0, 3.5, 7.5, 12] });
    expect(gridColumns({ ...house, gridX: [3], gridY: [3.5, 4] })).toHaveLength(12);
  });

  it('a column taken out leaves the beam spanning over it', () => {
    const cols = planColumns(house, runRoof(house).model);
    const mid = cols.find((c) => c.x === 4 && c.y === 4)!;
    const r = runRoof({ ...house, ...removeColumn(house, cols, mid.id)! });
    expect(r.model.supports).toHaveLength(11);
    expect(onLine(r, 'x', 4)).toBeCloseTo(12);
    expect(r.result.stability.isStable).toBe(true);
  });

  it('columns inside shorten the tie beams', () => {
    const worst = (r: Run) => Math.max(...r.result.elemResults.filter((e) => e.group === 'eave').map((e) => e.dc));
    const wide = { ...house, W: 12, L: 16 };
    expect(worst(runRoof(wide))).toBeLessThan(worst(runRoof({ ...wide, gridBeams: false })));
  });

  it('is kept in a saved file, and bad bays are reported', () => {
    const inp = { ...house, gridX: [3, 5] };
    const back = parseProjectState(JSON.parse(JSON.stringify({ module: 'roof', roofInp: inp })));
    expect(back.issues).toEqual([]);
    expect(back.state.roofInp).toMatchObject({ gridBeams: true, gridX: [3, 5] });
    expect(parseProjectState({ module: 'roof', roofInp: { ...inp, gridX: 'x' } }).issues).toContain('gridX');
    expect(parseProjectState({ module: 'roof', roofInp: { ...house, gridBeams: undefined } }).state.roofInp.gridBeams).toBe(false);
  });
});
