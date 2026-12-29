/**
 * Wind on each roof slope by its position to the wind (windward, leeward, or side), in addition to the uniform
 * pressure and suction. External coefficients follow ASCE 7 Fig. 27.3-1 (MWFRS roofs) with gust factor 0.85 and an
 * enclosed building (GCpi = ±0.18): p = q·(G·Cp − GCpi), positive towards the roof.
 */
export const GUST = 0.85;
export const GCPI = 0.18;

/** Coefficients of the uniform wind cases */
export const UNIFORM_PRESSURE = 0.6;
export const UNIFORM_SUCTION = 0.85;

export interface WindCase {
  id: string;
  /** Plan direction the wind blows towards */
  dir: [number, number];
  /** 'down': largest pressure with internal suction. 'up': largest suction with internal pressure. */
  effect: 'down' | 'up';
  th: string;
}

const ARROWS: Array<[string, [number, number]]> = [
  ['X+', [1, 0]], ['X−', [-1, 0]], ['Y+', [0, 1]], ['Y−', [0, -1]],
];

export const ROOF_WIND_CASES: WindCase[] = ARROWS.flatMap(([n, dir]) => [
  { id: `${n}d`, dir, effect: 'down' as const, th: `ลม ${n} กดสูงสุด` },
  { id: `${n}u`, dir, effect: 'up' as const, th: `ลม ${n} ดูดสูงสุด` },
]);

/** A plane truss sees wind from both sides, and along the ridge (only the suction case matters there) */
export const TRUSS_WIND_CASES: WindCase[] = ROOF_WIND_CASES.filter((c) => c.dir[0] !== 0 || c.id === 'Y+u');

const ANGLES = [10, 15, 20, 25, 30, 35, 45, 60];
const HL = [0.25, 0.5, 1.0];
/** Windward Cp: [suction, pressure] rows by h/L, columns by angle */
const WINDWARD_LOW = [
  [-0.7, -0.5, -0.3, -0.2, -0.2, 0.0, 0.4, 0.6],
  [-0.9, -0.7, -0.4, -0.3, -0.2, -0.2, 0.0, 0.6],
  [-1.3, -1.0, -0.7, -0.5, -0.3, -0.2, 0.0, 0.6],
];
const WINDWARD_HIGH = [
  [-0.18, 0.0, 0.2, 0.3, 0.3, 0.4, 0.4, 0.6],
  [-0.18, -0.18, 0.0, 0.2, 0.2, 0.3, 0.4, 0.6],
  [-0.18, -0.18, -0.18, 0.0, 0.2, 0.2, 0.3, 0.6],
];
const LEEWARD_ANGLES = [10, 15, 20];
const LEEWARD = [
  [-0.3, -0.5, -0.6],
  [-0.5, -0.5, -0.6],
  [-0.7, -0.6, -0.6],
];

function lerp(xs: number[], ys: number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  }
  return ys[ys.length - 1];
}

const table = (rows: number[][], angles: number[], theta: number, hL: number) =>
  lerp(HL, rows.map((r) => lerp(angles, r, theta)), hL);

export type Facing = 'windward' | 'leeward' | 'side';

/** Position of a slope to the wind, from its outward normal */
export function facing(normal: readonly number[], dir: readonly number[]): Facing {
  const h = Math.hypot(normal[0], normal[1]);
  if (h < 0.17) return 'side'; // flatter than 10°
  const c = (normal[0] * dir[0] + normal[1] * dir[1]) / h;
  return c < -0.5 ? 'windward' : c > 0.5 ? 'leeward' : 'side';
}

/** External pressure coefficient for a slope of `theta` degrees */
export function externalCp(face: Facing, theta: number, hL: number, effect: WindCase['effect']): number {
  if (face === 'windward' && theta >= 9.9) {
    return table(effect === 'up' ? WINDWARD_LOW : WINDWARD_HIGH, ANGLES, theta, hL);
  }
  if (face === 'leeward' && theta >= 9.9) return table(LEEWARD, LEEWARD_ANGLES, theta, hL);
  return effect === 'up' ? lerp([0.5, 1.0], [-0.9, -1.3], hL) : -0.18;
}

/** Net pressure as a fraction of q, positive towards the roof */
export function netCoefficient(normal: readonly number[], c: WindCase, hL: number): number {
  const theta = (Math.atan2(Math.hypot(normal[0], normal[1]), Math.abs(normal[2])) * 180) / Math.PI;
  const cp = externalCp(facing(normal, c.dir), theta, hL, c.effect);
  return GUST * cp + (c.effect === 'down' ? GCPI : -GCPI);
}
