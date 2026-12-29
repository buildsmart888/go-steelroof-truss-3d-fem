import type { SteelSection } from '../types/steel';

/** Section properties that the catalogue does not list, worked out from the plate dimensions (cm units). */
export interface SectionProps {
  /** Torsion constant (cm⁴) */
  J: number;
  /** Warping constant (cm⁶) */
  Cw: number;
  /** Distance between flange centroids (cm) */
  ho: number;
  /** Effective radius of gyration for LTB, AISC F2-7 (cm) */
  rts: number;
  /** Distance from the centroid to the shear centre (cm) */
  xo: number;
  /** Polar radius of gyration about the shear centre (cm) */
  ro: number;
  /** Distance from the back of the web to the centroid, C sections (cm) */
  xBar: number;
  /** Smallest radius of gyration; a Z section buckles about an axis inclined to its web (cm) */
  rMin: number;
}

type P2 = [number, number];

/** Centreline of a lipped C or Z section, lip to lip (cm). The web lies on x = 0. */
function lippedCentreline(sec: SteelSection): P2[] {
  const h = (sec.d - sec.t) / 10;
  const b = (sec.b - sec.t) / 10;
  const c = Math.max(0, (sec.c ?? 0) - sec.t / 2) / 10;
  const low = sec.type === 'Z' ? -b : b;
  return [[low, c], [low, 0], [0, 0], [0, h], [b, h], [b, h - c]];
}

/** Shear centre and warping constant of an open thin-walled section by sectorial coordinates */
function openThinWalled(pts: P2[], t: number) {
  const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const A = seg.reduce((s, l) => s + l * t, 0);
  const mean = (f: number[]) => seg.reduce((s, l, i) => s + (l * t * (f[i] + f[i + 1])) / 2, 0) / A;
  const cx = mean(pts.map((p) => p[0]));
  const cy = mean(pts.map((p) => p[1]));
  const x = pts.map((p) => p[0] - cx);
  const y = pts.map((p) => p[1] - cy);
  const I = (f: number[], g: number[]) =>
    seg.reduce((s, l, i) => s + ((l * t) / 6) * (2 * f[i] * g[i] + 2 * f[i + 1] * g[i + 1] + f[i] * g[i + 1] + f[i + 1] * g[i]), 0);
  const sector = (px: number, py: number) => {
    const w = [0];
    seg.forEach((_, i) => w.push(w[i] + (x[i] - px) * (y[i + 1] - py) - (x[i + 1] - px) * (y[i] - py)));
    return w;
  };
  const Ix = I(y, y);
  const Iy = I(x, x);
  const Ixy = I(x, y);
  const w0 = sector(0, 0);
  const D = Ix * Iy - Ixy * Ixy;
  const xs = (I(w0, y) * Iy - I(w0, x) * Ixy) / D;
  const ys = -(I(w0, x) * Ix - I(w0, y) * Ixy) / D;
  const raw = sector(xs, ys);
  const m = mean(raw);
  const w = raw.map((v) => v - m);
  return { xo: Math.hypot(xs, ys), Cw: I(w, w), J: (A * t * t) / 3, xBar: cx + t / 2, rMin: Math.sqrt(((Ix + Iy) / 2 - Math.hypot((Ix - Iy) / 2, Ixy)) / A) };
}

function compute(sec: SteelSection): SectionProps {
  const [d, b, t] = [sec.d / 10, sec.b / 10, sec.t / 10];
  const base = { Cw: 0, ho: d - t, rts: sec.ry, xo: 0, xBar: 0, rMin: Math.min(sec.rx, sec.ry) };
  let p: Omit<SectionProps, 'ro'>;
  switch (sec.type) {
    case 'H': {
      const tf = (sec.tf ?? sec.t) / 10;
      const tw = (sec.tw ?? sec.t) / 10;
      const ho = d - tf;
      const Cw = (sec.Iy * ho * ho) / 4;
      p = { ...base, J: (2 * b * tf ** 3 + ho * tw ** 3) / 3, Cw, ho, rts: Math.sqrt(Math.sqrt(sec.Iy * Cw) / sec.Sx) };
      break;
    }
    case 'BOX':
    case '2C': {
      const am = (d - t) * (b - t);
      p = { ...base, J: (4 * am * am * t) / (2 * (d + b - 2 * t)) };
      break;
    }
    case 'PIPE':
      p = { ...base, J: 2 * sec.Ix };
      break;
    case 'L':
    case '2L': {
      const n = sec.type === '2L' ? 2 : 1;
      const cy = d - sec.Ix / sec.Sx;
      const e = Math.max(0, cy - t / 2);
      p = { ...base, J: (n * (2 * d - t) * t ** 3) / 3, xo: n === 2 ? e : e * Math.SQRT2 };
      break;
    }
    default: {
      const o = openThinWalled(lippedCentreline(sec), t);
      p = { ...base, ...o, rMin: Math.min(sec.ry, o.rMin), rts: Math.sqrt(Math.sqrt(sec.Iy * o.Cw) / sec.Sx) };
    }
  }
  if (sec.J) p.J = sec.J;
  if (sec.Cw) p.Cw = sec.Cw;
  return { ...p, ro: Math.sqrt((sec.Ix + sec.Iy) / sec.A + p.xo ** 2) };
}

const cache = new WeakMap<SteelSection, SectionProps>();

export function sectionProps(sec: SteelSection): SectionProps {
  let p = cache.get(sec);
  if (!p) cache.set(sec, (p = compute(sec)));
  return p;
}

/** Lip channels and Z purlins are cold formed, so they are designed to AISI S100 whatever their grade. */
export const isColdFormedShape = (sec: SteelSection): boolean =>
  sec.type === 'C' || sec.type === 'Z' || sec.type === '2C';
