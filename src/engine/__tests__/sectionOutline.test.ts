import { describe, expect, it } from 'vitest';
import { buildRoofModel } from '../fem3dSolver';
import { INITIAL_ROOF } from '../projectSchema';
import { barAxes, sectionOutline, type Pt, type V3 } from '../sectionOutline';
import { SEC_MAP } from '../sections';

const area = (p: Pt[]) => p.reduce((s, [x, y], i) => {
  const [u, v] = p[(i + 1) % p.length];
  return s + (x * v - u * y) / 2;
}, 0);
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('section shapes of the 3D view', () => {
  it.each(Object.values(SEC_MAP))('$id has its catalogue size and area', (sec) => {
    const parts = sectionOutline(sec);
    const pts = parts.flatMap((p) => p.outer);
    const size = (k: 0 | 1) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]));
    expect(size(1) * 1000).toBeCloseTo(sec.d, 6);
    expect(size(0) * 1000).toBeCloseTo(sec.type === 'Z' ? 2 * sec.b - sec.t : sec.b, 6);
    parts.forEach((p) => expect(area(p.outer)).toBeGreaterThan(0));
    // Square corners against rounded ones in the catalogue
    const A = parts.reduce((s, p) => s + area(p.outer) - (p.hole ? area(p.hole) : 0), 0) * 1e4;
    expect(A / sec.A).toBeGreaterThan(0.85);
    expect(A / sec.A).toBeLessThan(1.15);
  });
});

describe('orientation of the bars', () => {
  it('axes are right-handed, square to the bar, and turn an open section the asked way', () => {
    const { x, y, z, flip } = barAxes([0, 0, 0], [0, 0, 5], [0.5, Math.sqrt(0.75), 0], [-1, 0, 0]);
    expect([dot(x, y), dot(y, z), dot(x, z)].every((v) => Math.abs(v) < 1e-12)).toBe(true);
    expect(dot([x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], z)).toBeCloseTo(1, 12);
    expect(dot(x, [-1, 0, 0])).toBeGreaterThan(0);
    expect(flip).toBe(true);
  });
  it('every purlin stands square to its roof plane and opens up the slope', () => {
    const { nodes, elems } = buildRoofModel({ ...INITIAL_ROOF, memberOverrides: {}, roofType: 'hip' });
    const purlins = elems.filter((e) => e.group === 'purlin');
    expect(purlins.length).toBeGreaterThan(20);
    const P = (i: number): V3 => [nodes[i].x, nodes[i].z, nodes[i].y];
    purlins.forEach((e) => {
      const n = e.roofNormal!;
      const { x, y } = barAxes(P(e.n1), P(e.n2), [n[0], n[2], n[1]], [-n[0], 0, -n[1]]);
      expect(dot(y, [n[0], n[2], n[1]])).toBeCloseTo(1, 6);
      expect(x[1]).toBeGreaterThan(0); // the open side is the higher one
    });
  });
  it('a vertical post still has an axis for its depth', () => {
    expect(dot(barAxes([0, 0, 0], [0, 2, 0]).y, [1, 0, 0])).toBeCloseTo(1, 12);
  });
});
