import type { SteelSection } from '../types/steel';

/**
 * Cross-section outlines (m) for the 3D view, y along the depth, centred on the bounding box.
 * Each part is one closed loop with optional holes. An open C faces +x.
 */
export type Pt = [number, number];
export interface OutlinePart {
  outer: Pt[];
  hole?: Pt[];
}

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const circle = (r: number, n = 24): Pt[] => Array.from({ length: n }, (_, i): Pt => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]);

/** Lipped channel with its web on the left at x0, open to the right */
const lippedC = (x0: number, b: number, d: number, c: number, t: number): Pt[] => {
  const [l, r, h] = [x0, x0 + b, d / 2];
  return [
    [l, -h], [r, -h], [r, -h + c], [r - t, -h + c], [r - t, -h + t], [l + t, -h + t],
    [l + t, h - t], [r - t, h - t], [r - t, h - c], [r, h - c], [r, h], [l, h],
  ];
};
const mirrorX = (p: Pt[]): Pt[] => p.map(([x, y]): Pt => [-x, y]).reverse();

/** Angle with its flange at the top and its stem down the left side */
const angle = (x0: number, b: number, d: number, t: number): Pt[] => {
  const h = d / 2;
  return [[x0, -h], [x0 + t, -h], [x0 + t, h - t], [x0 + b, h - t], [x0 + b, h], [x0, h]];
};

export function sectionOutline(sec: SteelSection): OutlinePart[] {
  const [d, b, t, c] = [sec.d / 1000, sec.b / 1000, sec.t / 1000, Math.max(sec.c ?? 0, sec.t) / 1000];
  switch (sec.type) {
    case 'BOX':
      return [{ outer: rect(-b / 2, -d / 2, b / 2, d / 2), hole: rect(-b / 2 + t, -d / 2 + t, b / 2 - t, d / 2 - t) }];
    case 'PIPE':
      return [{ outer: circle(d / 2), ...(t < d / 2 - 1e-6 && { hole: circle(d / 2 - t) }) }];
    case 'H': {
      const [w, f, h] = [(sec.tw ?? sec.t) / 2000, (sec.tf ?? sec.t) / 1000, d / 2];
      return [{
        outer: [
          [-b / 2, -h], [b / 2, -h], [b / 2, -h + f], [w, -h + f], [w, h - f], [b / 2, h - f],
          [b / 2, h], [-b / 2, h], [-b / 2, h - f], [-w, h - f], [-w, -h + f], [-b / 2, -h + f],
        ],
      }];
    }
    case 'C':
      return [{ outer: lippedC(-b / 2, b, d, c, t) }];
    case 'Z': {
      // Two equal flanges on opposite sides of the web
      const [h, x, w] = [d / 2, b - t / 2, t / 2];
      return [{
        outer: [
          [-w, -h], [x, -h], [x, -h + c], [x - t, -h + c], [x - t, -h + t], [w, -h + t], [w, h],
          [-x, h], [-x, h - c], [-x + t, h - c], [-x + t, h - t], [-w, h - t],
        ],
      }];
    }
    case '2C': {
      const left = lippedC(-b / 2, b / 2, d, c, t);
      return [{ outer: left }, { outer: mirrorX(left) }];
    }
    case 'L':
      return [{ outer: angle(-b / 2, b, d, t) }];
    case '2L': {
      // b is the width over both legs; the rest is the gap for the gusset
      const leg = Math.min(d, b / 2);
      const right = angle(b / 2 - leg, leg, d, t);
      return [{ outer: right }, { outer: mirrorX(right) }];
    }
  }
}

export type V3 = [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Right-handed axes of a bar drawn in a y-up scene: x across, y along the section depth, z along the bar.
 * `up` is the direction the depth should face; `open` the direction an open section should face.
 * When the bar has to be drawn from its far end to face that way, `flip` is true.
 */
export function barAxes(from: V3, to: V3, up: V3 = [0, 1, 0], open?: V3): { x: V3; y: V3; z: V3; flip: boolean } {
  let z = unit([to[0] - from[0], to[1] - from[1], to[2] - from[2]]);
  // The same rule as the solver: a post has its depth across the building
  const ref: V3 = Math.abs(dot(z, unit(up))) > 0.92 ? [1, 0, 0] : up;
  let x = unit(cross(ref, z));
  const flip = open !== undefined && dot(x, open) < -1e-9;
  if (flip) {
    z = [-z[0], -z[1], -z[2]];
    x = [-x[0], -x[1], -x[2]];
  }
  return { x, y: cross(z, x), z, flip };
}
