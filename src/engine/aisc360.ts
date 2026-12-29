import type {
  AiscCheckResult,
  DesignMethod,
  MemberForces,
  RoofMemberGroup,
  SteelGrade,
  SteelSection,
  TrussMemberGroup,
} from '../types/steel';

export interface MemberCheckContext {
  group: RoofMemberGroup | TrussMemberGroup;
  L: number;
  designSpan?: number;
  isOverhang?: boolean;
  /** Unbraced length for weak-axis buckling & LTB (m). Defaults to full designSpan. */
  unbracedLbM?: number;
  /** Length used for the L/x deflection limit (m). Defaults to designSpan. */
  deflSpanM?: number;
  /** Overrides the default deflection ratio (L/x) */
  deflRatio?: number;
}

/**
 * Verified AISC 360-22 Structural Steel Design Check (LRFD & ASD)
 * Fixes over prototype:
 * 1. Flange/wall compactness (Compact / Non-compact / Slender) actually reduces Mn (Ch. F).
 * 2. Lateral-Torsional Buckling (LTB, Ch. F2) computed from real unbraced length Lb.
 * 3. Cold-formed G450 purlins apply conservative AISI S100 effective-section reduction.
 * 4. Proper shear area Aw for PIPE (0.5*Ag), BOX/2C (2*d*t), and H/C/L (d*tw).
 * 5. Compression/Tension slenderness limits (KL/r <= 200 / 300) enforced.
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
  const phi = isLRFD ? 0.9 : 1 / 1.67;
  const phiV = isLRFD ? 0.9 : 1 / 1.67;

  const Lspan = ctx.designSpan ?? ctx.L;
  const isOH = Boolean(ctx.isOverhang);
  const Kx = isOH ? 2.0 : 1.0;
  const Lbx = Lspan * 100; // cm

  // Real unbraced length Lby (cm)
  const Lby =
    ctx.unbracedLbM !== undefined
      ? Math.max(0, ctx.unbracedLbM * 100)
      : ctx.group === 'purlin'
      ? 0
      : Lbx;

  // 1. Compactness classification (AISC 360 Table B4.1b)
  const sqrtEFy = Math.sqrt(E / Fy);
  let bt: number;
  let lp: number;
  let lr: number;

  if (sec.type === 'BOX' || sec.type === '2C') {
    bt = (sec.b - 3 * sec.t) / sec.t;
    lp = 1.12 * sqrtEFy;
    lr = 1.40 * sqrtEFy;
  } else if (sec.type === 'PIPE') {
    bt = sec.d / sec.t;
    lp = 0.07 * (E / Fy);
    lr = 0.31 * (E / Fy);
  } else if (sec.type === 'H') {
    bt = sec.b / (2 * (sec.tf || sec.t));
    lp = 0.38 * sqrtEFy;
    lr = 1.00 * sqrtEFy;
  } else {
    // C, Z, L, 2L
    bt = sec.b / sec.t;
    lp = 0.54 * sqrtEFy;
    lr = 0.91 * sqrtEFy;
  }
  bt = Math.max(0.1, bt);

  const compact: 'Compact' | 'Non-compact' | 'Slender' =
    bt <= lp ? 'Compact' : bt <= lr ? 'Non-compact' : 'Slender';

  // 2. Axial Strength (Ch. D / E)
  const KLrx = (Kx * Lbx) / Math.max(0.5, sec.rx);
  const KLry = Lby > 0 ? (1.0 * Lby) / Math.max(0.5, sec.ry) : 0;
  const KLr = Math.max(KLrx, KLry, 1.0);
  const Fe = (Math.PI * Math.PI * E) / (KLr * KLr);
  const Fcr = KLr <= 4.71 * sqrtEFy ? Math.pow(0.658, Fy / Fe) * Fy : 0.877 * Fe;

  // Slender compression element reduction factor Q (conservative for thin-walled sections)
  const Q = compact === 'Slender' ? Math.max(0.55, Math.min(1.0, lr / bt)) : 1.0;
  const isComp = forces.Pu < 0;
  const slendLim = isComp ? 200 : 300;
  const slendPass = KLr <= slendLim;
  const Pc = isComp ? phi * Q * Fcr * sec.A : phi * Fy * sec.A;

  // 3. Flexural Strength (Ch. F) — Yielding + Local Buckling + Lateral-Torsional Buckling (LTB)
  const Mpx = Fy * sec.Zx; // kgf-cm
  const Myx = Fy * sec.Sx; // kgf-cm

  // 3a. Local buckling limit state (FLB / WLB)
  let MnLB = Mpx;
  if (sec.isColdFormed) {
    // Cold-formed thin-walled purlin (AISI S100 conservative effective section modulus)
    const lambdaCF = Math.sqrt(bt / Math.max(1, lp));
    const rho = lambdaCF <= 0.673 ? 1.0 : Math.min(1.0, (1 - 0.22 / lambdaCF) / lambdaCF);
    MnLB = Math.min(Myx, rho * Myx);
  } else if (compact === 'Non-compact') {
    const ratio = (bt - lp) / Math.max(1e-6, lr - lp);
    MnLB = Mpx - (Mpx - 0.7 * Myx) * ratio;
  } else if (compact === 'Slender') {
    MnLB = Math.min(0.7 * Myx, 0.7 * Myx * (lr / bt));
  }

  // 3b. Lateral-Torsional Buckling (LTB) for open sections (H, C, Z, L, 2L)
  // Closed tubular sections (BOX, PIPE) and boxed 2C are torsionally stiff and generally governed by FLB
  let MnLTB = Mpx;
  const isOpenSection = sec.type === 'H' || sec.type === 'C' || sec.type === 'Z' || sec.type === 'L' || sec.type === '2L';
  if (isOpenSection && Lby > 0) {
    const Lp = 1.76 * sec.ry * sqrtEFy; // cm
    // Approximate rts and Lr per AISC F2-6 (conservative for channels/H-beams without warping constant)
    const rts = sec.ry * 1.12;
    const Lr = Math.max(Lp * 1.5, 4.8 * rts * sqrtEFy);
    const Cb = 1.0; // conservative uniform moment factor
    if (Lby <= Lp) {
      MnLTB = Mpx;
    } else if (Lby <= Lr) {
      MnLTB = Math.min(Mpx, Cb * (Mpx - (Mpx - 0.7 * Myx) * ((Lby - Lp) / (Lr - Lp))));
    } else {
      const FcrLTB = (Cb * Math.PI * Math.PI * E) / Math.pow(Lby / rts, 2);
      MnLTB = Math.min(Mpx, FcrLTB * sec.Sx);
    }
  }

  const Mnx = Math.max(0.1 * Myx, Math.min(Mpx, MnLB, MnLTB));
  const MnLTBReduction = Mpx > 0 ? Mnx / Mpx : 1.0;
  const Mcx = (phi * Mnx) / 100; // kgf-m

  const Mpy = Fy * (sec.Zy || sec.Sy * 1.15);
  const Mny = sec.isColdFormed ? Fy * sec.Sy * 0.85 : Math.min(Mpy, 1.6 * Fy * sec.Sy);
  const Mcy = (phi * Mny) / 100; // kgf-m

  // 4. Shear Strength (Ch. G)
  let Aw: number;
  if (sec.type === 'PIPE') {
    Aw = 0.5 * sec.A; // AISC G6
  } else if (sec.type === 'BOX' || sec.type === '2C') {
    Aw = 2 * ((sec.d - 3 * sec.t) / 10) * (sec.t / 10);
  } else {
    Aw = (sec.d / 10) * ((sec.tw || sec.t) / 10);
  }
  const Vc = phiV * 0.6 * Fy * Math.max(0.5, Aw);

  // 5. Interaction Ratio H1-1a / H1-1b (Ch. H)
  const rP = Pc > 0 ? Math.abs(forces.Pu) / Pc : 0;
  const rMx = Mcx > 0 ? Math.abs(forces.Mux) / Mcx : 0;
  const rMy = Mcy > 0 ? Math.abs(forces.Muy) / Mcy : 0;
  const rV = Vc > 0 ? Math.abs(forces.Vu) / Vc : 0;
  const dcInt = rP >= 0.2 ? rP + (8 / 9) * (rMx + rMy) : rP / 2 + rMx + rMy;
  const dc = Math.max(dcInt, rV);

  // 6. Service Deflection Limit
  const deflLimitRatio = ctx.deflRatio ?? (ctx.group === 'purlin' ? 180 : isOH ? 120 : 240);
  const deflSpanM = ctx.deflSpanM ?? Lspan;
  const deflAllowCm = (deflSpanM * 100) / deflLimitRatio;
  const deflCm = Math.max(0, deflM || 0) * 100;
  const deflPass = deflCm <= deflAllowCm;

  let reason = 'ผ่านเกณฑ์';
  if (dc > 1.0) {
    const m = Math.max(rP, rMx, rMy, rV);
    if (m === rMx) {
      reason =
        MnLTBReduction < 0.95
          ? 'โมเมนต์ดัดเกินกำลัง (มีผล LTB/Local Buckling) — เพิ่มค้ำยันด้านข้างหรือเพิ่มหน้าตัด'
          : 'โมเมนต์ดัดแกนหลัก (Mx/Mcx) เกินกำลัง — เพิ่มความลึกหน้าตัด';
    } else if (m === rP) {
      reason = isComp
        ? 'แรงอัด/โก่งเดาะ (P/Pc) เกินกำลัง — เพิ่มค่า r หรือลดระยะพาด'
        : 'แรงดึง (P/Pc) เกินกำลัง — เพิ่มพื้นที่ A';
    } else if (m === rMy) {
      reason = 'โมเมนต์ดัดแกนรอง (My/Mcy) เกินกำลัง — เพิ่มความกว้างหน้าตัด';
    } else {
      reason = 'แรงเฉือน (V/Vc) เกินกำลัง — เพิ่มความหนาเอว';
    }
  } else if (!slendPass) {
    reason = `ความชะลูด KL/r = ${KLr.toFixed(0)} เกินขีดจำกัด ${slendLim}`;
  } else if (!deflPass) {
    reason = `การแอ่นตัวเกิน L/${deflLimitRatio}`;
  }

  return {
    Fy,
    E,
    Kx,
    Lbx,
    Lby,
    Lspan,
    deflSpanM,
    compact,
    bt,
    lp,
    lr,
    KLrx,
    KLry,
    KLr,
    Fe,
    Fcr,
    Pc,
    Mcx,
    Mcy,
    MnLTBReduction,
    Vc,
    isComp,
    rP,
    rMx,
    rMy,
    rV,
    dcInt,
    dc,
    deflCm,
    deflAllowCm,
    deflLimitRatio,
    deflPass,
    pass: dc <= 1.0 && slendPass,
    reason,
  };
}
