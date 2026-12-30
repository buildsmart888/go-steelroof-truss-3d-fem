import { describe, expect, it } from 'vitest';
import { fitBoard, gridCell, MAX_SCALE, MIN_SCALE, panBoard, pinchBoard, zoomBoard, type BoardView } from '../boardView';

const model = (v: BoardView, [px, py]: [number, number]) => [(px - v.x0) / v.k, (v.y0 - py) / v.k];
const PAD = { l: 80, r: 50, t: 110, b: 90 };

describe('view of the drawing board', () => {
  const v = fitBoard({ x0: -1, x1: 11, y0: -1, y1: 9 }, 1000, 700, PAD);

  it('fits the plan between its margins, centred', () => {
    const [l, r, t, b] = [v.x0 - v.k, v.x0 + 11 * v.k, v.y0 - 9 * v.k, v.y0 + v.k];
    expect(l).toBeGreaterThanOrEqual(PAD.l - 1e-6);
    expect(r).toBeLessThanOrEqual(1000 - PAD.r + 1e-6);
    expect(t).toBeGreaterThanOrEqual(PAD.t - 1e-6);
    expect(b).toBeLessThanOrEqual(700 - PAD.b + 1e-6);
    expect((l + r) / 2).toBeCloseTo((PAD.l + 1000 - PAD.r) / 2, 6);
    expect((t + b) / 2).toBeCloseTo((PAD.t + 700 - PAD.b) / 2, 6);
  });

  it('keeps the metre under the pointer when the wheel zooms', () => {
    const p: [number, number] = [333, 222];
    const z = zoomBoard(v, 1.7, p);
    expect(z.k).toBeCloseTo(v.k * 1.7, 9);
    model(z, p).forEach((m, i) => expect(m).toBeCloseTo(model(v, p)[i], 9));
  });

  it('stops at the smallest and the largest scale without moving away', () => {
    expect(zoomBoard(v, 1e9, [5, 5]).k).toBe(MAX_SCALE);
    const out = zoomBoard(v, 1e-9, [5, 5]);
    expect(out.k).toBe(MIN_SCALE);
    model(out, [5, 5]).forEach((m, i) => expect(m).toBeCloseTo(model(v, [5, 5])[i], 9));
  });

  it('pans by pixels and takes both fingers along', () => {
    expect(panBoard(v, 30, -20)).toEqual({ k: v.k, x0: v.x0 + 30, y0: v.y0 - 20 });
    const [from, to] = [[[100, 100], [200, 100]], [[80, 150], [280, 150]]] as [[[number, number], [number, number]], [[number, number], [number, number]]];
    const z = pinchBoard(v, from, to);
    expect(z.k).toBeCloseTo(2 * v.k, 9);
    [0, 1].forEach((f) => model(z, to[f]).forEach((m, i) => expect(m).toBeCloseTo(model(v, from[f])[i], 9)));
  });

  it('keeps grid lines apart at every scale', () => {
    for (let k = MIN_SCALE; k <= MAX_SCALE; k *= 1.3) expect(gridCell(k) * k).toBeGreaterThanOrEqual(22);
    expect(gridCell(40)).toBe(1);
  });
});
