import type {
  AiscCheckResult,
  CompressionMode,
  DesignMethod,
  FlexureLimit,
  MemberForces,
  RoofMemberGroup,
  SteelGrade,
  SteelSection,
  TrussMemberGroup,
} from '../types/steel';
import {
  AISI_FACTORS, cfCompression, cfFlexure, cfShear, cfWebCrippling, effectiveArea, effectiveSy, flats, upliftR,
} from './aisiS100';
import { isColdFormedShape, sectionProps } from './sectionProps';

export interface MemberCheckContext {
  group: RoofMemberGroup | TrussMemberGroup;
  L: number;
  designSpan?: number;
  isOverhang?: boolean;
  /** Unbraced length for weak-axis buckling & LTB of the top flange (m). Defaults to full designSpan. */
  unbracedLbM?: number;
  /** Unbraced length of the bottom flange, and for twisting (m). Defaults to unbracedLbM. */
  lbBottomM?: number;
  /** Use the AISI R factor for a purlin under uplift instead of LTB between sag rods */
  upliftByR?: boolean;
  /** Length used for the L/x deflection limit (m). Defaults to designSpan. */
  deflSpanM?: number;
  /** Overrides the default deflection ratio (L/x) */
  deflRatio?: number;
}

const G = 7.8e5;
/** Assumed bearing length of a purlin on its rafter (cm) */
export const PURLIN_BEARING = 5;

interface Flex {
  Mn: number; // kgf-cm
  limit: FlexureLimit;
}
const least = (...c: Flex[]) => c.reduce((a, b) => (b.Mn < a.Mn ? b : a));

/** Buckling stress to nominal stress, AISC E3 */
const columnStress = (Fy: number, Fe: number) => (Fy / Fe <= 2.25 ? 0.658 ** (Fy / Fe) * Fy : 0.877 * Fe);

/** Moment gradient factor, AISC F1-1. Mmax, and moments at the quarter points of the unbraced length. */
export function momentGradient(Mmax: number, MA: number, MB: number, MC: number): number {
  const [m, a, b, c] = [Mmax, MA, MB, MC].map(Math.abs);
  return m < 1e-9 ? 1 : Math.min(3, (12.5 * m) / (2.5 * m + 3 * a + 4 * b + 3 * c));
}

/** Flat width over thickness: flange first, then web */
export function slenderness(sec: SteelSection): { b: number; h: number } {
  const t = sec.t;
  switch (sec.type) {
    case 'BOX':
    case '2C':
      return { b: Math.max(0.1, (sec.b - 3 * t) / t), h: Math.max(0.1, (sec.d - 3 * t) / t) };
    case 'PIPE':
      return { b: sec.d / t, h: sec.d / t };
    case 'H':
      return { b: sec.b / (2 * (sec.tf ?? t)), h: (sec.d - 2 * (sec.tf ?? t)) / (sec.tw ?? t) };
    case 'L':
    case '2L':
      return { b: sec.d / t, h: sec.d / t };
    default:
      return { b: (sec.b - 4 * t) / t, h: (sec.d - 4 * t) / t };
  }
}

/** Effective area of slender elements, AISC E7 */
export function aiscEffectiveArea(sec: SteelSection, Fy: number, E: number, Fn: number): number {
  const s = slenderness(sec);
  const root = Math.sqrt(E / Fy);
  /** Area lost from one element of thickness t (cm) */
  const lost = (lam: number, lamR: number, c1: number, c2: number, t: number) => {
    if (lam <= lamR * Math.sqrt(Fy / Fn)) return 0;
    const r = Math.sqrt((((c2 * lamR) / lam) ** 2 * Fy) / Fn);
    return lam * t * (1 - Math.min(1, (1 - c1 * r) * r)) * t;
  };
  const t = sec.t / 10;
  switch (sec.type) {
    case 'BOX':
      return sec.A - 2 * lost(s.b, 1.4 * root, 0.2, 1.38, t) - 2 * lost(s.h, 1.4 * root, 0.2, 1.38, t);
    case 'PIPE': {
      const lamR = (0.11 * E) / Fy;
      return s.b <= lamR ? sec.A : ((0.038 * E) / (Fy * s.b) + 2 / 3) * sec.A;
    }
    case 'H':
      return sec.A - 4 * lost(s.b, 0.56 * root, 0.22, 1.49, (sec.tf ?? sec.t) / 10) - lost(s.h, 1.49 * root, 0.18, 1.31, (sec.tw ?? sec.t) / 10);
    default:
      return sec.A - (sec.type === '2L' ? 4 : 2) * lost(s.b, 0.45 * root, 0.22, 1.49, t);
  }
}

/** Nominal strong-axis flexural strength of H, BOX, PIPE, L and 2L, AISC Ch. F. Lb in cm; 0 = continuously braced. */
export function aiscFlexure(sec: SteelSection, Fy: number, E: number, Lb: number, Cb = 1, legInCompression = true): Flex {
  const p = sectionProps(sec);
  const { b, h } = slenderness(sec);
  const root = Math.sqrt(E / Fy);
  const Mp = Fy * sec.Zx;
  const My = Fy * sec.Sx;
  const plastic: Flex = { Mn: Mp, limit: 'plastic' };
  /** Straight line between the compact and noncompact limits, or the elastic value beyond them */
  const ltb = (Lp: number, Lr: number, low: number, elastic: () => number): Flex => {
    if (Lb <= Lp) return plastic;
    return Lb <= Lr
      ? { Mn: Cb * (Mp - (Mp - low) * ((Lb - Lp) / (Lr - Lp))), limit: 'ltb-inelastic' }
      : { Mn: elastic(), limit: 'ltb-elastic' };
  };

  if (sec.type === 'H') {
    const low = 0.7 * My;
    const [lp, lr] = [0.38 * root, 1.0 * root];
    const flb: Flex =
      b <= lp ? plastic
      : b <= lr ? { Mn: Mp - (Mp - low) * ((b - lp) / (lr - lp)), limit: 'flb' }
      : { Mn: (0.9 * E * Math.min(0.76, Math.max(0.35, 4 / Math.sqrt(h))) * sec.Sx) / (b * b), limit: 'flb' };
    const jc = p.J / (sec.Sx * p.ho);
    const Lp = 1.76 * sec.ry * root;
    const Lr = 1.95 * p.rts * (E / (0.7 * Fy)) * Math.sqrt(jc + Math.sqrt(jc * jc + 6.76 * ((0.7 * Fy) / E) ** 2));
    return least(plastic, flb, ltb(Lp, Lr, low, () => {
      const s2 = (Lb / p.rts) ** 2;
      return ((Cb * Math.PI ** 2 * E) / s2) * Math.sqrt(1 + 0.078 * jc * s2) * sec.Sx;
    }));
  }

  if (sec.type === 'BOX') {
    const ja = Math.sqrt(p.J * sec.A);
    const Lp = (0.13 * E * sec.ry * ja) / Mp;
    const Lr = (2 * E * sec.ry * ja) / (0.7 * My);
    const square = sec.d <= sec.b;
    return least(plastic, ...boxLocal(sec, Fy, E, b, h, sec.Ix, sec.Sx, Mp, sec.d),
      square ? plastic : ltb(Lp, Lr, 0.7 * My, () => (2 * E * Cb * ja) / (Lb / sec.ry)));
  }

  if (sec.type === 'PIPE') {
    if (b <= (0.07 * E) / Fy) return plastic;
    return { Mn: b <= (0.31 * E) / Fy ? ((0.021 * E) / b + Fy) * sec.Sx : ((0.33 * E) / b) * sec.Sx, limit: 'flb' };
  }

  // Angle legs in flexural compression, F10.3
  const legLB = (Sc: number): Flex =>
    b <= 0.54 * root ? { Mn: Infinity, limit: 'flb' }
    : b <= 0.91 * root ? { Mn: Fy * Sc * (2.43 - 1.72 * b * Math.sqrt(Fy / E)), limit: 'flb' }
    : { Mn: ((0.71 * E) / (b * b)) * Sc, limit: 'flb' };
  const angleLTB = (my: number, Mcr: number): Flex =>
    my <= Mcr
      ? { Mn: Math.min(1.5, 1.92 - 1.17 * Math.sqrt(my / Mcr)) * my, limit: 'ltb-inelastic' }
      : { Mn: (0.92 - (0.17 * Mcr) / my) * Mcr, limit: 'ltb-elastic' };

  if (sec.type === 'L') {
    if (Lb <= 0) return least({ Mn: 1.5 * My, limit: 'yield' }, legLB(sec.Sx));
    // Geometric-axis bending of an equal-leg angle without restraint, toe in compression (F10-5a)
    const bl = sec.b / 10;
    const t = sec.t / 10;
    const Mcr = ((0.58 * E * bl ** 4 * t * Math.min(1.5, Cb)) / Lb ** 2) * (Math.sqrt(1 + 0.88 * ((Lb * t) / bl ** 2) ** 2) - 1);
    return least(angleLTB(0.8 * My, Mcr), legLB(0.8 * sec.Sx));
  }

  // Double angles, legs back to back in the plane of bending (F9)
  const d = sec.d / 10;
  const mcr = (sign: number) => {
    const B = sign * 2.3 * (d / Lb) * Math.sqrt(sec.Iy / p.J);
    return ((1.95 * E) / Lb) * Math.sqrt(sec.Iy * p.J) * (B + Math.sqrt(1 + B * B));
  };
  if (legInCompression) {
    const y: Flex = { Mn: Math.min(Mp, 1.5 * My), limit: 'yield' };
    return least(y, legLB(sec.Sx), Lb > 0 ? angleLTB(My, mcr(-1)) : y);
  }
  const cap = Math.min(Mp, 1.6 * My);
  const y: Flex = { Mn: cap, limit: 'plastic' };
  const Lp = 1.76 * sec.ry * root;
  const Lr = 1.95 * (E / Fy) * (Math.sqrt(sec.Iy * p.J) / sec.Sx) * Math.sqrt((2.36 * (Fy / E) * d * sec.Sx) / p.J + 1);
  const Sheel = sec.Ix / Math.max(0.1, d - sec.Ix / sec.Sx);
  return least(y, legLB(Sheel),
    Lb <= Lp ? y : Lb <= Lr ? { Mn: cap - (cap - My) * ((Lb - Lp) / (Lr - Lp)), limit: 'ltb-inelastic' } : { Mn: mcr(1), limit: 'ltb-elastic' });
}

/** Flange and web local buckling of a rectangular HSS, AISC F7.2 and F7.3 */
function boxLocal(sec: SteelSection, Fy: number, E: number, b: number, h: number, I: number, S: number, Mp: number, depth: number): Flex[] {
  const root = Math.sqrt(E / Fy);
  const My = Fy * S;
  const line = (x: number, lp: number, lr: number): number => Mp - (Mp - My) * ((x - lp) / (lr - lp));
  const out: Flex[] = [];
  const t = sec.t / 10;
  if (b > 1.4 * root) {
    const be = Math.min(b * t, 1.92 * t * root * (1 - (0.38 / b) * root));
    const gone = (b * t - be) * t;
    const arm = depth / 20 - t / 2;
    out.push({ Mn: Fy * ((I - 2 * gone * arm * arm) / (depth / 20)), limit: 'flb' });
  } else if (b > 1.12 * root) out.push({ Mn: line(b, 1.12 * root, 1.4 * root), limit: 'flb' });
  if (h > 2.42 * root) out.push({ Mn: Math.min(My, line(h, 2.42 * root, 5.7 * root)), limit: 'wlb' });
  return out;
}

/** Nominal weak-axis flexural strength (kgf-cm) */
function weakAxis(sec: SteelSection, Fy: number, E: number, strongMn: number): number {
  const { b, h } = slenderness(sec);
  const My = Fy * sec.Sy;
  switch (sec.type) {
    case 'H': {
      const Mp = Math.min(Fy * sec.Zy, 1.6 * My);
      const [lp, lr] = [0.38 * Math.sqrt(E / Fy), Math.sqrt(E / Fy)];
      return b <= lp ? Mp : b <= lr ? Mp - (Mp - 0.7 * My) * ((b - lp) / (lr - lp)) : ((0.69 * E) / (b * b)) * sec.Sy;
    }
    case 'BOX':
      return least({ Mn: Fy * sec.Zy, limit: 'plastic' }, ...boxLocal(sec, Fy, E, h, b, sec.Iy, sec.Sy, Fy * sec.Zy, sec.b)).Mn;
    case 'PIPE':
      return strongMn;
    case 'L':
      return strongMn;
    default:
      return My;
  }
}

/** Shear area and web shear buckling coefficient, AISC Ch. G */
function aiscShear(sec: SteelSection, Fy: number, E: number): { Aw: number; Cv: number; stocky: boolean } {
  const { h } = slenderness(sec);
  const t = sec.t / 10;
  const cv2 = (lam: number, kv: number) => {
    const r = Math.sqrt((kv * E) / Fy);
    return lam <= 1.1 * r ? 1 : lam <= 1.37 * r ? (1.1 * r) / lam : (1.51 * r * r) / (lam * lam);
  };
  switch (sec.type) {
    case 'PIPE':
      return { Aw: sec.A / 2, Cv: 1, stocky: false };
    case 'BOX':
      return { Aw: 2 * h * t * t, Cv: cv2(h, 5), stocky: false };
    case 'H':
      return {
        Aw: (sec.d * (sec.tw ?? sec.t)) / 100,
        Cv: Math.min(1, (1.1 * Math.sqrt((5.34 * E) / Fy)) / h),
        stocky: h <= 2.24 * Math.sqrt(E / Fy),
      };
    default:
      return { Aw: ((sec.type === '2L' ? 2 : 1) * sec.d * sec.t) / 100, Cv: cv2(sec.d / sec.t, 1.2), stocky: false };
  }
}

/** Elastic buckling stress and mode, AISC E3 to E5. Lengths are effective lengths in cm; 0 = held. */
function aiscBuckling(sec: SteelSection, E: number, Lx: number, Ly: number, Lz: number, trussLike: boolean): { Fe: number; mode: CompressionMode } {
  const p = sectionProps(sec);
  const euler = (KLr: number) => (Math.PI ** 2 * E) / Math.max(1, KLr) ** 2;
  if (sec.type === 'L') {
    if (trussLike) {
      const s = Lx / sec.rx;
      return { Fe: euler(s <= 80 ? 72 + 0.75 * s : 32 + 1.25 * s), mode: 'angle-e5' };
    }
    return { Fe: euler(Math.max(Lx, Ly) / sec.ry), mode: 'flexural' };
  }
  const fx = euler(Lx / sec.rx);
  const fy = euler(Ly / sec.ry);
  let Fe = Math.min(fx, fy);
  let mode: CompressionMode = 'flexural';
  if (Lz > 0 && (sec.type === 'H' || sec.type === '2L')) {
    const twist = G * p.J + (Math.PI ** 2 * E * p.Cw) / (Lz * Lz);
    let ft: number;
    if (sec.type === 'H') ft = twist / (sec.Ix + sec.Iy);
    else {
      const fz = twist / (sec.A * p.ro * p.ro);
      const H = 1 - (p.xo / p.ro) ** 2;
      const s = fy + fz;
      ft = (s / (2 * H)) * (1 - Math.sqrt(1 - (4 * fy * fz * H) / (s * s)));
    }
    if (ft < Fe) {
      Fe = ft;
      mode = 'torsional';
    }
  }
  return { Fe, mode };
}

/**
 * Member check for one set of forces.
 * H, BOX, PIPE and angles follow AISC 360-22; lip channels, Z purlins and 2C follow AISI S100-16.
 */
export function checkAISC360(
  ctx: MemberCheckContext,
  sec: SteelSection,
  forces: MemberForces,
  grade: SteelGrade,
  method: DesignMethod,
  deflM: number
): AiscCheckResult {
  const Fy = sec.FyOvr || grade.Fy;
  const E = grade.E;
  const isLRFD = method === 'LRFD';
  const cold = isColdFormedShape(sec);
  const props = sectionProps(sec);
  const fac = (f: { phi: number; omega: number }) => (isLRFD ? f.phi : 1 / f.omega);
  const AISC = { phi: 0.9, omega: 1.67 };

  const Lspan = ctx.designSpan ?? ctx.L;
  const isOH = Boolean(ctx.isOverhang);
  const Kx = isOH ? 2.0 : 1.0;
  const Lbx = Lspan * 100; // cm
  const Lby =
    ctx.unbracedLbM !== undefined ? Math.max(0, ctx.unbracedLbM * 100) : ctx.group === 'purlin' ? 0 : Lbx;
  const LbBottom = ctx.lbBottomM !== undefined ? Math.max(0, ctx.lbBottomM * 100) : Lby;

  // 1. Local slenderness, shown in the report
  const root = Math.sqrt(E / Fy);
  const cfFlat = cold ? flats(sec) : undefined;
  const bt = cfFlat ? cfFlat.w / cfFlat.t : slenderness(sec).b;
  let lp: number;
  let lr: number;
  if (cold) [lp, lr] = [0.328 * 1.28 * root, 60];
  else if (sec.type === 'BOX') [lp, lr] = [1.12 * root, 1.4 * root];
  else if (sec.type === 'PIPE') [lp, lr] = [(0.07 * E) / Fy, (0.31 * E) / Fy];
  else if (sec.type === 'H') [lp, lr] = [0.38 * root, 1.0 * root];
  else [lp, lr] = [0.54 * root, 0.91 * root];
  const compact: AiscCheckResult['compact'] = cold
    ? effectiveArea(sec, Fy, E) < 0.995 * sec.A ? 'Slender' : 'Compact'
    : bt <= lp ? 'Compact' : bt <= lr ? 'Non-compact' : 'Slender';

  // 2. Axial strength
  const isComp = forces.Pu < 0;
  const KLx = Kx * Lbx;
  const rWeak = props.rMin;
  const KLrx = KLx / sec.rx;
  const KLry = Lby > 0 ? Lby / rWeak : 0;
  let KLr = Math.max(KLrx, KLry, 1.0);
  const slendLim = isComp ? 200 : 300;
  let Fe: number;
  let Fcr: number;
  let Ae: number;
  let Pn: number;
  let compMode: CompressionMode;
  if (cold) {
    const c = cfCompression(sec, Fy, E, KLx, Lby, LbBottom);
    [Fe, Fcr, Ae, Pn] = [c.Fe, c.Fn, c.Ae, c.Pn];
    compMode = c.distortional ? 'distortional' : c.torsional ? 'torsional' : 'flexural';
  } else {
    const trussLike = ctx.group === 'vt' || ctx.group === 'dg' || ctx.group === 'strut' || ctx.group === 'king';
    const c = aiscBuckling(sec, E, KLx, Lby, LbBottom, trussLike);
    Fe = c.Fe;
    compMode = c.mode;
    Fcr = columnStress(Fy, Fe);
    Ae = aiscEffectiveArea(sec, Fy, E, Fcr);
    Pn = Fcr * Ae;
    // E5 replaces L/r by an effective slenderness that includes the end eccentricity
    if (isComp && compMode === 'angle-e5') KLr = Math.PI * Math.sqrt(E / Fe);
  }
  const slendPass = KLr <= slendLim;
  const phiP = isComp && cold ? fac(AISI_FACTORS.C) : fac(AISC);
  const Pc = isComp ? phiP * Pn : phiP * Fy * sec.A;

  // 3. Strong-axis flexure: moments that compress the top and the bottom flange have their own unbraced lengths
  const phiB = fac(AISC);
  const directed = forces.Mpos !== undefined && forces.Mneg !== undefined;
  const strength = (Lb: number, Cb: number, bottom: boolean): { Mn: number; limit: FlexureLimit } => {
    if (!cold) return aiscFlexure(sec, Fy, E, Lb, Cb, bottom || !directed);
    const R = bottom && ctx.group === 'purlin' && ctx.upliftByR ? upliftR(sec) : undefined;
    const f = cfFlexure(sec, Fy, E, Lb, Cb, Lbx || Infinity, R);
    return { Mn: f.Mn, limit: f.mode };
  };
  const cases = directed
    ? [
        { M: forces.Mpos!, Lb: Lby, Cb: forces.CbPos ?? 1, bottom: false },
        { M: forces.Mneg!, Lb: LbBottom, Cb: forces.CbNeg ?? 1, bottom: true },
      ].filter((c, i, all) => c.M > 1e-9 || (i === 0 && all[1].M <= 1e-9))
    : [{ M: Math.abs(forces.Mux), Lb: Lby, Cb: 1, bottom: false }];
  const flex = cases
    .map((c) => {
      const s = strength(c.Lb, isOH ? 1 : c.Cb, c.bottom);
      const Mcx = (phiB * s.Mn) / 100;
      return { ...c, ...s, Mcx, r: c.M / Mcx };
    })
    .reduce((a, b) => (b.r > a.r ? b : a));
  const Mpx = Fy * sec.Zx;
  const MnLTBReduction = flex.Mn / Mpx;
  const Mcx = flex.Mcx;
  const Mny = cold ? Fy * effectiveSy(sec, Fy, E) : weakAxis(sec, Fy, E, flex.Mn);
  const Mcy = (phiB * Mny) / 100;

  // 4. Shear, and web crippling where a purlin bears on its rafter
  let phiV: number;
  let Aw: number;
  let Cv: number;
  if (cold) {
    const v = cfShear(sec, Fy, E);
    phiV = fac(AISI_FACTORS.V);
    Aw = v.Aw;
    Cv = v.Vn / (0.6 * Fy * v.Aw);
  } else {
    const v = aiscShear(sec, Fy, E);
    phiV = v.stocky ? (isLRFD ? 1 : 1 / 1.5) : fac(AISC);
    [Aw, Cv] = [v.Aw, v.Cv];
  }
  const Vc = phiV * 0.6 * Fy * Aw * Cv;
  const V = Math.abs(forces.Vu);
  const rW =
    cold && ctx.group === 'purlin' && !forces.uplift
      ? V / (fac(AISI_FACTORS.W) * cfWebCrippling(sec, Fy, PURLIN_BEARING))
      : 0;

  // 5. Combined forces: AISC H1-1, or the linear sum of AISI S100 H1
  const rP = Math.abs(forces.Pu) / Pc;
  const rMx = flex.r;
  const rMy = Math.abs(forces.Muy) / Mcy;
  const rV = V / Vc;
  const inter: AiscCheckResult['inter'] = cold ? 'AISI H1' : rP >= 0.2 ? 'H1-1a' : 'H1-1b';
  const dcInt =
    inter === 'AISI H1' ? rP + rMx + rMy : inter === 'H1-1a' ? rP + (8 / 9) * (rMx + rMy) : rP / 2 + rMx + rMy;
  // Bending with shear in an unstiffened cold-formed web (S100 H2); a simple-span purlin has its peaks apart
  const rMV = cold && ctx.group !== 'purlin' ? Math.hypot(rMx, rV) : 0;
  const dc = Math.max(dcInt, rV, rW, rMV);

  // 6. Service deflection
  const deflLimitRatio = ctx.deflRatio ?? (ctx.group === 'purlin' ? 180 : isOH ? 120 : 240);
  const deflSpanM = ctx.deflSpanM ?? Lspan;
  const deflAllowCm = (deflSpanM * 100) / deflLimitRatio;
  const deflCm = Math.max(0, deflM || 0) * 100;
  const deflPass = deflCm <= deflAllowCm;

  let why: [string, string] = ['ผ่านเกณฑ์', 'All checks pass'];
  if (dc > 1.0) {
    const m = Math.max(rP, rMx, rMy, rV, rW);
    if (m === rW) {
      why = ['เอวแปยุบที่จุดรองรับ (Web crippling) ให้ยึดเอวแปกับแผ่นประกับ (cleat) หรือเพิ่มความหนา', 'Web crippling at the support: fix the web to a cleat or use a thicker purlin'];
    } else if (m === rMx) {
      why =
        flex.bottom && flex.limit.startsWith('ltb')
          ? ctx.group === 'purlin'
            ? ['ลมยกทำให้ปีกล่างของแปโก่งด้านข้าง (LTB) ให้เพิ่มแถว sag rod หรือเพิ่มหน้าตัดแป', 'Bottom flange of the purlin buckles sideways in uplift: add sag rods or use a larger purlin']
            : ['ปีกล่างรับแรงอัดและโก่งด้านข้าง (LTB) ให้เพิ่มค้ำยันปีกล่างหรือเพิ่มหน้าตัด', 'Bottom flange in compression buckles sideways: brace it or use a larger section']
          : MnLTBReduction < 0.95
          ? ['โมเมนต์ดัดเกินกำลัง (มีผล LTB/Local Buckling) — เพิ่มค้ำยันด้านข้างหรือเพิ่มหน้าตัด', 'Bending exceeds the strength reduced by buckling: add lateral bracing or use a larger section']
          : ['โมเมนต์ดัดแกนหลัก (Mx/Mcx) เกินกำลัง — เพิ่มความลึกหน้าตัด', 'Strong-axis bending exceeds the strength: use a deeper section'];
    } else if (m === rP) {
      why = isComp
        ? ['แรงอัด/โก่งเดาะ (P/Pc) เกินกำลัง — เพิ่มค่า r หรือลดระยะพาด', 'Compression exceeds the buckling strength: use a larger r or a shorter length']
        : ['แรงดึง (P/Pc) เกินกำลัง — เพิ่มพื้นที่ A', 'Tension exceeds the strength: use a larger area'];
    } else if (m === rMy) {
      why =
        ctx.group === 'purlin'
          ? ['โมเมนต์ดัดแกนรองของแป (My/Mcy) เกินกำลัง ให้เพิ่มแถว sag rod หรือเพิ่มความกว้างหน้าตัด', 'Weak-axis bending of the purlin exceeds the strength: add sag rods or use a wider section']
          : ['โมเมนต์ดัดแกนรอง (My/Mcy) เกินกำลัง — เพิ่มความกว้างหน้าตัด', 'Weak-axis bending exceeds the strength: use a wider section'];
    } else {
      why = ['แรงเฉือน (V/Vc) เกินกำลัง — เพิ่มความหนาเอว', 'Shear exceeds the strength: use a thicker web'];
    }
  } else if (!slendPass) {
    why = [`ความชะลูด KL/r = ${KLr.toFixed(0)} เกินขีดจำกัด ${slendLim}`, `Slenderness KL/r = ${KLr.toFixed(0)} exceeds ${slendLim}`];
  } else if (!deflPass) {
    why = [`การแอ่นตัวเกิน L/${deflLimitRatio}`, `Deflection exceeds L/${deflLimitRatio}`];
  }

  return {
    code: cold ? 'AISI' : 'AISC',
    phiP, phiB, phiV,
    Fy, E, Kx, Lbx, Lby, Lspan, deflSpanM,
    compact, bt, lp, lr,
    KLrx, KLry, KLr,
    Fe, Fcr, Ae, compMode,
    Pc, Mcx, Mcy, Mny: Mny / 100, Lz: LbBottom, rMV,
    stemComp: flex.bottom || !directed,
    Mnx: flex.Mn / 100,
    Lb: flex.Lb,
    Cb: isOH ? 1 : flex.Cb,
    flexLimit: flex.limit,
    bottomFlange: flex.bottom,
    MnLTBReduction,
    Vc, Aw, Cv, rW, inter,
    isComp, rP, rMx, rMy, rV, dcInt, dc,
    deflCm, deflAllowCm, deflLimitRatio, deflPass,
    pass: dc <= 1.0 && slendPass,
    reason: why[0],
    reasonEn: why[1],
  };
}
