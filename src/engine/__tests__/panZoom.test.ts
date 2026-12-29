import { describe, expect, it } from 'vitest';
import { buildRoofModel } from '../fem3dSolver';
import { middleFrame, roofFrameLines, roofSectionElems } from '../figures';
import { FULL_VIEW, MAX_ZOOM, MIN_ZOOM, panBy, pinch, zoomAt, type View } from '../panZoom';
import { INITIAL_ROOF } from '../projectSchema';

/** Screen position of a drawing point, in units of the full drawing */
const screen = (v: View, x: number, y: number) => [(x - v.x) * v.k, (y - v.y) * v.k];

describe('zoom and pan of the 2D view', () => {
  it('keeps the point under the pointer while zooming', () => {
    const v: View = { x: 40, y: -10, k: 1.7 };
    const w = zoomAt(v, 1.9, 300, 120);
    screen(w, 300, 120).forEach((c, i) => expect(c).toBeCloseTo(screen(v, 300, 120)[i], 9));
  });
  it('stays inside its limits', () => {
    expect(zoomAt(FULL_VIEW, 1e6, 0, 0).k).toBe(MAX_ZOOM);
    expect(zoomAt(FULL_VIEW, 1e-6, 0, 0).k).toBe(MIN_ZOOM);
    const far = panBy(FULL_VIEW, 1e6, -1e6, 960, 620);
    expect(far.x).toBeGreaterThan(-960);
    expect(far.y).toBeLessThan(620);
  });
  it('follows both fingers', () => {
    const from: [number, number][] = [[100, 100], [200, 100]];
    const to: [number, number][] = [[80, 140], [280, 140]];
    const w = pinch(FULL_VIEW, from, to, 960, 620);
    expect(w.k).toBeCloseTo(2, 9);
    from.forEach((p, i) => screen(w, ...p).forEach((c, k) => expect(c).toBeCloseTo(to[i][k], 9)));
  });
});

describe('sections of a roof', () => {
  it('every frame line gives a section and the middle one is the default', () => {
    const model = buildRoofModel({ ...INITIAL_ROOF, memberOverrides: {}, roofType: 'gable' });
    const lines = roofFrameLines(model);
    expect(lines.length).toBeGreaterThan(5);
    lines.forEach((y) => expect(roofSectionElems(model, y).length).toBeGreaterThan(0));
    expect(roofSectionElems(model)).toEqual(roofSectionElems(model, middleFrame(model)));
  });
});
