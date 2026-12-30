import { describe, expect, it } from 'vitest';
import type { RoofInputs } from '../../types/steel';
import { runRoof } from '../analysis';
import { addBeam, addPost, beamSpot, cutBeam, moveBeam, planBeams, planPosts, postSpot, removePost, type PlanBeam } from '../floorEdits';
import { INITIAL_ROOF, parseProjectState } from '../projectSchema';
import { addPorch, outlineTemplate, planColumns, withOutline } from '../roofSketch';

type Run = ReturnType<typeof runRoof>;
const hip: RoofInputs = { ...INITIAL_ROOF, W: 8, L: 12, colSp: 4 };
const house: RoofInputs = { ...hip, gridBeams: true };
const inner = (r: Run) => planBeams(r.model).filter((b) => !b.wall);
const at = (r: Run, k: 'x' | 'y', v: number) => inner(r).filter((b) => Math.abs(b.a[k] - v) < 0.03 && Math.abs(b.b[k] - v) < 0.03);
const line = (b: PlanBeam) => [b.a, b.b] as [typeof b.a, typeof b.b];
const long = (l: PlanBeam[]) => l.reduce((s, b) => s + Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y), 0);
const post = (r: Run, x: number, y: number) => planPosts(r.model).some((p) => Math.hypot(p.x - x, p.y - y) < 0.03);
const load = (r: Run) => r.result.appliedByCase.Lr.Fz;
/** Level beams that end in the air */
const loose = (r: Run) => {
  const { nodes, elems, supports } = r.model;
  const count = new Map<number, number>();
  elems.filter((e) => e.group === 'eave' && !e.isOverhang && nodes[e.n1].z < 0.01).forEach((e) => [e.n1, e.n2].forEach((n) => count.set(n, (count.get(n) ?? 0) + 1)));
  return [...count].filter(([n, c]) => c < 2 && !supports.some((s) => s.nodeId === n)).length;
};
const sound = (r: Run, before: Run) => {
  expect(r.result.stability.isStable).toBe(true);
  expect(load(r) / load(before)).toBeCloseTo(1, 2);
  expect(loose(r)).toBe(0);
  const beams = planBeams(r.model);
  planPosts(r.model).forEach((p) => expect(beams.some((b) => {
    const len = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    return Math.abs((b.b.x - b.a.x) * (p.y - b.a.y) - (b.b.y - b.a.y) * (p.x - b.a.x)) / len < 0.03;
  })).toBe(true));
};

describe('beams that nearly coincide become one', () => {
  it('U house with a porch: no two parallel beams within 0.75 m side by side', () => {
    const inp = withOutline({ ...house }, addPorch(outlineTemplate('U'), 5, 0.4)!);
    const r = runRoof(inp);
    sound(r, r);
    const all = inner(r).filter((b) => Math.abs(b.a.y - b.b.y) < 0.02).map((b) => ({ v: b.a.y, lo: Math.min(b.a.x, b.b.x), hi: Math.max(b.a.x, b.b.x) }));
    all.forEach((p, i) => all.slice(i + 1).forEach((q) => {
      if (Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo) > 0.5) expect(Math.abs(p.v - q.v)).toBeGreaterThan(0.75);
    }));
  });

  it('a ready-made shape without a grid keeps its frame', () => {
    const r = runRoof(hip);
    expect(inner(r)).toHaveLength(2);
    expect(planPosts(r.model)).toHaveLength(2);
  });
});

describe('level beams edited on the plan', () => {
  const r0 = runRoof(house);

  it('lists whole lines with the spans between columns', () => {
    const [mid] = at(r0, 'x', 4);
    expect(long([mid])).toBeCloseTo(12);
    expect(mid.spans.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y))).toEqual([expect.closeTo(4), expect.closeTo(4), expect.closeTo(4)]);
    expect(planBeams(r0.model).filter((b) => b.wall)).toHaveLength(4);
  });

  it('deletes one span or the whole line, and brings it back', () => {
    const [mid] = at(r0, 'x', 4);
    const one = runRoof(cutBeam(house, mid.spans[1]));
    expect(long(at(one, 'x', 4))).toBeCloseTo(8);
    sound(one, r0);
    const none = cutBeam(house, line(mid));
    const all = runRoof(none);
    expect(at(all, 'x', 4)).toHaveLength(0);
    sound(all, r0);
    expect(addBeam(none, line(mid)).floorEdits!.cut).toEqual([]);
    expect(long(at(runRoof(addBeam(none, line(mid))), 'x', 4))).toBeCloseTo(12);
  });

  it('a post whose beam is gone moves along the ridge to the next beam, or goes', () => {
    // Ridge of the 8×12 hip runs on x = 4 from y = 4 to y = 8
    expect(post(runRoof(hip), 4, 4)).toBe(true);
    const near = runRoof(moveBeam(hip, [{ x: 0, y: 4 }, { x: 8, y: 4 }], 1)!);
    expect(post(near, 4, 5)).toBe(true);
    expect(post(near, 4, 4)).toBe(false);
    sound(near, r0);
    const gone = runRoof(cutBeam(hip, [{ x: 0, y: 4 }, { x: 8, y: 4 }]));
    expect(planPosts(gone.model)).toHaveLength(1);
    sound(gone, r0);
  });

  it('moving a line takes the columns on it along; without them only the beam moves', () => {
    const [mid] = at(r0, 'x', 4);
    const cols = planColumns(house, r0.model);
    // Pushing is square to the line, so its sign follows the way the line runs
    const by = mid.b.y > mid.a.y ? -1 : 1;
    const moved = moveBeam(house, line(mid), by, cols)!;
    const r = runRoof(moved);
    expect(long(at(r, 'x', 5))).toBeCloseTo(12);
    expect(at(r, 'x', 4)).toHaveLength(0);
    expect(r.model.supports.filter((s) => s.x === 5)).toHaveLength(4);
    expect(r.model.supports).toHaveLength(12);
    sound(r, r0);
    const only = moveBeam(house, line(mid), by)!;
    expect(only.customSupports).toBeUndefined();
    expect(moveBeam(house, line(mid), 4 * by, cols)).toBeNull();
    expect(moveBeam({ ...house, importedFromLabel: 'RC', customSupports: cols }, line(mid), by, cols)!.customSupports).toBe(cols);
  });

  it('a drawn beam runs on to the next beam and carries the ridge above it', () => {
    const r = runRoof(addBeam(hip, [{ x: 0, y: 6 }, { x: 7, y: 6 }]));
    expect(long(at(r, 'y', 6))).toBeCloseTo(8);
    expect(post(r, 4, 6)).toBe(true);
    sound(r, r0);
    // On top of a beam that is there it changes nothing
    expect(runRoof(addBeam(hip, [{ x: 0, y: 4 }, { x: 8, y: 4 }])).model.elems).toHaveLength(runRoof(hip).model.elems.length);
  });

  it('a column no beam reaches is named, left out of the frame and still on the plan', () => {
    const c = r0.model.supports.find((s) => s.x === 4 && s.y === 4)!;
    const inp = [...at(r0, 'x', 4), ...at(r0, 'y', 4)].reduce((i, b) => cutBeam(i, line(b)), house);
    const r = runRoof(inp);
    expect(r.model.issues!.some((i) => i.level === 'info' && i.en.includes(`column ${c.label}`))).toBe(true);
    expect(r.model.supports).toHaveLength(11);
    expect(planColumns(inp, r.model)).toHaveLength(12);
    sound(r, r0);
  });
});

describe('king posts edited on the plan', () => {
  const r0 = runRoof(hip);

  it('deletes, adds and moves', () => {
    const cut = removePost(hip, { x: 4, y: 4 });
    const a = runRoof(cut);
    expect(planPosts(a.model)).toHaveLength(1);
    sound(a, r0);
    const back = runRoof(addPost(cut, { x: 4, y: 4 }));
    expect(planPosts(back.model)).toHaveLength(2);
    const moved = runRoof(addPost(cut, { x: 4, y: 5 }));
    expect(post(moved, 4, 5)).toBe(true);
    // Nothing was under it, so it brings its own beam
    expect(long(at(moved, 'y', 5))).toBeCloseTo(8);
    sound(moved, r0);
  });

  it('under a hip the post is as high as the hip there', () => {
    const r = runRoof(addPost(hip, { x: 2, y: 2 }));
    expect(planPosts(r.model).find((p) => Math.abs(p.x - 2) < 0.02)!.h).toBeCloseTo(2 * Math.tan((25 * Math.PI) / 180), 2);
    sound(r, r0);
  });

  it('works for posts under rafter beams', () => {
    const inp = { ...hip, W: 12, L: 16, rafterBeam: true };
    const r = runRoof(inp);
    const ridge = Math.max(...planPosts(r.model).map((p) => p.h));
    const low = planPosts(r.model).find((p) => p.h < ridge - 0.5)!;
    const less = runRoof(removePost(inp, low));
    expect(post(less, low.x, low.y)).toBe(false);
    sound(less, r);
  });

  it('a post that no longer has a roof line above it is reported', () => {
    const r = runRoof(addPost(hip, { x: 1, y: 6 }));
    expect(r.model.issues!.some((i) => i.level === 'info' && i.en.includes('king post'))).toBe(true);
    expect(planPosts(r.model)).toHaveLength(2);
  });

  it('finds the spot under the ridge, on a beam when close, and refuses elsewhere', () => {
    expect(postSpot(r0.model, { x: 4.1, y: 4.15 }, 0.25, 0.3)).toEqual({ x: 4, y: 4 });
    expect(postSpot(r0.model, { x: 4.1, y: 6.1 }, 0.25, 0.3)).toEqual({ x: 4, y: 6 });
    expect(postSpot(r0.model, { x: 1, y: 6 }, 0.25, 0.3)).toBeNull();
  });
});

describe('drawing and saving', () => {
  it('the end of a beam goes to a column, or square from the start to the next beam', () => {
    const { model } = runRoof(house);
    const cols = planColumns(house, model);
    expect(beamSpot(model, cols, null, { x: 3.9, y: 4.1 }, 0.25, 0.3)).toEqual({ x: 4, y: 4 });
    expect(beamSpot(model, cols, { x: 0, y: 6 }, { x: 7.9, y: 6.2 }, 0.25, 0.3)).toEqual({ x: 8, y: 6 });
  });

  it('edits are kept in a saved file; broken ones are dropped and reported', () => {
    const inp = addPost(cutBeam(hip, [{ x: 0, y: 4 }, { x: 8, y: 4 }]), { x: 4, y: 6 });
    const back = parseProjectState(JSON.parse(JSON.stringify({ module: 'roof', roofInp: inp })));
    expect(back.issues).toEqual([]);
    expect(back.state.roofInp.floorEdits).toEqual(inp.floorEdits);
    const bad = parseProjectState({ module: 'roof', roofInp: { ...hip, floorEdits: { cut: [[1, 2]], add: 'x', postOn: [[1, 'a']] } } });
    expect(bad.issues).toContain('floorEdits');
    expect(bad.state.roofInp.floorEdits).toBeUndefined();
  });
});
