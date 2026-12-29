import type { SteelSection } from '../types/steel';
import { sectionProps } from './sectionProps';

/**
 * AISI S100-16 member strength of lip channels (C), Z purlins and two channels welded toe to toe (2C).
 * Effective width method with global (Ch. E2/F2), local (E3/F3) and distortional (E4/F4) limit states.
 * Units: kgf, cm. The inside bend radius is taken equal to the thickness, which gives the widest flats.
 */
const MU = 0.3;
const G = 7.8e5;

/** Resistance and safety factors of AISI S100-16 */
export const AISI_FACTORS = {
  T: { phi: 0.9, omega: 1.67 },
  C: { phi: 0.85, omega: 1.8 },
  B: { phi: 0.9, omega: 1.67 },
  V: { phi: 0.95, omega: 1.6 },
  /** Web crippling, fastened to support, one flange loaded, at an end bearing */
  W: { phi: 0.85, omega: 1.75 },
} as const;

export const flats = (sec: SteelSection) => {
  const t = sec.t / 10;
  const half = sec.type === '2C' ? sec.b / 20 : sec.b / 10;
  return { t, h: sec.d / 10 - 4 * t, w: half - 4 * t, D: (sec.c ?? 0) / 10, lip: Math.max(0, (sec.c ?? 0) / 10 - 2 * t) };
};

/** Effective width of a flat element at stress f (S100 App. 1.1) */
export function effWidth(w: number, t: number, k: number, f: number, E: number): number {
  if (w <= 0 || f <= 0) return Math.max(0, w);
  const lam = Math.sqrt(f / ((k * Math.PI ** 2 * E) / (12 * (1 - MU * MU) * (w / t) ** 2)));
  return lam <= 0.673 ? w : (w * (1 - 0.22 / lam)) / lam;
}

/** Flange with a simple lip in uniform compression (S100 App. 1.3): effective flange and lip widths, and the flange plate coefficient. */
export function lippedFlange(sec: SteelSection, f: number, E: number): { b: number; ds: number; k: number; RI: number } {
  const { t, w, D, lip } = flats(sec);
  const dsFull = effWidth(lip, t, 0.43, f, E);
  if (sec.type === '2C') return { b: effWidth(w, t, 4, f, E), ds: dsFull, k: 4, RI: 1 };
  const S = 1.28 * Math.sqrt(E / f);
  const wt = w / t;
  if (wt <= 0.328 * S) return { b: w, ds: dsFull, k: 4, RI: 1 };
  const Ia = Math.min(399 * t ** 4 * (wt / S - 0.328) ** 3, t ** 4 * ((115 * wt) / S + 5));
  const RI = Math.min(1, (lip ** 3 * t) / 12 / Ia);
  const n = Math.max(1 / 3, 0.582 - wt / (4 * S));
  const Dw = D / w;
  const k = Math.min(4, (Dw <= 0.25 ? 3.57 : 4.82 - 5 * Math.min(Dw, 0.8)) * RI ** n + 0.43);
  return { b: effWidth(w, t, k, f, E), ds: dsFull * RI, k, RI };
}

/** Effective area at uniform stress f */
export function effectiveArea(sec: SteelSection, f: number, E: number): number {
  const { t, h, w, lip } = flats(sec);
  const fl = lippedFlange(sec, f, E);
  const parts = sec.type === '2C' ? 2 : 1;
  const lost = 2 * (w - fl.b + lip - fl.ds) + h - effWidth(h, t, 4, f, E);
  return Math.max(0.2 * sec.A, sec.A - parts * lost * t);
}

/** Effective section about the strong axis with the extreme compression fibre at stress f */
export interface EffectiveBending {
  Se: number;
  /** Shift of the neutral axis from mid-depth towards the tension flange (cm) */
  yBar: number;
  /** Effective widths of the flange, lip, and the two parts of the compressed web (cm) */
  b: number;
  ds: number;
  b1: number;
  b2: number;
  /** Area and second moment about mid-depth of the parts left out */
  goneA: number;
  goneI: number;
}

export const effectiveSx = (sec: SteelSection, f: number, E: number): number => effectiveBending(sec, f, E).Se;

export function effectiveBending(sec: SteelSection, f: number, E: number): EffectiveBending {
  const { t, h, w, lip } = flats(sec);
  const parts = sec.type === '2C' ? 2 : 1;
  const c = sec.d / 20;
  const fl = lippedFlange(sec, f, E);
  let yBar = 0; // shift of the neutral axis from mid-depth, positive towards the tension flange
  let out: EffectiveBending = { Se: sec.Sx, yBar: 0, b: fl.b, ds: fl.ds, b1: 0, b2: 0, goneA: 0, goneI: 0 };
  for (let i = 0; i < 12; i++) {
    const yc = c + yBar; // compression fibre to neutral axis
    const top = yc - 2 * t; // compressed part of the flat web
    const f1 = (f * top) / yc;
    const psi = (h - top) / top;
    const k = 4 + 2 * (1 + psi) ** 3 + 2 * (1 + psi);
    const be = effWidth(h, t, k, f1, E);
    const b1 = be / (3 + psi);
    const b2 = sec.d / (sec.type === '2C' ? sec.b / 2 : sec.b) <= 4 ? (psi > 0.236 ? be / 2 : be - b1) : be / (1 + psi) - b1;
    const gone: Array<[number, number, number]> = [
      // [area, distance above mid-depth, own inertia]
      [parts * (w - fl.b) * t, c - t / 2, 0],
      [parts * (lip - fl.ds) * t, c - 2 * t - fl.ds - (lip - fl.ds) / 2, 0],
    ];
    const hole = Math.max(0, top - b1 - b2);
    gone.push([parts * hole * t, c - 2 * t - b1 - hole / 2, (parts * t * hole ** 3) / 12]);
    const goneA = gone.reduce((s, g) => s + g[0], 0);
    const goneI = gone.reduce((s, g) => s + g[2] + g[0] * g[1] ** 2, 0);
    const Ae = sec.A - goneA;
    const next = gone.reduce((s, g) => s + g[0] * g[1], 0) / Ae;
    const Ie = sec.Ix - goneI - Ae * next ** 2;
    out = { Se: goneA < 1e-9 ? sec.Sx : Math.min(sec.Sx, Ie / (c + next)), yBar: next, b: fl.b, ds: fl.ds, b1, b2, goneA, goneI };
    if (Math.abs(next - yBar) < 1e-5) break;
    yBar = next;
  }
  return out;
}

/** Effective section modulus about the weak axis: the worse of lips or web in compression */
export function effectiveSy(sec: SteelSection, Fy: number, E: number): number {
  const { t, h, w, lip } = flats(sec);
  if (sec.type === '2C') {
    const lost = h - effWidth(h, t, 4, Fy, E);
    const x = sec.b / 20 - t / 2;
    return Math.max(0.2 * sec.Sy, (sec.Iy - 2 * lost * t * x * x) / (sec.b / 20));
  }
  const xb = sectionProps(sec).xBar;
  const far = sec.type === 'Z' ? sec.b / 10 - t / 2 : sec.b / 10 - xb;
  const lipLost = 2 * (lip - effWidth(lip, t, 0.43, Fy, E)) * t;
  const lipsInComp = (sec.Iy - lipLost * far ** 2) / (sec.Iy / sec.Sy);
  if (sec.type === 'Z') return Math.max(0.2 * sec.Sy, Math.min(sec.Sy, lipsInComp - 2 * (w - lippedFlange(sec, Fy, E).b) * t * far * 0.5));
  // Web side in compression while the lips reach yield in tension
  const webLost = (h - effWidth(h, t, 4, Math.min(Fy, (Fy * xb) / far), E)) * t;
  const Ae = sec.A - webLost;
  const shift = (webLost * (xb - t / 2)) / Ae;
  const Ie = sec.Iy - webLost * (xb - t / 2) ** 2 - Ae * shift ** 2;
  const webInComp = Ie / Math.max(far - shift, xb + shift);
  return Math.max(0.2 * sec.Sy, Math.min(sec.Sy, lipsInComp, webInComp));
}

/** Elastic distortional buckling stress of the flange–web junction (S100 App. 2.3.1.3 and 2.3.3.3), no sheeting restraint */
export const distortionalStress = (sec: SteelSection, E: number, bending: boolean, Lm = Infinity): number =>
  distortionalBuckling(sec, E, bending, Lm)?.Fcrd ?? Infinity;

/** Stiffness terms behind the distortional buckling stress; undefined for a closed section or one without lips */
export function distortionalBuckling(sec: SteelSection, E: number, bending: boolean, Lm = Infinity) {
  const t = sec.t / 10;
  const ho = sec.d / 10;
  const b = sec.b / 10 - t;
  const d = (sec.c ?? 0) / 10 - t / 2;
  if (sec.type === '2C' || d <= 0) return undefined;
  const s = b + d;
  const Af = s * t;
  const Jf = (s * t ** 3) / 3;
  const Ixf = (t * (t * t * b * b + 4 * b * d ** 3 + t * t * b * d + d ** 4)) / (12 * s);
  const Iyf = (t * (b ** 4 + 4 * d * b ** 3)) / (12 * s);
  const Ixyf = (t * b * b * d * d) / (4 * s);
  const xo = (b * b) / (2 * s);
  const hx = -(b * b + 2 * d * b) / (2 * s);
  const yo = -(d * d) / (2 * s);
  const X = xo - hx;
  const plate = 1 - MU * MU;
  const warp = Ixf * X * X - (Ixyf ** 2 / Iyf) * X * X;
  const Lcr = bending
    ? (((4 * Math.PI ** 4 * ho * plate) / t ** 3) * warp + (Math.PI ** 4 * ho ** 4) / 720) ** 0.25
    : (((6 * Math.PI ** 4 * ho * plate) / t ** 3) * warp) ** 0.25;
  const L = Math.min(Lcr, Lm);
  const q = Math.PI / L;
  const kfe = q ** 4 * E * warp + q * q * G * Jf;
  const kfg = q * q * (Af * (X * X * (Ixyf / Iyf) ** 2 - 2 * yo * X * (Ixyf / Iyf) + hx * hx + yo * yo) + Ixf + Iyf);
  let kwe: number;
  let kwg: number;
  if (bending) {
    kwe = ((E * t ** 3) / (12 * plate)) * (3 / ho + (q * q * 19 * ho) / 60 + (q ** 4 * ho ** 3) / 240);
    const r = L / ho;
    const xi = 2; // symmetric bending
    kwg =
      (((ho * t * Math.PI ** 2) / 13440) *
        ((45360 * (1 - xi) + 62160) * r * r + 448 * Math.PI ** 2 + (1 / (r * r)) * (53 + 3 * (1 - xi)) * Math.PI ** 4)) /
      (Math.PI ** 4 + 28 * Math.PI ** 2 * r * r + 420 * r ** 4);
  } else {
    kwe = (E * t ** 3) / (6 * ho * plate);
    kwg = (q * q * t * ho ** 3) / 60;
  }
  return { Fcrd: (kfe + kwe) / (kfg + kwg), L, kfe, kwe, kfg, kwg };
}

export interface CfCompression {
  Fe: number;
  Fn: number;
  Ae: number;
  Pn: number;
  torsional: boolean;
  distortional: boolean;
}

/** Nominal axial strength. Lx, Ly and Lz are effective buckling lengths (cm); 0 means continuously held. */
export function cfCompression(sec: SteelSection, Fy: number, E: number, Lx: number, Ly: number, Lz: number): CfCompression {
  const p = sectionProps(sec);
  const euler = (L: number, r: number) => (L > 0 ? (Math.PI ** 2 * E) / (L / r) ** 2 : Infinity);
  const sx = euler(Lx, sec.rx);
  const sy = euler(Ly, p.rMin);
  let Fe = Math.min(sx, sy);
  let torsional = false;
  if (sec.type !== '2C' && Lz > 0) {
    const st = (G * p.J + (Math.PI ** 2 * E * p.Cw) / (Lz * Lz)) / (sec.A * p.ro * p.ro);
    const beta = 1 - (p.xo / p.ro) ** 2;
    const s = sx + st;
    const ft = !Number.isFinite(s) ? st : beta > 0.999 ? st : (s - Math.sqrt(s * s - 4 * beta * sx * st)) / (2 * beta);
    if (ft < Fe) {
      Fe = ft;
      torsional = true;
    }
  }
  Fe = Math.min(Fe, 1e9);
  const lc2 = Fy / Fe;
  const Fn = lc2 <= 2.25 ? 0.658 ** lc2 * Fy : (0.877 / lc2) * Fy;
  const Ae = effectiveArea(sec, Fn, E);
  let Pn = Ae * Fn;
  const Pcrd = sec.A * distortionalStress(sec, E, false, Math.max(Lx, Lz) || Infinity);
  const Py = sec.A * Fy;
  const ld = Math.sqrt(Py / Pcrd);
  const Pnd = ld <= 0.561 ? Py : (1 - 0.25 * (Pcrd / Py) ** 0.6) * (Pcrd / Py) ** 0.6 * Py;
  const distortional = Pnd < Pn;
  if (distortional) Pn = Pnd;
  return { Fe, Fn, Ae, Pn, torsional, distortional };
}

export interface CfFlexure {
  Fe: number;
  Fn: number;
  Se: number;
  Mn: number;
  mode: 'yield' | 'ltb' | 'distortional' | 'rfactor';
}

/**
 * Nominal strong-axis flexural strength (kgf-cm). Lb = 0 means that the compression flange is held by the roof sheet.
 * `rFactor` applies S100 I6.2.1 for a tension flange fastened through to the sheet (wind uplift on a purlin).
 */
export function cfFlexure(sec: SteelSection, Fy: number, E: number, Lb: number, Cb = 1, Lm = Infinity, rFactor?: number): CfFlexure {
  if (rFactor) {
    const Se = effectiveSx(sec, Fy, E);
    return { Fe: Infinity, Fn: Fy, Se, Mn: rFactor * Se * Fy, mode: 'rfactor' };
  }
  const p = sectionProps(sec);
  let Fe = Infinity;
  if (Lb > 0) {
    if (sec.type === '2C') {
      Fe = ((Cb * Math.PI) / (Lb * sec.Sx)) * Math.sqrt(E * G * p.J * sec.Iy);
    } else {
      const sey = (Math.PI ** 2 * E) / (Lb / sec.ry) ** 2;
      const st = (G * p.J + (Math.PI ** 2 * E * p.Cw) / (Lb * Lb)) / (sec.A * p.ro * p.ro);
      Fe = ((Cb * p.ro * sec.A) / ((sec.type === 'Z' ? 2 : 1) * sec.Sx)) * Math.sqrt(sey * st);
    }
  }
  const Fn = Fe >= 2.78 * Fy ? Fy : Fe > 0.56 * Fy ? (10 / 9) * Fy * (1 - (10 * Fy) / (36 * Fe)) : Fe;
  const Se = effectiveSx(sec, Fn, E);
  let Mn = Se * Fn;
  let mode: CfFlexure['mode'] = Fn < Fy ? 'ltb' : 'yield';
  const My = sec.Sx * Fy;
  const r = Math.min(1e6, (sec.Sx * distortionalStress(sec, E, true, Lm)) / My);
  const Mnd = Math.sqrt(1 / r) <= 0.673 ? My : (1 - 0.22 * Math.sqrt(r)) * Math.sqrt(r) * My;
  if (Mnd < Mn) {
    Mn = Mnd;
    mode = 'distortional';
  }
  return { Fe, Fn, Se, Mn, mode };
}

/** Nominal shear strength of the web (S100 G2.1) */
export function cfShear(sec: SteelSection, Fy: number, E: number): { Vn: number; Aw: number } {
  const { t, h } = flats(sec);
  const Aw = (sec.type === '2C' ? 2 : 1) * h * t;
  const Vy = 0.6 * Aw * Fy;
  const Vcr = (Aw * Math.PI ** 2 * E * 5.34) / (12 * (1 - MU * MU) * (h / t) ** 2);
  const lam = Math.sqrt(Vy / Vcr);
  return { Vn: lam <= 0.815 ? Vy : lam <= 1.227 ? 0.815 * Math.sqrt(Vcr * Vy) : Vcr, Aw };
}

/** Nominal web crippling strength at an end bearing of length N (cm), flange fastened to the support (S100 G5) */
export function cfWebCrippling(sec: SteelSection, Fy: number, N: number): number {
  const { t, h } = flats(sec);
  const [C, Cr, Cn, Ch] = [4, 0.14, 0.35, 0.02];
  const n = sec.type === '2C' ? 2 : 1;
  return n * C * t * t * Fy * (1 - Cr) * (1 + Cn * Math.sqrt(N / t)) * (1 - Ch * Math.sqrt(h / t));
}

/** R for a simple-span C or Z purlin under uplift, S100 Table I6.2.1-1 (d up to 165 mm; deeper sections are not in the catalogue) */
export const upliftR = (sec: SteelSection): number | undefined =>
  sec.type !== 'C' && sec.type !== 'Z' ? undefined : sec.d <= 165 ? 0.7 : sec.d <= 216 ? 0.65 : sec.type === 'Z' ? 0.5 : 0.4;
