import type { AiscCheckResult, MemberForces, SteelSection } from '../types/steel';
import { aiscEffectiveArea, PURLIN_BEARING, slenderness } from './aisc360';
import {
  AISI_FACTORS, distortionalBuckling, effectiveBending, effectiveSy, flats, lippedFlange, upliftR,
} from './aisiS100';
import { sectionProps } from './sectionProps';

/**
 * Every line of the member calculation as a formula with its numbers put in.
 * The numbers are rounded before they are printed, and `calc(printed)` has to give the printed result again,
 * so an engineer who repeats the book by hand reaches the same strength. A test checks this for every line.
 */
export type StepGroup = 'local' | 'axial' | 'flex' | 'weak' | 'shear' | 'bearing' | 'inter';

export interface CalcStep {
  group: StepGroup;
  latex: string;
  ref?: string;
  /** Exact inputs, the same inputs as printed, and the function that joins them; absent for a plain statement */
  exact?: number[];
  printed?: number[];
  calc?: (...v: number[]) => number;
  result: number;
}

const G = 7.8e5;
const PI2 = Math.PI ** 2;

/** Number as the book prints it: at least four significant digits */
export function digits(v: number): string {
  const a = Math.abs(v);
  if (!Number.isFinite(v)) return '\\infty';
  if (a === 0) return '0';
  if (a >= 1e6 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    return `${(v / 10 ** e).toFixed(4)}\\times10^{${e}}`;
  }
  if (a >= 1) return v.toFixed(a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : 3);
  return v.toFixed(a >= 0.1 ? 4 : a >= 0.01 ? 5 : 6);
}

/** Value that a reader gets from the printed digits */
export function readDigits(s: string): number {
  if (s === '\\infty') return Infinity;
  const m = /^(-?[\d.]+)\\times10\^\{(-?\d+)\}$/.exec(s);
  return m ? Number(m[1]) * 10 ** Number(m[2]) : Number(s);
}


export function memberSteps(
  sec: SteelSection,
  chk: AiscCheckResult,
  forces: Pick<MemberForces, 'Pu' | 'Muy' | 'Vu'>
): CalcStep[] {
  const out: CalcStep[] = [];
  let at: StepGroup = 'local';
  const { Fy, E } = chk;
  const p = sectionProps(sec);
  const cold = chk.code === 'AISI';
  const root = Math.sqrt(E / Fy);
  const t = sec.t / 10;
  const [d, b] = [sec.d / 10, sec.b / 10];

  /** Adds `sym = formula = numbers = result`. In `sub`, #0, #1… are replaced by the printed inputs. */
  const step = (sym: string, formula: string, sub: string, exact: number[], calc: (...v: number[]) => number, unit = '', ref?: string): number => {
    const result = calc(...exact);
    const shown = exact.map(digits);
    const filled = sub.replace(/#(\d+)/g, (_, i: string) => {
      const s = shown[Number(i)];
      return s.startsWith('-') || s.includes('times') ? `(${s})` : s;
    });
    out.push({
      group: at, ref, exact, calc, result, printed: shown.map(readDigits),
      latex: `${sym} = ${formula ? `${formula} = ` : ''}${filled} = ${digits(result)}${unit ? `\\text{ ${unit}}` : ''}`,
    });
    return result;
  };
  const say = (latex: string, result = NaN, ref?: string) => out.push({ group: at, latex, ref, result });
  /** Smallest of several strengths already printed */
  const least = (sym: string, parts: Array<[string, number]>, unit: string, ref?: string): number =>
    step(sym, parts.length > 1 ? `\\min(${parts.map((x) => x[0]).join(',\\,')})` : parts[0][0],
      parts.length > 1 ? `\\min(${parts.map((_, i) => `#${i}`).join(',\\,')})` : '#0', parts.map((x) => x[1]), (...v) => Math.min(...v), unit, ref);

  // ── Local slenderness ─────────────────────────────────────────────────────────────────────────
  const s = slenderness(sec);
  if (cold) {
    const f = flats(sec);
    step('\\frac{w}{t}', '\\frac{b_f - 4t}{t}', '\\frac{#0 - 4(#1)}{#1}', [sec.type === '2C' ? sec.b / 2 : sec.b, sec.t], (x, y) => (x - 4 * y) / y);
    step('\\frac{h}{t}', '\\frac{d - 4t}{t}', '\\frac{#0 - 4(#1)}{#1}', [sec.d, sec.t], (x, y) => (x - 4 * y) / y);
    say(`\\tfrac{w}{t} ${f.w / f.t <= 60 ? '\\le' : '>'} 60,\\quad \\tfrac{h}{t} ${f.h / f.t <= 200 ? '\\le' : '>'} 200 \\quad\\Rightarrow\\quad \\text{effective width method}`, NaN, 'S100 Table B4.1-1');
  } else {
    const rad = (k: number, sym: string, ref: string) => step(sym, `${k}\\sqrt{E/F_y}`, `${k}\\sqrt{#0/#1}`, [E, Fy], (e, y) => k * Math.sqrt(e / y), '', ref);
    const ref = 'AISC Table B4.1b';
    if (sec.type === 'H') {
      step('\\frac{b_f}{2t_f}', '', '\\frac{#0}{2(#1)}', [sec.b, sec.tf ?? sec.t], (x, y) => x / (2 * y));
      step('\\frac{h}{t_w}', '\\frac{d-2t_f}{t_w}', '\\frac{#0-2(#1)}{#2}', [sec.d, sec.tf ?? sec.t, sec.tw ?? sec.t], (x, y, z) => (x - 2 * y) / z);
      rad(0.38, '\\lambda_p', ref);
      rad(1, '\\lambda_r', ref);
    } else if (sec.type === 'BOX') {
      step('\\frac{b}{t}', '\\frac{B-3t}{t}', '\\frac{#0-3(#1)}{#1}', [sec.b, sec.t], (x, y) => (x - 3 * y) / y);
      step('\\frac{h}{t}', '\\frac{H-3t}{t}', '\\frac{#0-3(#1)}{#1}', [sec.d, sec.t], (x, y) => (x - 3 * y) / y);
      rad(1.12, '\\lambda_p', ref);
      rad(1.4, '\\lambda_r', ref);
    } else if (sec.type === 'PIPE') {
      step('\\frac{D}{t}', '', '\\frac{#0}{#1}', [sec.d, sec.t], (x, y) => x / y);
      step('\\lambda_p', '0.07\\frac{E}{F_y}', '0.07\\frac{#0}{#1}', [E, Fy], (e, y) => (0.07 * e) / y, '', ref);
      step('\\lambda_r', '0.31\\frac{E}{F_y}', '0.31\\frac{#0}{#1}', [E, Fy], (e, y) => (0.31 * e) / y, '', ref);
    } else {
      step('\\frac{b}{t}', '', '\\frac{#0}{#1}', [sec.d, sec.t], (x, y) => x / y);
      rad(0.54, '\\lambda_p', ref);
      rad(0.91, '\\lambda_r', ref);
    }
    say(`\\Rightarrow\\ \\text{${chk.compact}}`);
  }

  // ── Axial strength ────────────────────────────────────────────────────────────────────────────
  at = 'axial';
  if (!chk.isComp) {
    step('P_n', 'F_y A_g', '#0 \\times #1', [Fy, sec.A], (x, y) => x * y, 'kgf', cold ? 'S100 Eq. D2-1' : 'AISC Eq. D2-1');
  } else {
    const KLx = chk.Kx * chk.Lbx;
    const euler = (KLr: number, sym: string, name = 'KL/r') =>
      step(sym, `\\frac{\\pi^2E}{(${name})^2}`, '\\frac{\\pi^2 \\times #0}{#1^2}', [E, KLr], (e, l) => (PI2 * e) / l ** 2, 'ksc');
    const Fe: Array<[string, number]> = [];
    if (chk.compMode === 'angle-e5') {
      const lr = step('\\frac{L}{r_x}', '', '\\frac{#0}{#1}', [KLx, sec.rx], (x, y) => x / y);
      const eff = lr <= 80
        ? step('\\left(\\frac{L_c}{r}\\right)', '72 + 0.75\\frac{L}{r_x}', '72 + 0.75(#0)', [lr], (x) => 72 + 0.75 * x, '', 'AISC Eq. E5-1')
        : step('\\left(\\frac{L_c}{r}\\right)', '32 + 1.25\\frac{L}{r_x}', '32 + 1.25(#0)', [lr], (x) => 32 + 1.25 * x, '', 'AISC Eq. E5-2');
      Fe.push(['F_e', euler(eff, 'F_e', 'L_c/r')]);
    } else if (sec.type === 'L') {
      const lr = step('\\frac{L_c}{r_z}', '', '\\frac{#0}{#1}', [Math.max(KLx, chk.Lby), sec.ry], (x, y) => x / y);
      Fe.push(['F_e', euler(lr, 'F_e', 'L_c/r_z')]);
    } else {
      const lx = step('\\frac{K_xL_x}{r_x}', '', '\\frac{#0 \\times #1}{#2}', [chk.Kx, chk.Lbx, sec.rx], (k, l, r) => (k * l) / r);
      const fx = euler(lx, 'F_{ex}', 'KL/r_x');
      Fe.push(['F_{ex}', fx]);
      let fy = 0;
      if (chk.Lby > 0) {
        const ly = step('\\frac{L_y}{r_y}', '', '\\frac{#0}{#1}', [chk.Lby, cold ? p.rMin : sec.ry], (l, r) => l / r);
        fy = euler(ly, 'F_{ey}', 'L_y/r_y');
        Fe.push(['F_{ey}', fy]);
      }
      if (chk.Lz > 0 && ((cold && sec.type !== '2C') || sec.type === 'H' || sec.type === '2L')) {
        if (sec.type === 'H') {
          Fe.push(['F_{ez}', step('F_{ez}', '\\left(\\frac{\\pi^2EC_w}{L_z^2} + GJ\\right)\\frac{1}{I_x+I_y}', '\\left(\\frac{\\pi^2 \\times #0 \\times #1}{#2^2} + 7.8\\times10^5 \\times #3\\right)\\frac{1}{#4+#5}',
            [E, p.Cw, chk.Lz, p.J, sec.Ix, sec.Iy], (e, cw, l, j, ix, iy) => ((PI2 * e * cw) / l ** 2 + G * j) / (ix + iy), 'ksc', 'AISC Eq. E4-2')]);
        } else {
          const fz = step('F_{ez}', '\\frac{GJ + \\pi^2EC_w/L_z^2}{A\\,\\bar r_o^2}', '\\frac{7.8\\times10^5 \\times #0 + \\pi^2 \\times #1 \\times #2/#3^2}{#4 \\times #5^2}',
            [p.J, E, p.Cw, chk.Lz, sec.A, p.ro], (j, e, cw, l, a, r) => (G * j + (PI2 * e * cw) / l ** 2) / (a * r * r), 'ksc', cold ? 'S100 Eq. E2.2-5' : 'AISC Eq. E4-7');
          const H = step(cold ? '\\beta' : 'H', '1 - \\left(\\frac{x_o}{\\bar r_o}\\right)^2', '1 - \\left(\\frac{#0}{#1}\\right)^2', [p.xo, p.ro], (x, r) => 1 - (x / r) ** 2);
          // Lip channels twist with bending about x, double angles with bending about y
          const f1 = cold ? fx : fy;
          if (f1 === 0) Fe.push(['F_{ez}', fz]);
          else {
            const sy = cold ? 'F_{ex}' : 'F_{ey}';
            const hs = cold ? '\\beta' : 'H';
            Fe.push(['F_{eft}', step('F_{eft}', `\\frac{${sy}+F_{ez}}{2${hs}}\\left[1-\\sqrt{1-\\frac{4${sy}F_{ez}${hs}}{(${sy}+F_{ez})^2}}\\right]`,
              '\\frac{#0+#1}{2(#2)}\\left[1-\\sqrt{1-\\frac{4(#0)(#1)(#2)}{(#0+#1)^2}}\\right]', [f1, fz, H],
              (x, z, h) => (h > 0.999 ? z : ((x + z) / (2 * h)) * (1 - Math.sqrt(1 - (4 * x * z * h) / (x + z) ** 2))), 'ksc', cold ? 'S100 Eq. E2.2-1' : 'AISC Eq. E4-3')]);
          }
        }
      }
    }
    const fe = Fe.length > 1 ? least('F_e', Fe, 'ksc') : Fe[0][1];
    const Fn = Fy / fe <= 2.25
      ? step('F_n', '0.658^{F_y/F_e}F_y', '0.658^{#0/#1}\\times #0', [Fy, fe], (y, e) => 0.658 ** (y / e) * y, 'ksc', cold ? 'S100 Eq. E2-2' : 'AISC Eq. E3-2')
      : step('F_n', '0.877F_e', '0.877 \\times #0', [fe], (e) => 0.877 * e, 'ksc', cold ? 'S100 Eq. E2-3' : 'AISC Eq. E3-3');
    let Ae: number;
    if (cold) {
      const f = flats(sec);
      const n = sec.type === '2C' ? 2 : 1;
      const fl = lippedFlange(sec, Fn, E);
      const width = (sym: string, k: number, w: number) => {
        const r = step(`\\lambda_{${sym}}`, '\\frac{1.052}{\\sqrt{k}}\\frac{w}{t}\\sqrt{\\frac{F_n}{E}}', '\\frac{1.052}{\\sqrt{#0}}\\times\\frac{#1}{#2}\\sqrt{\\frac{#3}{#4}}', [k, w, t, Fn, E],
          (kk, ww, tt, ff, e) => (1.052 / Math.sqrt(kk)) * (ww / tt) * Math.sqrt(ff / e), '', 'S100 App. 1.1');
        return r <= 0.673
          ? step(`b_{e,${sym}}`, 'w', '#0', [w], (x) => x, 'cm')
          : step(`b_{e,${sym}}`, '\\left(1-\\frac{0.22}{\\lambda}\\right)\\frac{w}{\\lambda}', '\\left(1-\\frac{0.22}{#0}\\right)\\frac{#1}{#0}', [r, w], (l, x) => ((1 - 0.22 / l) * x) / l, 'cm');
      };
      const h = width('web', 4, f.h);
      const w = width('flange', fl.k, f.w);
      let lip = width('lip', 0.43, f.lip);
      if (fl.RI < 1) lip = step('d_s', 'b_{e,lip}\\,R_I', '#0 \\times #1', [lip, fl.RI], (x, r) => x * r, 'cm', 'S100 App. 1.3');
      Ae = step('A_e', `A_g - ${n > 1 ? '2' : ''}t\\,[2(w-b_e)_{flange} + 2(w-b_e)_{lip} + (h-b_e)_{web}]`, `#0 - ${n}(#1)[2(#2-#3) + 2(#4-#5) + (#6-#7)]`,
        [sec.A, t, f.w, w, f.lip, lip, f.h, h], (a, tt, w0, w1, l0, l1, h0, h1) => Math.max(0.2 * a, a - n * tt * (2 * (w0 - w1) + 2 * (l0 - l1) + h0 - h1)), 'cm²');
    } else {
      Ae = aiscEffectiveArea(sec, Fy, E, Fn);
      if (Ae < sec.A * (1 - 1e-7)) Ae = slenderArea(sec, Fn);
      else say(`A_e = A_g = ${digits(sec.A)}\\text{ cm²}`, sec.A, 'AISC E7');
    }
    const Pn = step(cold ? 'P_{n\\ell}' : 'P_n', 'F_nA_e', '#0 \\times #1', [Fn, Ae], (x, y) => x * y, 'kgf', cold ? 'S100 Eq. E3.1-1' : 'AISC Eq. E3-1');
    const db = cold ? distortionalBuckling(sec, E, false, Math.max(KLx, chk.Lz) || Infinity) : undefined;
    if (db) {
      const Fcrd = distortional(db);
      const Py = step('P_y', 'A_gF_y', '#0 \\times #1', [sec.A, Fy], (x, y) => x * y, 'kgf');
      const Pcrd = step('P_{crd}', 'A_gF_{crd}', '#0 \\times #1', [sec.A, Fcrd], (x, y) => x * y, 'kgf');
      const Pnd = Math.sqrt(Py / Pcrd) <= 0.561
        ? step('P_{nd}', 'P_y', '#0', [Py], (x) => x, 'kgf', 'S100 Eq. E4.1-1')
        : step('P_{nd}', '\\left[1-0.25\\left(\\tfrac{P_{crd}}{P_y}\\right)^{0.6}\\right]\\left(\\tfrac{P_{crd}}{P_y}\\right)^{0.6}P_y', '\\left[1-0.25\\left(\\tfrac{#0}{#1}\\right)^{0.6}\\right]\\left(\\tfrac{#0}{#1}\\right)^{0.6}\\times #1',
          [Pcrd, Py], (c, y) => (1 - 0.25 * (c / y) ** 0.6) * (c / y) ** 0.6 * y, 'kgf', 'S100 Eq. E4.1-2');
      least('P_n', [['P_{n\\ell}', Pn], ['P_{nd}', Pnd]], 'kgf');
    }
  }
  capacity('P_c', 'P_n', chk.phiP, out[out.length - 1].result, 'kgf');
  step('\\frac{P_r}{P_c}', '', '\\frac{#0}{#1}', [Math.abs(forces.Pu), chk.Pc], (x, y) => x / y);

  // ── Strong-axis bending ───────────────────────────────────────────────────────────────────────
  at = 'flex';
  const Lb = chk.Lb;
  const Mu = chk.rMx * chk.Mcx;
  const Mnx = cold ? coldBending() : hotBending();
  capacity('M_{cx}', 'M_{nx}', chk.phiB, Mnx / 100, 'kg-m');
  step('\\frac{M_{rx}}{M_{cx}}', '', '\\frac{#0}{#1}', [Mu, chk.Mcx], (x, y) => x / y);

  // ── Weak-axis bending ─────────────────────────────────────────────────────────────────────────
  at = 'weak';
  const Mny = weakBending();
  capacity('M_{cy}', 'M_{ny}', chk.phiB, Mny / 100, 'kg-m');
  step('\\frac{M_{ry}}{M_{cy}}', '', '\\frac{#0}{#1}', [Math.abs(forces.Muy), chk.Mcy], (x, y) => x / y);

  // ── Shear ─────────────────────────────────────────────────────────────────────────────────────
  at = 'shear';
  capacity('V_c', 'V_n', chk.phiV, shear(), 'kgf');
  step('\\frac{V_r}{V_c}', '', '\\frac{#0}{#1}', [Math.abs(forces.Vu), chk.Vc], (x, y) => x / y);

  if (chk.rW > 0) {
    at = 'bearing';
    const f = flats(sec);
    const n = sec.type === '2C' ? 2 : 1;
    const Pn = step('P_n', `${n > 1 ? '2' : ''}Ct^2F_y\\left(1-C_R\\right)\\left(1+C_N\\sqrt{\\tfrac{N}{t}}\\right)\\left(1-C_h\\sqrt{\\tfrac{h}{t}}\\right)`,
      `${n > 1 ? '2(4)' : '4'}(#0)^2(#1)(1-0.14)\\left(1+0.35\\sqrt{\\tfrac{#2}{#0}}\\right)\\left(1-0.02\\sqrt{\\tfrac{#3}{#0}}\\right)`,
      [t, Fy, PURLIN_BEARING, f.h], (tt, y, N, h) => n * 4 * tt * tt * y * 0.86 * (1 + 0.35 * Math.sqrt(N / tt)) * (1 - 0.02 * Math.sqrt(h / tt)), 'kgf', 'S100 Eq. G5-1');
    const isLRFD = Math.abs(chk.phiV - AISI_FACTORS.V.phi) < 1e-9;
    const cap = capacity('P_c', 'P_n', isLRFD ? AISI_FACTORS.W.phi : 1 / AISI_FACTORS.W.omega, Pn, 'kgf');
    step('\\frac{V_r}{P_c}', '', '\\frac{#0}{#1}', [Math.abs(forces.Vu), cap], (x, y) => x / y);
  }

  // ── Combined forces ───────────────────────────────────────────────────────────────────────────
  at = 'inter';
  const { rP, rMx, rMy, rV } = chk;
  const [R, X, Y] = ['\\frac{P_r}{P_c}', '\\frac{M_{rx}}{M_{cx}}', '\\frac{M_{ry}}{M_{cy}}'];
  if (chk.inter === 'AISI H1') step('D/C', `${R}+${X}+${Y}`, '#0+#1+#2', [rP, rMx, rMy], (x, y, z) => x + y + z, '', 'S100 Eq. H1.2-1');
  else if (chk.inter === 'H1-1a') step('D/C', `${R}+\\frac{8}{9}\\left(${X}+${Y}\\right)`, '#0+\\frac{8}{9}(#1+#2)', [rP, rMx, rMy], (x, y, z) => x + (8 / 9) * (y + z), '', 'AISC Eq. H1-1a');
  else step('D/C', `\\frac{P_r}{2P_c}+\\left(${X}+${Y}\\right)`, '\\frac{#0}{2}+(#1+#2)', [rP, rMx, rMy], (x, y, z) => x / 2 + y + z, '', 'AISC Eq. H1-1b');
  if (chk.rMV > 0) step('\\sqrt{\\left(\\tfrac{M_{rx}}{M_{cx}}\\right)^2+\\left(\\tfrac{V_r}{V_c}\\right)^2}', '', '\\sqrt{#0^2+#1^2}', [rMx, rV], (x, y) => Math.hypot(x, y), '', 'S100 Eq. H2-1');
  return out;

  function capacity(sym: string, n: string, fac: number, Rn: number, unit: string): number {
    const lrfd = fac === 0.9 || fac === 0.85 || fac === 0.95 || fac === 1;
    return lrfd
      ? step(sym, `\\phi ${n}`, `${fac} \\times #0`, [Rn], (x) => fac * x, unit)
      : step(sym, `${n}/\\Omega`, `\\frac{#0}{${Number((1 / fac).toFixed(2))}}`, [Rn], (x) => fac * x, unit);
  }

  function distortional(db: NonNullable<ReturnType<typeof distortionalBuckling>>): number {
    return step('F_{crd}', '\\frac{k_{\\phi fe}+k_{\\phi we}}{\\tilde k_{\\phi fg}+\\tilde k_{\\phi wg}}', '\\frac{#0+#1}{#2+#3}', [db.kfe, db.kwe, db.kfg, db.kwg],
      (x, y, z, w) => (x + y) / (z + w), 'ksc', `S100 App. 2.3, L = ${db.L.toFixed(1)} cm`);
  }

  /** Effective area of slender elements, AISC E7 */
  function slenderArea(sc: SteelSection, Fn: number): number {
    if (sc.type === 'PIPE') {
      return step('A_e', '\\left[\\frac{0.038E}{F_y(D/t)}+\\frac23\\right]A_g', '\\left[\\frac{0.038 \\times #0}{#1 \\times #2}+\\frac23\\right]\\times #3', [E, Fy, s.b, sc.A],
        (e, y, dt, a) => ((0.038 * e) / (y * dt) + 2 / 3) * a, 'cm²', 'AISC Eq. E7-7');
    }
    const lostArea = (name: string, count: number, lam: number, k: number, c1: number, c2: number, tt: number): number => {
      const lamR = k * root;
      if (lam <= lamR * Math.sqrt(Fy / Fn)) return 0;
      const lr = step(`\\lambda_{r,${name}}`, `${k}\\sqrt{E/F_y}`, `${k}\\sqrt{#0/#1}`, [E, Fy], (e, y) => k * Math.sqrt(e / y), '', 'AISC Table B4.1a');
      const Fel = step(`F_{el,${name}}`, `\\left(${c2}\\frac{\\lambda_r}{\\lambda}\\right)^2F_y`, `\\left(${c2}\\frac{#0}{#1}\\right)^2\\times #2`, [lr, lam, Fy], (r, l, y) => ((c2 * r) / l) ** 2 * y, 'ksc', 'AISC Eq. E7-5');
      const be = step(`b_{e,${name}}`, `b\\left(1-${c1}\\sqrt{\\tfrac{F_{el}}{F_n}}\\right)\\sqrt{\\tfrac{F_{el}}{F_n}}`, `#0\\left(1-${c1}\\sqrt{\\tfrac{#1}{#2}}\\right)\\sqrt{\\tfrac{#1}{#2}}`,
        [lam * tt, Fel, Fn], (w, f, n) => w * Math.min(1, (1 - c1 * Math.sqrt(f / n)) * Math.sqrt(f / n)), 'cm', 'AISC Eq. E7-3');
      return step(`\\Delta A_{${name}}`, `${count}(b-b_e)t`, `${count}(#0-#1)(#2)`, [lam * tt, be, tt], (w, e, x) => count * (w - e) * x, 'cm²');
    };
    let gone: number[];
    if (sc.type === 'BOX') gone = [lostArea('flange', 2, s.b, 1.4, 0.2, 1.38, t), lostArea('web', 2, s.h, 1.4, 0.2, 1.38, t)];
    else if (sc.type === 'H') gone = [lostArea('flange', 4, s.b, 0.56, 0.22, 1.49, (sc.tf ?? sc.t) / 10), lostArea('web', 1, s.h, 1.49, 0.18, 1.31, (sc.tw ?? sc.t) / 10)];
    else gone = [lostArea('leg', sc.type === '2L' ? 4 : 2, s.b, 0.45, 0.22, 1.49, t)];
    return step('A_e', 'A_g - \\Sigma\\Delta A', `#0 - ${gone.map((_, i) => `#${i + 1}`).join(' - ')}`, [sc.A, ...gone], (a, ...g) => a - g.reduce((x, y) => x + y, 0), 'cm²');
  }

  function coldBending(): number {
    if (chk.flexLimit === 'rfactor') {
      const eb = effectiveBending(sec, Fy, E);
      const Se = effSx(eb, Fy);
      return step('M_{nx}', 'R\\,S_eF_y', '#0 \\times #1 \\times #2', [upliftR(sec) ?? 1, Se, Fy], (r, x, y) => r * x * y, 'kg-cm', 'S100 Eq. I6.2.1-1');
    }
    let Fn = Fy;
    if (Lb > 0) {
      let Fe: number;
      if (sec.type === '2C') {
        Fe = step('F_{cre}', '\\frac{C_b\\pi}{L_bS_x}\\sqrt{EGJI_y}', '\\frac{#0\\pi}{#1 \\times #2}\\sqrt{#3 \\times 7.8\\times10^5 \\times #4 \\times #5}', [chk.Cb, Lb, sec.Sx, E, p.J, sec.Iy],
          (c, l, x, e, j, i) => ((c * Math.PI) / (l * x)) * Math.sqrt(e * G * j * i), 'ksc', 'S100 Eq. F2.1.4-1');
      } else {
        const sy = step('\\sigma_{ey}', '\\frac{\\pi^2E}{(L_b/r_y)^2}', '\\frac{\\pi^2 \\times #0}{(#1/#2)^2}', [E, Lb, sec.ry], (e, l, r) => (PI2 * e) / (l / r) ** 2, 'ksc');
        const st = step('\\sigma_t', '\\frac{GJ+\\pi^2EC_w/L_b^2}{A\\,r_o^2}', '\\frac{7.8\\times10^5 \\times #0+\\pi^2 \\times #1 \\times #2/#3^2}{#4 \\times #5^2}', [p.J, E, p.Cw, Lb, sec.A, p.ro],
          (j, e, cw, l, a, r) => (G * j + (PI2 * e * cw) / l ** 2) / (a * r * r), 'ksc');
        const z = sec.type === 'Z' ? 2 : 1;
        Fe = step('F_{cre}', `\\frac{C_br_oA}{${z > 1 ? '2' : ''}S_x}\\sqrt{\\sigma_{ey}\\sigma_t}`, `\\frac{#0 \\times #1 \\times #2}{${z > 1 ? '2 \\times ' : ''}#3}\\sqrt{#4 \\times #5}`, [chk.Cb, p.ro, sec.A, sec.Sx, sy, st],
          (c, r, a, x, y, q) => ((c * r * a) / (z * x)) * Math.sqrt(y * q), 'ksc', z > 1 ? 'S100 Eq. F2.1.3-1' : 'S100 Eq. F2.1.1-1');
      }
      Fn = Fe >= 2.78 * Fy
        ? step('F_n', 'F_y\\;(F_{cre}\\ge2.78F_y)', '#0', [Fy], (y) => y, 'ksc', 'S100 Eq. F2.1-3')
        : Fe > 0.56 * Fy
          ? step('F_n', '\\frac{10}{9}F_y\\left(1-\\frac{10F_y}{36F_{cre}}\\right)', '\\frac{10}{9}(#0)\\left(1-\\frac{10 \\times #0}{36 \\times #1}\\right)', [Fy, Fe], (y, e) => (10 / 9) * y * (1 - (10 * y) / (36 * e)), 'ksc', 'S100 Eq. F2.1-4')
          : step('F_n', 'F_{cre}', '#0', [Fe], (e) => e, 'ksc', 'S100 Eq. F2.1-5');
    } else say(`L_b = 0 \\Rightarrow F_n = F_y = ${digits(Fy)}\\text{ ksc}`, Fy, 'S100 F2.1');
    const Se = effSx(effectiveBending(sec, Fn, E), Fn);
    const Mnl = step('M_{n\\ell}', 'S_eF_n', '#0 \\times #1', [Se, Fn], (x, y) => x * y, 'kg-cm', 'S100 Eq. F3.1-1');
    const db = distortionalBuckling(sec, E, true, chk.Lbx || Infinity);
    if (!db) return Mnl;
    const Fcrd = distortional(db);
    const My = step('M_y', 'S_xF_y', '#0 \\times #1', [sec.Sx, Fy], (x, y) => x * y, 'kg-cm');
    const Mcrd = step('M_{crd}', 'S_xF_{crd}', '#0 \\times #1', [sec.Sx, Fcrd], (x, y) => x * y, 'kg-cm');
    const Mnd = Math.sqrt(My / Mcrd) <= 0.673
      ? step('M_{nd}', 'M_y', '#0', [My], (x) => x, 'kg-cm', 'S100 Eq. F4.1-1')
      : step('M_{nd}', '\\left[1-0.22\\sqrt{\\tfrac{M_{crd}}{M_y}}\\right]\\sqrt{\\tfrac{M_{crd}}{M_y}}\\,M_y', '\\left[1-0.22\\sqrt{\\tfrac{#0}{#1}}\\right]\\sqrt{\\tfrac{#0}{#1}}\\times #1', [Mcrd, My],
        (c, y) => (1 - 0.22 * Math.sqrt(c / y)) * Math.sqrt(c / y) * y, 'kg-cm', 'S100 Eq. F4.1-2');
    return least('M_{nx}', [['M_{n\\ell}', Mnl], ['M_{nd}', Mnd]], 'kg-cm');
  }

  /** Effective section modulus: what is left of Ix after the parts that buckle are taken out */
  function effSx(eb: ReturnType<typeof effectiveBending>, f: number): number {
    if (eb.goneA < 1e-9) {
      say(`\\text{fully effective at } ${digits(f)}\\text{ ksc} \\Rightarrow S_e = S_x = ${digits(sec.Sx)}\\text{ cm³}`, sec.Sx, 'S100 App. 1');
      return sec.Sx;
    }
    const fl = flats(sec);
    say(`f = ${digits(f)}\\text{ ksc}:\\; b_e = ${digits(eb.b)}\\,(w = ${digits(fl.w)}),\\; d_s = ${digits(eb.ds)}\\,(d = ${digits(fl.lip)}),\\; b_1+b_2 = ${digits(eb.b1)}+${digits(eb.b2)}\\text{ cm},\\; \\bar y = ${digits(eb.yBar)}\\text{ cm}`, NaN, 'S100 App. 1');
    const Ie = step('I_e', 'I_x-\\Sigma(I_i+A_iy_i^2)-(A-\\Sigma A_i)\\bar y^2', '#0-#1-(#2-#3)(#4)^2', [sec.Ix, eb.goneI, sec.A, eb.goneA, eb.yBar], (i, gi, a, ga, y) => i - gi - (a - ga) * y * y, 'cm⁴');
    return step('S_e', '\\min\\left(\\frac{I_e}{d/2+\\bar y},\\,S_x\\right)', '\\min\\left(\\frac{#0}{#1/2+#2},\\,#3\\right)', [Ie, d, eb.yBar, sec.Sx], (i, dd, y, x) => Math.min(x, i / (dd / 2 + y)), 'cm³');
  }

  function hotBending(): number {
    const Mp = step('M_p', 'F_yZ_x', '#0 \\times #1', [Fy, sec.Zx], (y, z) => y * z, 'kg-cm', 'AISC Eq. F2-1');
    const My = step('M_y', 'F_yS_x', '#0 \\times #1', [Fy, sec.Sx], (y, x) => y * x, 'kg-cm');
    const parts: Array<[string, number]> = [['M_p', Mp]];
    /** Lateral-torsional buckling between Lp and Lr, or beyond Lr */
    const ltb = (Lp: number, Lr: number, low: number, lowSym: string, elastic: () => number, ref: string) => {
      if (Lb <= Lp) return say(`L_b = ${digits(Lb)} \\le L_p \\Rightarrow \\text{no LTB}`, NaN, ref);
      if (Lb <= Lr) {
        parts.push(['M_{LTB}', step('M_{LTB}', `C_b\\left[M_p-(M_p-${lowSym})\\frac{L_b-L_p}{L_r-L_p}\\right]`, '#0\\left[#1-(#1-#2)\\frac{#3-#4}{#5-#4}\\right]', [chk.Cb, Mp, low, Lb, Lp, Lr],
          (c, mp, lo, l, lp, lr) => c * (mp - (mp - lo) * ((l - lp) / (lr - lp))), 'kg-cm', ref)]);
      } else parts.push(['M_{LTB}', elastic()]);
    };
    if (sec.type === 'H') {
      if (s.b > 0.38 * root) {
        if (s.b <= root) parts.push(['M_{FLB}', step('M_{FLB}', 'M_p-(M_p-0.7M_y)\\frac{\\lambda-\\lambda_p}{\\lambda_r-\\lambda_p}', '#0-(#0-0.7 \\times #1)\\frac{#2-#3}{#4-#3}', [Mp, My, s.b, 0.38 * root, root], (mp, my, l, lp, lr) => mp - (mp - 0.7 * my) * ((l - lp) / (lr - lp)), 'kg-cm', 'AISC Eq. F3-1')]);
        else parts.push(['M_{FLB}', step('M_{FLB}', '\\frac{0.9Ek_cS_x}{\\lambda^2}', '\\frac{0.9 \\times #0 \\times #1 \\times #2}{#3^2}', [E, Math.min(0.76, Math.max(0.35, 4 / Math.sqrt(s.h))), sec.Sx, s.b], (e, k, x, l) => (0.9 * e * k * x) / l ** 2, 'kg-cm', 'AISC Eq. F3-2')]);
      }
      const Lp = step('L_p', '1.76r_y\\sqrt{E/F_y}', '1.76 \\times #0\\sqrt{#1/#2}', [sec.ry, E, Fy], (r, e, y) => 1.76 * r * Math.sqrt(e / y), 'cm', 'AISC Eq. F2-5');
      const jc = step('\\frac{J}{S_xh_o}', '', '\\frac{#0}{#1 \\times #2}', [p.J, sec.Sx, p.ho], (j, x, h) => j / (x * h));
      const Lr = step('L_r', '1.95r_{ts}\\frac{E}{0.7F_y}\\sqrt{\\tfrac{J}{S_xh_o}+\\sqrt{\\left(\\tfrac{J}{S_xh_o}\\right)^2+6.76\\left(\\tfrac{0.7F_y}{E}\\right)^2}}', '1.95 \\times #0 \\times \\frac{#1}{0.7 \\times #2}\\sqrt{#3+\\sqrt{#3^2+6.76\\left(\\tfrac{0.7 \\times #2}{#1}\\right)^2}}',
        [p.rts, E, Fy, jc], (r, e, y, c) => 1.95 * r * (e / (0.7 * y)) * Math.sqrt(c + Math.sqrt(c * c + 6.76 * ((0.7 * y) / e) ** 2)), 'cm', 'AISC Eq. F2-6');
      ltb(Lp, Lr, 0.7 * My, '0.7M_y', () => {
        const Fcr = step('F_{cr}', '\\frac{C_b\\pi^2E}{(L_b/r_{ts})^2}\\sqrt{1+0.078\\tfrac{J}{S_xh_o}\\left(\\tfrac{L_b}{r_{ts}}\\right)^2}', '\\frac{#0\\pi^2 \\times #1}{(#2/#3)^2}\\sqrt{1+0.078 \\times #4\\left(\\tfrac{#2}{#3}\\right)^2}',
          [chk.Cb, E, Lb, p.rts, jc], (c, e, l, r, j) => ((c * PI2 * e) / (l / r) ** 2) * Math.sqrt(1 + 0.078 * j * (l / r) ** 2), 'ksc', 'AISC Eq. F2-4');
        return step('M_{LTB}', 'F_{cr}S_x', '#0 \\times #1', [Fcr, sec.Sx], (f, x) => f * x, 'kg-cm', 'AISC Eq. F2-3');
      }, 'AISC F2.2');
    } else if (sec.type === 'BOX') {
      boxParts(parts, s.b, s.h, sec.Ix, Mp, My, d);
      if (sec.d > sec.b) {
        const sj = step('\\sqrt{JA}', '', '\\sqrt{#0 \\times #1}', [p.J, sec.A], (j, a) => Math.sqrt(j * a), 'cm³');
        const Lp = step('L_p', '\\frac{0.13Er_y\\sqrt{JA}}{M_p}', '\\frac{0.13 \\times #0 \\times #1 \\times #2}{#3}', [E, sec.ry, sj, Mp], (e, r, j, m) => (0.13 * e * r * j) / m, 'cm', 'AISC Eq. F7-12');
        const Lr = step('L_r', '\\frac{2Er_y\\sqrt{JA}}{0.7M_y}', '\\frac{2 \\times #0 \\times #1 \\times #2}{0.7 \\times #3}', [E, sec.ry, sj, My], (e, r, j, m) => (2 * e * r * j) / (0.7 * m), 'cm', 'AISC Eq. F7-13');
        ltb(Lp, Lr, 0.7 * My, '0.7M_y', () => step('M_{LTB}', '\\frac{2EC_b\\sqrt{JA}}{L_b/r_y}', '\\frac{2 \\times #0 \\times #1 \\times #2}{#3/#4}', [E, chk.Cb, sj, Lb, sec.ry], (e, c, j, l, r) => (2 * e * c * j) / (l / r), 'kg-cm', 'AISC Eq. F7-11'), 'AISC F7.4');
      }
    } else if (sec.type === 'PIPE') {
      if (s.b > (0.07 * E) / Fy) {
        parts.push(['M_{LB}', s.b <= (0.31 * E) / Fy
          ? step('M_{LB}', '\\left(\\frac{0.021E}{D/t}+F_y\\right)S_x', '\\left(\\frac{0.021 \\times #0}{#1}+#2\\right)\\times #3', [E, s.b, Fy, sec.Sx], (e, l, y, x) => ((0.021 * e) / l + y) * x, 'kg-cm', 'AISC Eq. F8-2')
          : step('M_{LB}', '\\frac{0.33E}{D/t}S_x', '\\frac{0.33 \\times #0}{#1}\\times #2', [E, s.b, sec.Sx], (e, l, x) => ((0.33 * e) / l) * x, 'kg-cm', 'AISC Eq. F8-3')]);
      }
    } else angleParts(parts, Mp, My);
    return least('M_{nx}', parts, 'kg-cm');
  }

  /** Flange and web local buckling of a rectangular hollow section */
  function boxParts(parts: Array<[string, number]>, fb: number, web: number, I: number, Mp: number, My: number, depth: number) {
    if (fb > 1.4 * root) {
      const be = step('b_e', '1.92t\\sqrt{\\tfrac{E}{F_y}}\\left(1-\\frac{0.38}{b/t}\\sqrt{\\tfrac{E}{F_y}}\\right)\\le b', '\\min\\left[1.92 \\times #0 \\times #1\\left(1-\\frac{0.38}{#2}\\times #1\\right),\\,#3\\right]', [t, root, fb, fb * t],
        (tt, r, l, w) => Math.min(w, 1.92 * tt * r * (1 - (0.38 / l) * r)), 'cm', 'AISC Eq. F7-4');
      parts.push(['M_{FLB}', step('M_{FLB}', 'F_y\\frac{I-2(b-b_e)t(H/2-t/2)^2}{H/2}', '#0 \\times \\frac{#1-2(#2-#3)(#4)(#5/2-#4/2)^2}{#5/2}', [Fy, I, fb * t, be, t, depth],
        (y, i, w, e, tt, h) => (y * (i - 2 * (w - e) * tt * (h / 2 - tt / 2) ** 2)) / (h / 2), 'kg-cm', 'AISC Eq. F7-3')]);
    } else if (fb > 1.12 * root) {
      parts.push(['M_{FLB}', step('M_{FLB}', 'M_p-(M_p-M_y)\\frac{\\lambda-\\lambda_p}{\\lambda_r-\\lambda_p}', '#0-(#0-#1)\\frac{#2-#3}{#4-#3}', [Mp, My, fb, 1.12 * root, 1.4 * root], (mp, my, l, lp, lr) => mp - (mp - my) * ((l - lp) / (lr - lp)), 'kg-cm', 'AISC Eq. F7-2')]);
    }
    if (web > 2.42 * root) {
      parts.push(['M_{WLB}', step('M_{WLB}', 'M_p-(M_p-M_y)\\frac{\\lambda-\\lambda_p}{\\lambda_r-\\lambda_p}\\le M_y', '\\min\\left[#0-(#0-#1)\\frac{#2-#3}{#4-#3},\\,#1\\right]', [Mp, My, web, 2.42 * root, 5.7 * root], (mp, my, l, lp, lr) => Math.min(my, mp - (mp - my) * ((l - lp) / (lr - lp))), 'kg-cm', 'AISC Eq. F7-6')]);
    }
  }

  function angleParts(parts: Array<[string, number]>, Mp: number, My: number) {
    parts.length = 0;
    const leg = (S: number, sym: string) => {
      if (s.b <= 0.54 * root) return;
      parts.push(['M_{LLB}', s.b <= 0.91 * root
        ? step('M_{LLB}', `F_y${sym}\\left(2.43-1.72\\tfrac{b}{t}\\sqrt{\\tfrac{F_y}{E}}\\right)`, '#0 \\times #1\\left(2.43-1.72 \\times #2\\sqrt{\\tfrac{#0}{#3}}\\right)', [Fy, S, s.b, E], (y, x, l, e) => y * x * (2.43 - 1.72 * l * Math.sqrt(y / e)), 'kg-cm', 'AISC Eq. F10-6')
        : step('M_{LLB}', `\\frac{0.71E}{(b/t)^2}${sym}`, '\\frac{0.71 \\times #0}{#1^2}\\times #2', [E, s.b, S], (e, l, x) => ((0.71 * e) / l ** 2) * x, 'kg-cm', 'AISC Eq. F10-7')]);
    };
    const angleLtb = (my: number, sym: string, Mcr: number) => parts.push(['M_{LTB}', my <= Mcr
      ? step('M_{LTB}', `\\left(1.92-1.17\\sqrt{\\tfrac{${sym}}{M_{cr}}}\\right)${sym}\\le1.5${sym}`, '\\min\\left(1.92-1.17\\sqrt{\\tfrac{#0}{#1}},\\,1.5\\right)\\times #0', [my, Mcr], (m, c) => Math.min(1.5, 1.92 - 1.17 * Math.sqrt(m / c)) * m, 'kg-cm', 'AISC Eq. F10-2')
      : step('M_{LTB}', `\\left(0.92-\\frac{0.17M_{cr}}{${sym}}\\right)M_{cr}`, '\\left(0.92-\\frac{0.17 \\times #1}{#0}\\right)\\times #1', [my, Mcr], (m, c) => (0.92 - (0.17 * c) / m) * c, 'kg-cm', 'AISC Eq. F10-3')]);
    if (sec.type === 'L') {
      if (Lb <= 0) {
        parts.push(['1.5M_y', step('1.5M_y', '', '1.5 \\times #0', [My], (m) => 1.5 * m, 'kg-cm', 'AISC Eq. F10-1')]);
        leg(sec.Sx, 'S_x');
        return;
      }
      const Mcr = step('M_{cr}', '\\frac{0.58Eb^4tC_b}{L_b^2}\\left[\\sqrt{1+0.88\\left(\\tfrac{L_bt}{b^2}\\right)^2}-1\\right]', '\\frac{0.58 \\times #0 \\times #1^4 \\times #2 \\times #3}{#4^2}\\left[\\sqrt{1+0.88\\left(\\tfrac{#4 \\times #2}{#1^2}\\right)^2}-1\\right]',
        [E, b, t, Math.min(1.5, chk.Cb), Lb], (e, w, tt, c, l) => ((0.58 * e * w ** 4 * tt * c) / l ** 2) * (Math.sqrt(1 + 0.88 * ((l * tt) / w ** 2) ** 2) - 1), 'kg-cm', 'AISC Eq. F10-5a');
      angleLtb(step('0.8M_y', '', '0.8 \\times #0', [My], (m) => 0.8 * m, 'kg-cm'), '0.8M_y', Mcr);
      leg(0.8 * sec.Sx, '(0.8S_x)');
      return;
    }
    const mcr = (stem: boolean) => {
      const B = step('B', `${stem ? '-' : ''}2.3\\frac{d}{L_b}\\sqrt{\\frac{I_y}{J}}`, `${stem ? '-' : ''}2.3 \\times \\frac{#0}{#1}\\sqrt{\\frac{#2}{#3}}`, [d, Lb, sec.Iy, p.J], (dd, l, i, j) => (stem ? -2.3 : 2.3) * (dd / l) * Math.sqrt(i / j), '', stem ? 'AISC Eq. F9-12' : 'AISC Eq. F9-11');
      return step('M_{cr}', '\\frac{1.95E}{L_b}\\sqrt{I_yJ}\\left(B+\\sqrt{1+B^2}\\right)', '\\frac{1.95 \\times #0}{#1}\\sqrt{#2 \\times #3}\\left(#4+\\sqrt{1+#4^2}\\right)', [E, Lb, sec.Iy, p.J, B],
        (e, l, i, j, x) => ((1.95 * e) / l) * Math.sqrt(i * j) * (x + Math.sqrt(1 + x * x)), 'kg-cm', 'AISC Eq. F9-10');
    };
    if (chk.stemComp) {
      parts.push(['M_{yield}', step('M_{yield}', '\\min(M_p,\\,1.5M_y)', '\\min(#0,\\,1.5 \\times #1)', [Mp, My], (x, y) => Math.min(x, 1.5 * y), 'kg-cm', 'AISC Eq. F9-3')]);
      leg(sec.Sx, 'S_x');
      if (Lb > 0) angleLtb(My, 'M_y', mcr(true));
      return;
    }
    const cap = step('M_{yield}', '\\min(M_p,\\,1.6M_y)', '\\min(#0,\\,1.6 \\times #1)', [Mp, My], (x, y) => Math.min(x, 1.6 * y), 'kg-cm', 'AISC Eq. F9-2');
    parts.push(['M_{yield}', cap]);
    leg(sec.Ix / Math.max(0.1, d - sec.Ix / sec.Sx), 'S_{xc}');
    const Lp = step('L_p', '1.76r_y\\sqrt{E/F_y}', '1.76 \\times #0\\sqrt{#1/#2}', [sec.ry, E, Fy], (r, e, y) => 1.76 * r * Math.sqrt(e / y), 'cm', 'AISC Eq. F9-8');
    if (Lb <= Lp) return;
    const Lr = step('L_r', '1.95\\frac{E}{F_y}\\frac{\\sqrt{I_yJ}}{S_x}\\sqrt{2.36\\tfrac{F_y}{E}\\tfrac{dS_x}{J}+1}', '1.95\\times\\frac{#0}{#1}\\times\\frac{\\sqrt{#2 \\times #3}}{#4}\\sqrt{2.36\\tfrac{#1}{#0}\\tfrac{#5 \\times #4}{#3}+1}', [E, Fy, sec.Iy, p.J, sec.Sx, d],
      (e, y, i, j, x, dd) => ((1.95 * e) / y) * (Math.sqrt(i * j) / x) * Math.sqrt((2.36 * (y / e) * dd * x) / j + 1), 'cm', 'AISC Eq. F9-9');
    parts.push(['M_{LTB}', Lb <= Lr
      ? step('M_{LTB}', 'M_{yield}-(M_{yield}-M_y)\\frac{L_b-L_p}{L_r-L_p}', '#0-(#0-#1)\\frac{#2-#3}{#4-#3}', [cap, My, Lb, Lp, Lr], (c, m, l, lp, lr) => c - (c - m) * ((l - lp) / (lr - lp)), 'kg-cm', 'AISC Eq. F9-6')
      : mcr(false)]);
  }

  function weakBending(): number {
    if (cold) {
      const Sey = effectiveSy(sec, Fy, E);
      if (Sey < sec.Sy * 0.9999) say(`S_{ye} = ${digits(Sey)}\\text{ cm³ } (S_y = ${digits(sec.Sy)}\\text{, effective widths at } F_y)`, Sey, 'S100 App. 1');
      return step('M_{ny}', Sey < sec.Sy * 0.9999 ? 'F_yS_{ye}' : 'F_yS_y', '#0 \\times #1', [Fy, Sey], (y, x) => y * x, 'kg-cm', 'S100 Eq. F3.1-1');
    }
    if (sec.type === 'PIPE' || sec.type === 'L') return step('M_{ny}', 'M_{nx}', '#0', [Mnx], (x) => x, 'kg-cm');
    const My = Fy * sec.Sy;
    if (sec.type === 'H') {
      const Mp = step('M_{py}', '\\min(F_yZ_y,\\,1.6F_yS_y)', '\\min(#0 \\times #1,\\,1.6 \\times #0 \\times #2)', [Fy, sec.Zy, sec.Sy], (y, z, x) => Math.min(y * z, 1.6 * y * x), 'kg-cm', 'AISC Eq. F6-1');
      if (s.b <= 0.38 * root) return Mp;
      return s.b <= root
        ? step('M_{ny}', 'M_{py}-(M_{py}-0.7F_yS_y)\\frac{\\lambda-\\lambda_p}{\\lambda_r-\\lambda_p}', '#0-(#0-0.7 \\times #1)\\frac{#2-#3}{#4-#3}', [Mp, My, s.b, 0.38 * root, root], (mp, my, l, lp, lr) => mp - (mp - 0.7 * my) * ((l - lp) / (lr - lp)), 'kg-cm', 'AISC Eq. F6-2')
        : step('M_{ny}', '\\frac{0.69E}{\\lambda^2}S_y', '\\frac{0.69 \\times #0}{#1^2}\\times #2', [E, s.b, sec.Sy], (e, l, x) => ((0.69 * e) / l ** 2) * x, 'kg-cm', 'AISC Eq. F6-3');
    }
    if (sec.type === 'BOX') {
      const Mp = step('M_{py}', 'F_yZ_y', '#0 \\times #1', [Fy, sec.Zy], (y, z) => y * z, 'kg-cm', 'AISC Eq. F7-1');
      const parts: Array<[string, number]> = [['M_{py}', Mp]];
      boxParts(parts, s.h, s.b, sec.Iy, Mp, My, b);
      return parts.length > 1 ? least('M_{ny}', parts, 'kg-cm') : Mp;
    }
    return step('M_{ny}', 'F_yS_y', '#0 \\times #1', [Fy, sec.Sy], (y, x) => y * x, 'kg-cm');
  }

  function shear(): number {
    if (cold) {
      const { h } = flats(sec);
      const n = sec.type === '2C' ? 2 : 1;
      const Aw = step('A_w', `${n > 1 ? '2' : ''}ht`, `${n > 1 ? '2 \\times ' : ''}#0 \\times #1`, [h, t], (x, y) => n * x * y, 'cm²');
      const Vy = step('V_y', '0.6A_wF_y', '0.6 \\times #0 \\times #1', [Aw, Fy], (a, y) => 0.6 * a * y, 'kgf', 'S100 Eq. G2.1-5');
      const Vcr = step('V_{cr}', '\\frac{\\pi^2E(5.34)}{12(1-\\mu^2)(h/t)^2}A_w', '\\frac{\\pi^2 \\times #0 \\times 5.34}{12(1-0.3^2)(#1/#2)^2}\\times #3', [E, h, t, Aw], (e, x, y, a) => (PI2 * e * 5.34 * a) / (12 * (1 - 0.09) * (x / y) ** 2), 'kgf', 'S100 Eq. G2.3-1');
      const lam = step('\\lambda_v', '\\sqrt{V_y/V_{cr}}', '\\sqrt{#0/#1}', [Vy, Vcr], (x, y) => Math.sqrt(x / y));
      return lam <= 0.815 ? step('V_n', 'V_y', '#0', [Vy], (x) => x, 'kgf', 'S100 Eq. G2.1-1')
        : lam <= 1.227 ? step('V_n', '0.815\\sqrt{V_{cr}V_y}', '0.815\\sqrt{#0 \\times #1}', [Vcr, Vy], (x, y) => 0.815 * Math.sqrt(x * y), 'kgf', 'S100 Eq. G2.1-2')
          : step('V_n', 'V_{cr}', '#0', [Vcr], (x) => x, 'kgf', 'S100 Eq. G2.1-3');
    }
    let Aw: number;
    let cv = 1;
    const cv2 = (lam: number, kv: number, lamSym: string) => {
      const r = Math.sqrt((kv * E) / Fy);
      if (lam <= 1.1 * r) return void say(`${lamSym} = ${digits(lam)} \\le 1.10\\sqrt{k_vE/F_y} = ${digits(1.1 * r)} \\Rightarrow C_{v2} = 1.0`, 1, 'AISC Eq. G2-9');
      cv = lam <= 1.37 * r
        ? step('C_{v2}', `\\frac{1.10\\sqrt{k_vE/F_y}}{${lamSym}}`, '\\frac{1.10\\sqrt{#0 \\times #1/#2}}{#3}', [kv, E, Fy, lam], (k, e, y, l) => (1.1 * Math.sqrt((k * e) / y)) / l, '', 'AISC Eq. G2-10')
        : step('C_{v2}', `\\frac{1.51k_vE}{(${lamSym})^2F_y}`, '\\frac{1.51 \\times #0 \\times #1}{#2^2 \\times #3}', [kv, E, lam, Fy], (k, e, l, y) => (1.51 * k * e) / (l * l * y), '', 'AISC Eq. G2-11');
    };
    if (sec.type === 'PIPE') Aw = step('A_w', 'A_g/2', '#0/2', [sec.A], (a) => a / 2, 'cm²', 'AISC Eq. G5-1');
    else if (sec.type === 'BOX') {
      Aw = step('A_w', '2ht', '2 \\times #0 \\times #1', [s.h * t, t], (h, x) => 2 * h * x, 'cm²', 'AISC G4');
      cv2(s.h, 5, 'h/t');
    } else if (sec.type === 'H') {
      Aw = step('A_w', 'dt_w', '#0 \\times #1', [d, (sec.tw ?? sec.t) / 10], (x, y) => x * y, 'cm²');
      const lim = 1.1 * Math.sqrt((5.34 * E) / Fy);
      if (s.h <= lim) say(`h/t_w = ${digits(s.h)} \\le ${digits(lim)} \\Rightarrow C_{v1} = 1.0`, 1, 'AISC Eq. G2-3');
      else cv = step('C_{v1}', '\\frac{1.10\\sqrt{k_vE/F_y}}{h/t_w}', '\\frac{1.10\\sqrt{5.34 \\times #0/#1}}{#2}', [E, Fy, s.h], (e, y, l) => (1.1 * Math.sqrt((5.34 * e) / y)) / l, '', 'AISC Eq. G2-4');
    } else {
      const n = sec.type === '2L' ? 2 : 1;
      Aw = step('A_w', `${n > 1 ? '2' : ''}bt`, `${n > 1 ? '2 \\times ' : ''}#0 \\times #1`, [d, t], (x, y) => n * x * y, 'cm²', 'AISC G3');
      cv2(sec.d / sec.t, 1.2, 'b/t');
    }
    return step('V_n', '0.6F_yA_wC_v', '0.6 \\times #0 \\times #1 \\times #2', [Fy, Aw, cv], (y, a, c) => 0.6 * y * a * c, 'kgf', sec.type === 'H' ? 'AISC Eq. G2-1' : undefined);
  }
}

