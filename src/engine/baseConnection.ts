import type {
  BaseInputs, DesignMethod, RoofAnalysisResult, RoofMemberGroup, SecondaryGroup, SteelSection, TrussAnalysisResult, TrussMemberGroup, TrussModel,
} from '../types/steel';
import type { RoofModel } from './roofGeometry';
import { forcesAt, memberChains } from './memberLines';
import { subGroup } from './secondaryTruss';
import { SEC_MAP } from './sections';
import { stepWriter, type CalcStep } from './stepWriter';

/**
 * Column-head plates, anchor rods and welds: AISC Design Guide 1 (3rd ed.) with ACI 318 Chapter 17 in kgf and cm.
 *
 * Assumptions, printed in the calculation book: the steel stands on the middle of the plate with the outline of the
 * supported section and brings no moment; rods are cast in, with a nut at the end (no hook); concrete is cracked and
 * has no supplementary reinforcement; friction under the plate is not counted; only the rods next to the edge take shear.
 */

export const BASE_LIMITS = {
  fc: { min: 150, max: 600 },
  colB: { min: 15, max: 200 },
  colN: { min: 15, max: 200 },
  plateB: { min: 8, max: 100 },
  plateN: { min: 8, max: 100 },
  plateT: { min: 4, max: 50 },
  hef: { min: 5, max: 63 },
  boltEdge: { min: 2, max: 20 },
  weldLeg: { min: 3, max: 16 },
} as const;

export const DEFAULT_BASE: BaseInputs = {
  fc: 240,
  colB: 25,
  colN: 25,
  plateB: 20,
  plateN: 20,
  plateT: 9,
  boltD: 16,
  nBolts: 4,
  boltGrade: 'SS400',
  hef: 30,
  boltEdge: 2.5,
  weldLeg: 4,
  anchorReinf: false,
};

/** Tensile stress area (cm²) and width across flats of the nut (cm), ISO coarse threads */
export const RODS: Record<BaseInputs['boltD'], { Ase: number; nut: number }> = {
  12: { Ase: 0.843, nut: 1.8 },
  16: { Ase: 1.57, nut: 2.4 },
  20: { Ase: 2.45, nut: 3.0 },
  24: { Ase: 3.53, nut: 3.6 },
  30: { Ase: 5.61, nut: 4.6 },
};
/** φ for tension and shear follow the ductility of the steel (ACI 318 Table 17.5.3a) */
export const ROD_GRADES: Record<BaseInputs['boltGrade'], { Fu: number; Fy: number; phiN: number; phiV: number }> = {
  SS400: { Fu: 4080, Fy: 2400, phiN: 0.75, phiV: 0.65 },
  '8.8': { Fu: 8160, Fy: 6530, phiN: 0.65, phiV: 0.6 },
};
const PLATE_FY = 2400;
const FEXX = 4920;
const REBAR_FY = 4000;
/** Tensile strength of the lowest grade in the catalogue, for the wall beside a weld */
const WALL_FU = 4000;

export type BaseGroup = 'bearing' | 'plate' | 'tension' | 'shear' | 'both' | 'weld';
export type BaseStep = CalcStep<BaseGroup>;

export interface Demand {
  value: number;
  support: string;
  combo: string;
}

export interface BaseCheck {
  id: string;
  th: string;
  en: string;
  demand: number;
  capacity: number;
  ratio: number;
  /** Where the largest demand comes from */
  from: Demand;
}

export interface MemberWeld {
  group: RoofMemberGroup | TrussMemberGroup | SecondaryGroup;
  sec: SteelSection;
  memberId: string;
  combo: string;
  /** Force per unit length of the outline (kgf/cm) */
  q: number;
  /** Fillet leg to use (mm) */
  leg: number;
  /** The fillet is much larger than the wall, so a full-penetration weld is the better detail */
  cjp: boolean;
}

export interface BaseDesign {
  inp: BaseInputs;
  /** The user has not entered the plate yet, so these sizes are only a proposal */
  isDefault: boolean;
  foot: SteelSection;
  checks: BaseCheck[];
  steps: BaseStep[];
  /** Dimensions that cannot be built, or that the strength formulas do not cover */
  issues: Array<{ th: string; en: string; fatal: boolean }>;
  /** Bars crossing the breakout surface when the rods rely on them (cm²) */
  reinf?: { tension: number; shear: number };
  maxN: Demand;
  maxT: Demand;
  maxV: Demand;
  dc: number;
  pass: boolean;
}

export interface SupportForce {
  support: string;
  combo: string;
  /** Upwards on the steel (kgf): positive presses on the column */
  N: number;
  V: number;
}

/** ASD uses the same nominal strengths with Ω = 1.5/φ, as Design Guide 1 does */
const factor = (phi: number, method: DesignMethod) => (method === 'LRFD' ? phi : phi / 1.5);

/** Length of a fillet weld around the end of a section (cm) and the least wall it touches (cm) */
export function weldLine(sec: SteelSection): { L: number; t: number } {
  const [d, b, t] = [sec.d / 10, sec.b / 10, sec.t / 10];
  if (sec.type === 'PIPE') return { L: Math.PI * d, t };
  if (sec.type === 'BOX' || sec.type === '2C') return { L: 2 * (d + b), t };
  if (sec.type === 'H') return { L: 4 * b + 2 * (d - 2 * (sec.tf ?? sec.t) / 10), t: Math.min(sec.tw ?? sec.t, sec.tf ?? sec.t) / 10 };
  return { L: sec.A / t, t }; // open shapes: one side of the wall only
}

/** Smallest fillet by the thinner part joined, AISC Table J2.4 (mm) */
export const minFillet = (tMm: number): number => (tMm <= 6 ? 3 : tMm <= 13 ? 5 : tMm <= 19 ? 6 : 8);

export function designBase(g: BaseInputs, foot: SteelSection, method: DesignMethod, loads: SupportForce[]): BaseDesign {
  const f = (phi: number) => factor(phi, method);
  const cap = (s: string) => (method === 'LRFD' ? `\\phi ${s}` : `${s}/\\Omega`);
  const rod = RODS[g.boltD];
  const grade = ROD_GRADES[g.boltGrade];
  const da = g.boltD / 10;
  const n = g.nBolts;
  const [d, b] = [foot.d / 10, foot.b / 10];

  const pick = (f1: (l: SupportForce) => number): Demand =>
    loads.reduce<Demand>((w, l) => (f1(l) > w.value ? { value: f1(l), support: l.support, combo: l.combo } : w), { value: 0, support: '—', combo: '—' });
  const maxN = pick((l) => l.N);
  const maxT = pick((l) => -l.N);
  const maxV = pick((l) => l.V);

  // Rod positions: four corners, or two on the line across the plate width
  const sx = g.plateB - 2 * g.boltEdge;
  const sy = n === 4 ? g.plateN - 2 * g.boltEdge : 0;
  const cx = (g.colB - sx) / 2;
  const cy = (g.colN - sy) / 2;
  const clear = Math.hypot(Math.max(0, sx / 2 - b / 2), Math.max(0, sy / 2 - d / 2));

  const issues: BaseDesign['issues'] = [];
  const bad = (when: boolean, th: string, en: string, fatal = true) => when && issues.push({ th, en, fatal });
  bad(g.plateB > g.colB || g.plateN > g.colN, 'แผ่นเหล็กใหญ่กว่าหัวเสา', 'The plate is larger than the column head');
  bad(b > g.plateB || d > g.plateN, `หน้าตัด ${foot.name} ใหญ่กว่าแผ่นเหล็ก`, `Section ${foot.name} is larger than the plate`);
  bad(sx < 3 * da || (n === 4 && sy < 3 * da), 'โบลต์ชิดกันเกินไป (น้อยกว่า 3 เท่าของขนาดโบลต์)', 'Rods are closer than 3 diameters');
  bad(clear < g.boltD / 10 + 0.5, 'โบลต์ชิดหรือทับหน้าตัดเหล็ก ขันน็อตไม่ได้', 'A rod is under or too close to the steel to fit the nut');
  bad(Math.min(cx, cy) - da / 2 < 4, 'คอนกรีตหุ้มโบลต์น้อยกว่า 4 ซม.', 'Concrete cover to the rods is under 4 cm');
  bad(g.boltEdge < 1.25 * da, 'โบลต์ชิดขอบแผ่นเหล็กเกินไป (AISC Table J3.4)', 'Rods are too close to the plate edge (AISC Table J3.4)');
  bad(g.weldLeg < minFillet(Math.min(foot.t, g.plateT)), 'รอยเชื่อมเล็กกว่าขนาดต่ำสุด (AISC Table J2.4)', 'Weld is smaller than the minimum (AISC Table J2.4)');
  bad(Math.min(cx, cy) < 6 * da, 'ระยะโบลต์ถึงขอบเสาน้อยกว่า 6 เท่าของขนาดโบลต์ จึงห้ามขันอัดแรง (ACI 318 ข้อ 17.9)', 'Rod edge distance is under 6 diameters, so the rods must not be pretensioned (ACI 318 17.9)', false);

  const w = stepWriter<BaseGroup>('bearing');
  const { step, least } = w;
  const checks: BaseCheck[] = [];
  const add = (id: string, th: string, en: string, demand: number, capacity: number, from: Demand) =>
    void checks.push({ id, th, en, demand, capacity, from, ratio: demand <= 0 ? 0 : demand / Math.max(capacity, 1e-9) });
  const usage = (sym: string, demand: number, capacity: number) => step(sym, '', '\\frac{#0}{#1}', [demand, capacity], (x, y) => x / y);

  // ── Bearing on concrete ───────────────────────────────────────────────────────────────────────
  const A1 = step('A_1', 'B N', '#0 \\times #1', [g.plateB, g.plateN], (x, y) => x * y, 'cm²');
  const over = Math.max(0, Math.min(g.colB - g.plateB, g.colN - g.plateN));
  const A2 = step('A_2', '(B+\\Delta)(N+\\Delta)', '(#0+#2)(#1+#2)', [g.plateB, g.plateN, over], (x, y, z) => (x + z) * (y + z), 'cm²');
  const Pp = step(cap('P_p'), `${method === 'LRFD' ? '\\phi' : '\\tfrac{1}{\\Omega}'}\\,0.85 f'_c A_1 \\min\\left(\\sqrt{A_2/A_1},\\,2\\right)`,
    '#0 \\times 0.85(#1)(#2)\\min\\left(\\sqrt{#3/#2},\\,2\\right)', [f(0.65), g.fc, A1, A2],
    (p, fc, a1, a2) => p * 0.85 * fc * a1 * Math.min(Math.sqrt(a2 / a1), 2), 'kgf', 'ACI 318 §22.8.3');
  usage('\\frac{P}{P_c}', maxN.value, Pp);
  add('bearing', 'คอนกรีตรับแรงแบกทาน', 'Concrete bearing', maxN.value, Pp, maxN);

  // ── Plate bending ─────────────────────────────────────────────────────────────────────────────
  w.at('plate');
  const [kd, kb] = foot.type === 'H' ? [0.95, 0.8] : foot.type === 'PIPE' ? [0.8, 0.8] : [0.95, 0.95];
  const cant = (sym: string, k: number, P: number, s: number) =>
    step(sym, '', `\\frac{#0 - ${k}(#1)}{2}`, [P, s], (x, y) => Math.max(0, (x - k * y) / 2), 'cm');
  const m = cant('m', kd, g.plateN, d);
  const nn = cant('n', kb, g.plateB, b);
  const lam = step("\\lambda n'", '\\tfrac{1}{4}\\sqrt{d\\,b_f}', '\\tfrac{1}{4}\\sqrt{#0 \\times #1}', [d, b], (x, y) => Math.sqrt(x * y) / 4, 'cm');
  const lMax = step('l', "\\max(m,\\,n,\\,\\lambda n')", '\\max(#0,\\,#1,\\,#2)', [m, nn, lam], (x, y, z) => Math.max(x, y, z), 'cm');
  const phiFy = method === 'LRFD' ? '\\phi F_y' : 'F_y/\\Omega';
  const FyD = step(phiFy, '', '#0 \\times #1', [f(0.9), PLATE_FY], (x, y) => x * y, 'ksc');
  const tN = step('t_{req}', `l\\sqrt{\\frac{2P}{(${phiFy})\\,B N}}`, '#0\\sqrt{\\frac{2(#1)}{(#2)(#3)}}', [lMax, maxN.value, FyD, A1],
    (x, p, fy, a) => x * Math.sqrt((2 * p) / (fy * a)), 'cm', 'DG1 Eq. 4-15');
  add('plateN', 'ความหนาแผ่นเหล็กเมื่อกดลง', 'Plate thickness, compression', tN * 10, g.plateT, maxN);
  if (maxT.value > 0) {
    // A rod load spreads at 45°, so the strip is twice the lever arm wide and the arm cancels out; the strip ends at the plate
    const arm = step('a', '\\text{rod to steel}', '#0', [clear], (x) => x, 'cm');
    const share = n === 4 ? Math.min(g.plateB, g.plateN) / 2 : g.plateN;
    const be = step('b_e', '\\min(2a,\\,\\text{share of plate})', '\\min(2 \\times #0,\\,#1)', [arm, share], (x, y) => Math.max(0.1, Math.min(2 * x, y)), 'cm');
    const tT = step('t_{req}', `\\sqrt{\\frac{4\\,(T/n)\\,a}{(${phiFy})\\,b_e}}`, '\\sqrt{\\frac{4(#0/#1)(#2)}{(#3)(#4)}}', [maxT.value, n, arm, FyD, be],
      (T, k, a, fy, w1) => Math.sqrt((4 * (T / k) * a) / (fy * w1)), 'cm', 'DG1 §4.4.1');
    add('plateT', 'ความหนาแผ่นเหล็กเมื่อแรงยก', 'Plate thickness, uplift', tT * 10, g.plateT, maxT);
  }

  // ── Rods in tension ───────────────────────────────────────────────────────────────────────────
  w.at('tension');
  // Close edges on every side: the breakout cone cannot be deeper than the edges allow (ACI 17.6.2.1.2)
  const allClose = Math.max(cx, cy) < 1.5 * g.hef;
  const hb = allClose ? Math.max(Math.max(cx, cy) / 1.5, Math.max(sx, sy) / 3) : g.hef;
  const h1 = Math.min(hb, g.hef);
  if (h1 < g.hef) {
    step("h'_{ef}", '\\max(c_{a,max}/1.5,\\,s/3)', '\\max(#0/1.5,\\,#1/3)', [Math.max(cx, cy), Math.max(sx, sy)], (c, s) => Math.max(c / 1.5, s / 3), 'cm', 'ACI 318 §17.6.2.1.2');
  }
  const side = (sym: string, s: number, c: number) =>
    step(sym, 's + 2\\min(c_a,\\,1.5h_{ef})', '#0 + 2\\min(#1,\\,1.5 \\times #2)', [s, c, h1], (x, y, h) => x + 2 * Math.min(y, 1.5 * h), 'cm');
  const bx = side('b_x', sx, cx);
  const by = side('b_y', sy, cy);
  const ANc = step('A_{Nc}', 'b_x b_y', '#0 \\times #1', [bx, by], (x, y) => x * y, 'cm²', 'ACI 318 §17.6.2.1');
  const psiN = step('\\psi_{ed,N}', '0.7 + 0.3\\frac{c_{a,min}}{1.5h_{ef}} \\le 1', '0.7 + 0.3\\frac{#0}{1.5 \\times #1}', [Math.min(cx, cy), h1], (c, h) => Math.min(1, 0.7 + (0.3 * c) / (1.5 * h)));
  const Nb = step('N_b', '10\\sqrt{f\'_c}\\,h_{ef}^{1.5}', '10\\sqrt{#0}(#1)^{1.5}', [g.fc, h1], (fc, h) => 10 * Math.sqrt(fc) * h ** 1.5, 'kgf', 'ACI 318 §17.6.2.2');
  const Ncb = step('N_{cbg}', '\\min\\left(\\frac{A_{Nc}}{9h_{ef}^2},\\,n\\right)\\psi_{ed,N}N_b', '\\min\\left(\\frac{#0}{9(#1)^2},\\,#2\\right)(#3)(#4)', [ANc, h1, n, psiN, Nb],
    (a, h, k, p, nb) => Math.min(a / (9 * h * h), k) * p * nb, 'kgf');
  const Nsa = step(cap('N_{sag}'), 'n A_{se} f_{uta}', '#0 \\times #1(#2)(#3)', [f(grade.phiN), n, rod.Ase, grade.Fu], (p, k, a, fu) => p * k * a * fu, 'kgf', 'ACI 318 §17.6.1');
  const Abrg = step('A_{brg}', '0.866F^2 - \\frac{\\pi d_a^2}{4}', '0.866(#0)^2 - \\frac{\\pi(#1)^2}{4}', [rod.nut, da], (s, x) => 0.866 * s * s - (Math.PI * x * x) / 4, 'cm²');
  const Npn = step(cap('N_{png}'), "n\\,8 A_{brg} f'_c", '#0 \\times #1 \\times 8(#2)(#3)', [f(0.7), n, Abrg, g.fc], (p, k, a, fc) => p * k * 8 * a * fc, 'kgf', 'ACI 318 §17.6.3');
  const T = maxT.value;
  const tension: Array<[string, number]> = [[cap('N_{sag}'), Nsa], [cap('N_{png}'), Npn]];
  add('rodT', 'โบลต์รับแรงดึง', 'Rod steel in tension', T, Nsa, maxT);
  add('pullout', 'โบลต์หลุดจากคอนกรีต (Pullout)', 'Pullout', T, Npn, maxT);
  const c1 = Math.min(cx, cy);
  if (g.hef > 2.5 * c1) {
    const [sAlong, cOther] = cx <= cy ? [sy, cy] : [sx, cx];
    // Two rods lie along the near edge when there is a spacing in that direction
    const k = n === 4 ? 2 : sAlong > 0 ? 2 : 1;
    const Nsb = step('N_{sbg}', "\\left(1+\\frac{s}{6c_{a1}}\\right)\\frac{1+c_{a2}/c_{a1}}{4}\\,42.4 c_{a1}\\sqrt{A_{brg}}\\sqrt{f'_c}",
      '\\left(1+\\frac{#0}{6 \\times #1}\\right)\\frac{1+\\min(#2/#1,\\,3)}{4}\\,42.4(#1)\\sqrt{#3}\\sqrt{#4}', [Math.min(sAlong, 6 * c1), c1, cOther, Abrg, g.fc],
      (s, c, c2, a, fc) => (1 + s / (6 * c)) * ((1 + Math.min(c2 / c, 3)) / 4) * 42.4 * c * Math.sqrt(a) * Math.sqrt(fc), 'kgf', 'ACI 318 §17.6.4');
    const Nsbt = step(cap('N_{sbg,tot}'), '\\frac{n}{n_{edge}}N_{sbg}', '#0 \\times \\frac{#1}{#2}(#3)', [f(0.7), n, k, Nsb], (p, all, e, v) => (p * all * v) / e, 'kgf');
    tension.push([cap('N_{sbg,tot}'), Nsbt]);
    add('blowout', 'คอนกรีตข้างหัวโบลต์ระเบิด (Side-face blowout)', 'Side-face blowout', T, Nsbt, maxT);
  }
  let reinfT = 0;
  if (g.anchorReinf) {
    reinfT = step('A_{s,T}', '\\frac{T}{\\phi f_y}', '\\frac{#0}{#1 \\times #2}', [T, f(0.75), REBAR_FY], (x, p, fy) => x / (p * fy), 'cm²', 'ACI 318 §17.5.2.1');
  } else {
    const c = step(cap('N_{cbg}'), '', '#0 \\times #1', [f(0.7), Ncb], (p, v) => p * v, 'kgf');
    tension.push([cap('N_{cbg}'), c]);
    add('breakoutT', 'คอนกรีตหลุดเป็นกรวยเมื่อดึง (Breakout)', 'Concrete breakout, tension', T, c, maxT);
  }
  const Nc = least('N_c', tension, 'kgf');
  usage('\\frac{T}{N_c}', T, Nc);

  // ── Rods in shear ─────────────────────────────────────────────────────────────────────────────
  w.at('shear');
  const nv = n === 4 ? 2 : 1;
  const V = maxV.value;
  const Vsa = step(cap('V_{sa}'), '0.8\\,n_v\\,0.6A_{se}f_{uta}', '#0 \\times 0.8(#1)0.6(#2)(#3)', [f(grade.phiV), nv, rod.Ase, grade.Fu], (p, k, a, fu) => p * 0.8 * k * 0.6 * a * fu, 'kgf', 'ACI 318 §17.7.1');
  add('rodV', 'โบลต์รับแรงเฉือน', 'Rod steel in shear', V, Vsa, maxV);
  const shear: Array<[string, number]> = [[cap('V_{sa}'), Vsa]];
  let reinfV = 0;
  if (g.anchorReinf) {
    reinfV = step('A_{s,V}', '\\frac{V}{\\phi f_y}', '\\frac{#0}{#1 \\times #2}', [V, f(0.75), REBAR_FY], (x, p, fy) => x / (p * fy), 'cm²', 'ACI 318 §17.5.2.1');
  } else {
    // The resultant is checked against the weaker of the two directions
    const breakout = (ca1: number, ca2: number, s: number) => {
      const AVc = 1.5 * ca1 * (s + 2 * Math.min(ca2, 1.5 * ca1));
      return (Math.min(AVc / (4.5 * ca1 * ca1), s > 0 ? 2 : 1) * Math.min(1, 0.7 + (0.3 * ca2) / (1.5 * ca1)) * ca1 ** 1.5);
    };
    const [ca1, ca2, s] = breakout(cx, cy, sy) <= breakout(cy, cx, sx) ? [cx, cy, sy] : [cy, cx, sx];
    const AVc = step('A_{Vc}', '1.5c_{a1}\\left(s + 2\\min(c_{a2},\\,1.5c_{a1})\\right)', '1.5(#0)\\left(#1 + 2\\min(#2,\\,1.5 \\times #0)\\right)', [ca1, s, ca2],
      (c, x, y) => 1.5 * c * (x + 2 * Math.min(y, 1.5 * c)), 'cm²', 'ACI 318 §17.7.2.1');
    const psiV = step('\\psi_{ed,V}', '0.7 + 0.3\\frac{c_{a2}}{1.5c_{a1}} \\le 1', '0.7 + 0.3\\frac{#0}{1.5 \\times #1}', [ca2, ca1], (y, c) => Math.min(1, 0.7 + (0.3 * y) / (1.5 * c)));
    const Vb = step('V_b', "\\min\\left(1.86\\left(\\frac{l_e}{d_a}\\right)^{0.2}\\!\\sqrt{d_a},\\,3.8\\right)\\sqrt{f'_c}\\,c_{a1}^{1.5}", '\\min\\left(1.86\\left(\\frac{#0}{#1}\\right)^{0.2}\\!\\sqrt{#1},\\,3.8\\right)\\sqrt{#2}(#3)^{1.5}',
      [Math.min(g.hef, 8 * da), da, g.fc, ca1], (le, x, fc, c) => Math.min(1.86 * (le / x) ** 0.2 * Math.sqrt(x), 3.8) * Math.sqrt(fc) * c ** 1.5, 'kgf', 'ACI 318 §17.7.2.2');
    const Vcb = step(cap('V_{cbg}'), '\\min\\left(\\frac{A_{Vc}}{4.5c_{a1}^2},\\,n\\right)\\psi_{ed,V}V_b', '#0\\min\\left(\\frac{#1}{4.5(#2)^2},\\,#3\\right)(#4)(#5)', [f(0.7), AVc, ca1, s > 0 ? 2 : 1, psiV, Vb],
      (p, a, c, k, q, v) => p * Math.min(a / (4.5 * c * c), k) * q * v, 'kgf');
    shear.push([cap('V_{cbg}'), Vcb]);
    add('breakoutV', 'คอนกรีตขอบเสาหลุดเมื่อเฉือน (Shear breakout)', 'Concrete breakout, shear', V, Vcb, maxV);
  }
  const Vcp = step(cap('V_{cpg}'), 'k_{cp}N_{cbg}', '#0 \\times #1(#2)', [f(0.7), g.hef >= 6.5 ? 2 : 1, Ncb], (p, k, v) => p * k * v, 'kgf', 'ACI 318 §17.7.3');
  shear.push([cap('V_{cpg}'), Vcp]);
  add('pryout', 'คอนกรีตงัดหลุด (Pryout)', 'Concrete pryout', V, Vcp, maxV);
  const Vc = least('V_c', shear, 'kgf');
  usage('\\frac{V}{V_c}', V, Vc);

  // ── Tension with shear ────────────────────────────────────────────────────────────────────────
  w.at('both');
  // Below 20% of either strength the other one stands alone (ACI 318 §17.8)
  const combined = (T1: number, V1: number) => (T1 / Nc <= 0.2 ? V1 / Vc : V1 / Vc <= 0.2 ? T1 / Nc : (T1 / Nc + V1 / Vc) / 1.2);
  const worst = loads.filter((x) => x.N < 0).reduce<SupportForce | undefined>((a, x) => (!a || combined(-x.N, x.V) > combined(-a.N, a.V) ? x : a), undefined);
  if (worst) {
    const rT = usage('\\frac{T}{N_c}', -worst.N, Nc);
    const rV = usage('\\frac{V}{V_c}', worst.V, Vc);
    const both = rT > 0.2 && rV > 0.2;
    const r = both
      ? step('\\text{D/C}', '\\frac{1}{1.2}\\left(\\frac{T}{N_c}+\\frac{V}{V_c}\\right)', '\\frac{#0+#1}{1.2}', [rT, rV], (x, y) => (x + y) / 1.2, '', 'ACI 318 §17.8.3')
      : step('\\text{D/C}', '\\text{one of the ratios} \\le 0.2', '\\max(#0,\\,#1)', [rT, rV], (x, y) => Math.max(x, y), '', 'ACI 318 §17.8.2');
    add('interaction', 'แรงดึงร่วมกับแรงเฉือน', 'Tension with shear', r, 1, { value: r, support: worst.support, combo: worst.combo });
  }

  // ── Weld between the steel and the plate ──────────────────────────────────────────────────────
  w.at('weld');
  const wl = weldLine(foot);
  const worstW = loads.reduce<Demand>((a, x) => {
    const v = Math.hypot(Math.max(0, -x.N), x.V);
    return v > a.value ? { value: v, support: x.support, combo: x.combo } : a;
  }, { value: 0, support: '—', combo: '—' });
  const q = step('q', '\\frac{\\sqrt{T^2+V^2}}{L_w}', '\\frac{#0}{#1}', [worstW.value, wl.L], (x, y) => x / y, 'kgf/cm');
  const Rw = step(cap('R_{n,weld}'), '0.6F_{EXX}(0.707w)', '#0 \\times 0.6(#1)(0.707 \\times #2)', [f(0.75), FEXX, g.weldLeg / 10], (p, fe, a) => p * 0.6 * fe * 0.707 * a, 'kgf/cm', 'AISC Table J2.5');
  const Rb = step(cap('R_{n,wall}'), '0.6F_u t', '#0 \\times 0.6(#1)(#2)', [f(0.75), WALL_FU, wl.t], (p, fu, x) => p * 0.6 * fu * x, 'kgf/cm', 'AISC Eq. J4-4');
  const Rc = least('R_c', [[cap('R_{n,weld}'), Rw], [cap('R_{n,wall}'), Rb]], 'kgf/cm');
  usage('\\frac{q}{R_c}', q, Rc);
  add('weld', 'รอยเชื่อมกับแผ่นเหล็ก', 'Weld to the plate', q, Rc, worstW);

  const dc = Math.max(0, ...checks.map((c) => c.ratio));
  return {
    inp: g, isDefault: false, foot, checks, steps: w.out, issues, maxN, maxT, maxV, dc,
    reinf: g.anchorReinf ? { tension: reinfT, shear: reinfV } : undefined,
    pass: dc <= 1 && !issues.some((i) => i.fatal),
  };
}

export function roofSupportForces(model: RoofModel, result: RoofAnalysisResult): SupportForce[] {
  return result.combos.filter((c) => c.isStrength).flatMap((c) =>
    model.supports.map((s) => {
      const r = result.reactionsByCase[c.id][s.id];
      return { support: s.label ?? s.id, combo: c.id, N: r.Rz, V: Math.hypot(r.Rx, r.Ry) };
    })
  );
}

export function trussSupportForces(result: TrussAnalysisResult): SupportForce[] {
  return result.combos.filter((c) => c.isStrength).flatMap((c) =>
    (['left', 'right'] as const).map((side) => {
      const r = result.reactByCase[c.id][side];
      return { support: side === 'left' ? 'L' : 'R', combo: c.id, N: r.Rz, V: Math.abs(r.Rx) };
    })
  );
}

/** Loads that can govern: the largest compression, and every uplift that no other load beats in both T and V */
function governingLoads(loads: SupportForce[]): SupportForce[] {
  const top = (f: (l: SupportForce) => number) => loads.reduce((a, l) => (f(l) > f(a) ? l : a), loads[0]);
  const front: SupportForce[] = [];
  [...loads].filter((l) => l.N < 0).sort((a, b) => a.N - b.N || b.V - a.V).forEach((l) => {
    if (!front.length || l.V > front[front.length - 1].V) front.push(l);
  });
  return loads.length ? [top((l) => l.N), top((l) => l.V), ...front] : [];
}

/** Lightest detail that passes on the given column head; undefined when the column is too small for the loads */
export function autoSizeBase(base: BaseInputs, foot: SteelSection, method: DesignMethod, allLoads: SupportForce[]): BaseInputs | undefined {
  const loads = governingLoads(allLoads);
  const [b, d] = [foot.b / 10, foot.d / 10];
  const half = (v: number) => Math.floor(v * 2) / 2;
  for (const anchorReinf of base.anchorReinf ? [true] : [false, true]) {
    for (const boltD of [12, 16, 20, 24, 30] as const) {
      const da = boltD / 10;
      const boltEdge = Math.max(2.5, Math.ceil(1.5 * da * 2) / 2);
      // Rods as near to the steel as a nut allows, which keeps them away from the column edge
      const plateB = Math.min(base.colB, Math.ceil(2 * (b / 2 + da + 0.5 + boltEdge)));
      const plateN = Math.min(base.colN, Math.max(plateB, Math.ceil(d + 2)), Math.max(Math.ceil(d), half(base.colN - 8 - da + 2 * boltEdge)));
      for (const nBolts of [2, 4] as const) {
        for (const hef of [15, 20, 25, 30, 40, 50]) {
          const trial: BaseInputs = { ...base, anchorReinf, boltD, boltEdge, nBolts, plateB, plateN, plateT: 32, hef, weldLeg: 8 };
          const r = designBase(trial, foot, method, loads);
          if (!r.pass) continue;
          const plateT = [6, 9, 12, 16, 19, 22, 25, 32].find((t) => r.checks.every((c) => !c.id.startsWith('plate') || c.demand <= t))!;
          const q = r.checks.find((c) => c.id === 'weld')!.ratio * 8;
          const need = Math.max(q, minFillet(Math.min(foot.t, plateT)));
          const done = { ...trial, plateT, weldLeg: [3, 4, 5, 6, 8].find((l) => l >= need)! };
          if (designBase(done, foot, method, loads).pass) return done;
        }
      }
    }
  }
  return undefined;
}

/** Design of the entered detail, or of a proposed one while the user has not entered any */
function designOrPropose(base: BaseInputs | undefined, foot: SteelSection, method: DesignMethod, loads: SupportForce[]): BaseDesign {
  const inp = base ?? autoSizeBase(DEFAULT_BASE, foot, method, loads) ?? DEFAULT_BASE;
  return { ...designBase(inp, foot, method, loads), isDefault: !base };
}

export const designRoofBase = (model: RoofModel, result: RoofAnalysisResult, base = model.inp.base): BaseDesign =>
  designOrPropose(base, SEC_MAP[model.inp.sections.eave], model.inp.method, roofSupportForces(model, result));

export const designTrussBase = (model: TrussModel, result: TrussAnalysisResult, base = model.inp.base): BaseDesign =>
  designOrPropose(base, SEC_MAP[model.inp.sections.bc], model.inp.method, trussSupportForces(result));

/** Sizes the plate and rods again for the present column head; undefined when nothing passes on it.
    Starts from plain concrete, so column bars are only relied on when they are needed. */
export const refitRoofBase = (model: RoofModel, result: RoofAnalysisResult, g: BaseInputs) =>
  autoSizeBase({ ...g, anchorReinf: false }, SEC_MAP[model.inp.sections.eave], model.inp.method, roofSupportForces(model, result));
export const refitTrussBase = (model: TrussModel, result: TrussAnalysisResult, g: BaseInputs) =>
  autoSizeBase({ ...g, anchorReinf: false }, SEC_MAP[model.inp.sections.bc], model.inp.method, trussSupportForces(result));

/** Detail that passes: on the present column head if there is one, else on the smallest larger square head */
export function proposeBase(
  run: { model: RoofModel; result: RoofAnalysisResult } | { model: TrussModel; result: TrussAnalysisResult }
): { base: BaseInputs; enlarged: boolean } | undefined {
  const roof = 'elems' in run.model;
  const [design, refit] = roof
    ? [designRoofBase(run.model as RoofModel, run.result as RoofAnalysisResult), (g: BaseInputs) => refitRoofBase(run.model as RoofModel, run.result as RoofAnalysisResult, g)]
    : [designTrussBase(run.model as TrussModel, run.result as TrussAnalysisResult), (g: BaseInputs) => refitTrussBase(run.model as TrussModel, run.result as TrussAnalysisResult, g)];
  const g = design.inp;
  const now = refit(g);
  if (now) return { base: now, enlarged: false };
  for (let c = Math.ceil((Math.max(g.colB, g.colN) + 1) / 5) * 5; c <= 80; c += 5) {
    const fit = refit({ ...g, colB: c, colN: c });
    if (fit) return { base: fit, enlarged: true };
  }
  return undefined;
}

/** Fillet needed at the ends of each kind of member, from the largest line force around the section */
function memberWelds<G extends MemberWeld['group']>(
  method: DesignMethod,
  combos: Array<{ id: string }>,
  lineByCase: Record<string, Float64Array>,
  ends: Array<{ i: number; x: number }>,
  elems: Array<{ id: string; group: G; sec: SteelSection }>
): MemberWeld[] {
  const f = (phi: number) => factor(phi, method);
  const worst = new Map<G, MemberWeld>();
  for (const c of combos) {
    const line = lineByCase[c.id];
    if (!line) continue;
    for (const { i, x } of ends) {
      const { sec, group, id } = elems[i];
      const { N, V, M } = forcesAt(line, i, x);
      const t = sec.t / 10;
      const web = sec.type === 'BOX' || sec.type === '2C' ? 2 * (sec.d / 10) : sec.d / 10;
      const q = Math.hypot((Math.abs(N) / sec.A + (Math.abs(M) * 100) / sec.Sx) * t, Math.abs(V) / web);
      const old = worst.get(group);
      if (old && old.q >= q) continue;
      const leg = Math.max(minFillet(sec.t), Math.ceil((q / (f(0.75) * 0.6 * FEXX * 0.707)) * 10 - 1e-6));
      worst.set(group, { group, sec, memberId: id, combo: c.id, q, leg, cjp: leg > minFillet(sec.t) && leg > 1.5 * sec.t });
    }
  }
  return [...worst.values()];
}

export function roofMemberWelds(model: RoofModel, result: RoofAnalysisResult): MemberWeld[] {
  const ends = memberChains(model).flatMap((ch) => {
    const last = ch.elems.length - 1;
    const at = (k: number, node: number) => ({ i: ch.elems[k], x: model.elems[ch.elems[k]].n1 === node ? 0 : model.elems[ch.elems[k]].L });
    return [at(0, ch.nodes[0]), at(last, ch.nodes[last + 1])];
  });
  return memberWelds(model.inp.method, result.combos.filter((c) => c.isStrength), result.lineByCase, ends, result.elemResults);
}

export function trussMemberWelds(model: TrussModel, result: TrussAnalysisResult): MemberWeld[] {
  // Chords run through the panel points; only the webs, and the chords at the heels, are welded at their ends
  const heels = new Set([model.supLeftId, model.supRightId]);
  const ends = model.members.flatMap((m, i) => {
    const web = m.group === 'vt' || m.group === 'dg';
    return [...(web || heels.has(m.n1) ? [{ i, x: 0 }] : []), ...(web || heels.has(m.n2) ? [{ i, x: m.L }] : [])];
  });
  const own = memberWelds(model.inp.method, result.combos.filter((c) => c.isStrength), result.lineByCase, ends, result.memberResults);
  const sub = result.secondary;
  if (!sub) return own;
  // Secondary trusses are all alike, so each kind of member gets the largest weld of any line
  const worst = new Map<string, MemberWeld>();
  sub.lines.flatMap((l) => trussMemberWelds(sub.model, l.result)).forEach((w) => {
    if (w.q > (worst.get(w.group)?.q ?? -1)) worst.set(w.group, w);
  });
  return [...own, ...[...worst.values()].map((w) => ({ ...w, group: subGroup(w.group as TrussMemberGroup) }))];
}
