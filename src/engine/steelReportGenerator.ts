import type { RoofModel } from './fem3dSolver';
import { getLoadWarnings } from './loadLimits';
import { KATEX_PRINT_CSS_LINK, tex } from './mathTex';
import type { RoofReactionsV1 } from '../types/roofReactions';
import { DEFAULT_SUPPORT_K, SUPPORT_TYPE_LABEL } from './roofSupports';
import type {
  AiscCheckResult,
  DesignMethod,
  LoadCombination,
  RoofAnalysisResult,
  RoofElementResult,
  RoofMemberGroup,
  SteelSection,
  SupportType,
  TrussAnalysisResult,
  TrussMemberGroup,
  TrussMemberResult,
  TrussModel,
} from '../types/steel';
import { APP_VERSION } from '../version';

const ROOF_GROUP_LABELS: Record<RoofMemberGroup, { th: string; en: string }> = {
  purlin: { th: 'แปหลังคา (Purlin)', en: 'Roof Purlin' },
  rafter: { th: 'จันทัน / จันทันตัด (Rafter / Jack Rafter)', en: 'Common & Jack Rafter' },
  hip: { th: 'ตะเฆ้สัน (Hip Rafter)', en: 'Hip Rafter' },
  valley: { th: 'ตะเฆ้ราง (Valley Rafter)', en: 'Valley Rafter' },
  ridge: { th: 'อกไก่ (Ridge Beam)', en: 'Ridge Beam' },
  eave: { th: 'อะเส / คานรัดรอบ (Eave & Tie Beam)', en: 'Eave & Tie Beam' },
  king: { th: 'เสาดั้ง (King Post)', en: 'King Post' },
  strut: { th: 'ค้ำยันทแยง (Diagonal Strut)', en: 'Diagonal Strut' },
};

const TRUSS_GROUP_LABELS: Record<TrussMemberGroup, { th: string; en: string }> = {
  tc: { th: 'คอร์ดบน (Top Chord)', en: 'Top Chord' },
  bc: { th: 'คอร์ดล่าง (Bottom Chord)', en: 'Bottom Chord' },
  vt: { th: 'ชิ้นส่วนแนวดิ่ง (Vertical Web)', en: 'Vertical Web' },
  dg: { th: 'ชิ้นส่วนแนวทแยง (Diagonal Web)', en: 'Diagonal Web' },
};

function badge(pass: boolean, okText = 'PASS', ngText = 'FAIL'): string {
  return pass
    ? `<span class="calc-badge-ok">${okText}</span>`
    : `<span class="calc-badge-ng">${ngText}</span>`;
}

/** Every value placed in the report HTML goes through this, numbers included: inputs can come from imported files. */
function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A failing member represents its group even when a passing member has a higher D/C. */
function pickWorst<T extends { pass: boolean; dc: number }>(items: T[]): T {
  return items.reduce((w, e) => ((!e.pass && w.pass) || (e.pass === w.pass && e.dc > w.dc) ? e : w), items[0]);
}

interface GoverningMemberCardInput {
  groupTitle: string;
  memberId: string;
  memberCount: number;
  sec: SteelSection;
  method: DesignMethod;
  govCombo: LoadCombination;
  L_m: number;
  Pu: number;
  Mux: number;
  Muy: number;
  Vu: number;
  chk: AiscCheckResult;
  passAll: boolean;
}

/**
 * Generates a full step-by-step AISC 360-22 (and AISI S100 for G450 cold-formed)
 * calculation sheet block with full LaTeX equation substitution for a governing member.
 */
function buildGoverningMemberCalcHTML(m: GoverningMemberCardInput): string {
  const { sec, chk, method, govCombo } = m;
  const isLRFD = method === 'LRFD';
  const phiT = isLRFD ? 0.9 : 1 / 1.67;
  const phiC = isLRFD ? 0.9 : 1 / 1.67;
  const phiB = isLRFD ? 0.9 : 1 / 1.67;
  const phiV = isLRFD ? 0.9 : 1 / 1.67;
  const facSym = isLRFD ? '\\phi' : '1/\\Omega';
  const capPrefix = isLRFD ? '\\phi' : '1/\\Omega\\,';

  const Fy = chk.Fy;
  const E = chk.E;
  const absP = Math.abs(m.Pu);
  const absMx = Math.abs(m.Mux);
  const absMy = Math.abs(m.Muy);
  const absV = Math.abs(m.Vu);

  const L_cm = m.L_m * 100;
  const rMin = Math.min(sec.rx, sec.ry);
  const Mp_kgm = (Fy * sec.Zx) / 100;
  const Mn_kgm = Mp_kgm * chk.MnLTBReduction;

  // Determine shear area Aw matching aisc360.ts
  let Aw_cm2 = 0;
  let awFormula = '';
  if (sec.type === 'H') {
    const tw = sec.tw || sec.t;
    Aw_cm2 = (sec.d * tw) / 100;
    awFormula = `d \\cdot t_w = ${(sec.d / 10).toFixed(2)} \\times ${(tw / 10).toFixed(2)} = ${Aw_cm2.toFixed(2)}\\text{ cm}^2`;
  } else if (sec.type === 'BOX' || sec.type === '2C') {
    Aw_cm2 = (2 * sec.d * sec.t) / 100;
    awFormula = `2 d t = 2 \\times ${(sec.d / 10).toFixed(2)} \\times ${(sec.t / 10).toFixed(2)} = ${Aw_cm2.toFixed(2)}\\text{ cm}^2`;
  } else if (sec.type === 'PIPE') {
    Aw_cm2 = 0.5 * sec.A;
    awFormula = `0.5 A_g = 0.5 \\times ${sec.A.toFixed(2)} = ${Aw_cm2.toFixed(2)}\\text{ cm}^2\\;\\text{(AISC G6)}`;
  } else {
    Aw_cm2 = (sec.d * sec.t) / 100;
    awFormula = `d \\cdot t = ${(sec.d / 10).toFixed(2)} \\times ${(sec.t / 10).toFixed(2)} = ${Aw_cm2.toFixed(2)}\\text{ cm}^2`;
  }

  const limKLr = 4.71 * Math.sqrt(E / Fy);
  const isInelastic = chk.KLr <= limKLr;

  // Axial step equations
  const axialEqHTML = chk.isComp
    ? `
      <div class="calc-eq-line">${tex(`\\frac{KL}{r} = \\max\\!\\left(\\frac{${chk.Kx.toFixed(2)} \\times ${chk.Lbx.toFixed(0)}}{${sec.rx.toFixed(2)}},\\;\\frac{${chk.Kx.toFixed(2)} \\times ${chk.Lby.toFixed(0)}}{${sec.ry.toFixed(2)}}\\right) = ${chk.KLr.toFixed(1)} \\quad (\\text{Limit } 4.71\\sqrt{E/F_y} = ${limKLr.toFixed(1)})`)}</div>
      <div class="calc-eq-line">${tex(`F_e = \\frac{\\pi^2 E}{(KL/r)^2} = \\frac{\\pi^2 \\times ${E.toLocaleString()}}{${Math.max(1, chk.KLr).toFixed(1)}^2} = ${chk.Fe.toFixed(0)}\\text{ ksc}`)}</div>
      <div class="calc-eq-line">${
        isInelastic
          ? tex(`F_{cr} = \\left(0.658^{F_y / F_e}\\right) F_y = \\left(0.658^{${Fy}/${chk.Fe.toFixed(0)}}\\right)(${Fy}) = ${chk.Fcr.toFixed(1)}\\text{ ksc} \\quad \\text{(AISC Eq. E3-2)}`)
          : tex(`F_{cr} = 0.877 F_e = 0.877 \\times ${chk.Fe.toFixed(0)} = ${chk.Fcr.toFixed(1)}\\text{ ksc} \\quad \\text{(AISC Eq. E3-3)}`)
      }</div>
      <div class="calc-eq-line">${tex(`${capPrefix}P_n = ${phiC.toFixed(2)} \\times F_{cr} A_g = ${phiC.toFixed(2)} \\times ${chk.Fcr.toFixed(1)} \\times ${sec.A.toFixed(2)} = \\mathbf{${chk.Pc.toFixed(0)}\\text{ kgf}} \\implies \\frac{P_r}{P_c} = \\frac{${absP.toFixed(0)}}{${chk.Pc.toFixed(0)}} = ${chk.rP.toFixed(3)}`)}</div>
    `
    : `
      <div class="calc-eq-line">${tex(`${capPrefix}P_n = ${phiT.toFixed(2)} F_y A_g = ${phiT.toFixed(2)} \\times ${Fy} \\times ${sec.A.toFixed(2)} = \\mathbf{${chk.Pc.toFixed(0)}\\text{ kgf}} \\quad \\text{(AISC Eq. D2-1)}`)}</div>
      <div class="calc-eq-line">${tex(`\\frac{P_r}{P_c} = \\frac{${absP.toFixed(0)}}{${chk.Pc.toFixed(0)}} = ${chk.rP.toFixed(3)} \\quad (\\text{Tension member})`)}</div>
    `;

  // Flexural step equations
  const flexEqHTML = `
    <div class="calc-eq-line">${tex(`M_{px} = \\frac{F_y Z_x}{100} = \\frac{${Fy} \\times ${sec.Zx.toFixed(2)}}{100} = ${Mp_kgm.toFixed(1)}\\text{ kg-m},\\quad L_b = ${(chk.Lby / 100).toFixed(2)}\\text{ m}`)}</div>
    <div class="calc-eq-line">${tex(`\\frac{M_{nx}}{M_{px}} = ${chk.MnLTBReduction.toFixed(3)} \\;\\text{(${sec.isColdFormed ? 'AISI S100 Cold-Formed Effective Section' : chk.MnLTBReduction < 0.999 ? 'AISC Ch. F LTB / Local Buckling Reduction' : 'Full Plastic Moment / Braced'})} \\implies M_{nx} = ${Mn_kgm.toFixed(1)}\\text{ kg-m}`)}</div>
    <div class="calc-eq-line">${tex(`${capPrefix}M_{nx} = ${phiB.toFixed(2)} \\times ${Mn_kgm.toFixed(1)} = \\mathbf{${chk.Mcx.toFixed(1)}\\text{ kg-m}},\\quad ${capPrefix}M_{ny} = \\mathbf{${chk.Mcy.toFixed(1)}\\text{ kg-m}}`)}</div>
    <div class="calc-eq-line">${tex(`\\frac{M_{rx}}{M_{cx}} = \\frac{${absMx.toFixed(1)}}{${chk.Mcx.toFixed(1)}} = ${chk.rMx.toFixed(3)},\\quad \\frac{M_{ry}}{M_{cy}} = \\frac{${absMy.toFixed(1)}}{${chk.Mcy.toFixed(1)}} = ${chk.rMy.toFixed(3)}`)}</div>
  `;

  // Shear step equations
  const shearEqHTML = `
    <div class="calc-eq-line">${tex(`A_w = ${awFormula},\\quad ${capPrefix}V_n = ${phiV.toFixed(2)} \\times 0.6 F_y A_w = ${phiV.toFixed(2)} \\times 0.6 \\times ${Fy} \\times ${Aw_cm2.toFixed(2)} = \\mathbf{${chk.Vc.toFixed(0)}\\text{ kgf}}`)}</div>
    <div class="calc-eq-line">${tex(`\\frac{V_r}{V_c} = \\frac{${absV.toFixed(0)}}{${chk.Vc.toFixed(0)}} = ${chk.rV.toFixed(3)} \\le 1.00`)} ${badge(chk.rV <= 1.0, 'OK', 'NG')}</div>
  `;

  // Interaction H1-1a / H1-1b
  const useH1a = chk.rP >= 0.2;
  const interEqHTML = useH1a
    ? `
      <div class="calc-eq-line">${tex(`\\text{Since } \\frac{P_r}{P_c} = ${chk.rP.toFixed(3)} \\ge 0.20 \\implies \\text{Use AISC Eq. H1-1a:}`)}</div>
      <div class="calc-eq-line">${tex(`\\text{D/C} = \\frac{P_r}{P_c} + \\frac{8}{9}\\left(\\frac{M_{rx}}{M_{cx}} + \\frac{M_{ry}}{M_{cy}}\\right) = ${chk.rP.toFixed(3)} + \\frac{8}{9}\\left(${chk.rMx.toFixed(3)} + ${chk.rMy.toFixed(3)}\\right) = \\mathbf{${chk.dcInt.toFixed(3)}} ${chk.dcInt <= 1.0 ? '\\le' : '>'} 1.00`)} ${badge(chk.dcInt <= 1.0)}</div>
    `
    : `
      <div class="calc-eq-line">${tex(`\\text{Since } \\frac{P_r}{P_c} = ${chk.rP.toFixed(3)} < 0.20 \\implies \\text{Use AISC Eq. H1-1b:}`)}</div>
      <div class="calc-eq-line">${tex(`\\text{D/C} = \\frac{P_r}{2 P_c} + \\left(\\frac{M_{rx}}{M_{cx}} + \\frac{M_{ry}}{M_{cy}}\\right) = \\frac{${chk.rP.toFixed(3)}}{2} + (${chk.rMx.toFixed(3)} + ${chk.rMy.toFixed(3)}) = \\mathbf{${chk.dcInt.toFixed(3)}} ${chk.dcInt <= 1.0 ? '\\le' : '>'} 1.00`)} ${badge(chk.dcInt <= 1.0)}</div>
    `;

  // Deflection check
  const deflEqHTML = `
    <div class="calc-eq-line">${tex(`\\Delta_{\\text{SLS}} = ${chk.deflCm.toFixed(2)}\\text{ cm} ${chk.deflPass ? '\\le' : '>'} \\Delta_{\\text{allow}} = \\frac{L}{${chk.deflLimitRatio}} = \\frac{${(chk.deflSpanM * 100).toFixed(0)}}{${chk.deflLimitRatio}} = ${chk.deflAllowCm.toFixed(2)}\\text{ cm}`)} ${badge(chk.deflPass, 'DEFLECTION OK', 'DEFLECTION NG')}</div>
  `;

  return `
    <div class="calc-member-card">
      <div class="calc-member-head">
        <div>
          <span class="calc-member-title">${esc(m.groupTitle)} — ชิ้นส่วนวิกฤต <strong>${esc(m.memberId)}</strong></span>
          <span class="calc-member-sub"> (${m.memberCount} ชิ้นในกลุ่ม · หน้าตัด <strong>${esc(sec.name)}</strong> · ${esc(govCombo.id)}: ${esc(govCombo.name)})</span>
        </div>
        ${badge(m.passAll, `PASS · D/C ${chk.dc.toFixed(2)}`, `FAIL · D/C ${chk.dc.toFixed(2)}`)}
      </div>

      <div class="calc-props-strip">
        ${tex(`A = ${sec.A.toFixed(2)}\\text{ cm}^2`)},
        ${tex(`I_x = ${sec.Ix.toFixed(1)}\\text{ cm}^4`)},
        ${tex(`Z_x = ${sec.Zx.toFixed(1)}\\text{ cm}^3`)},
        ${tex(`r_{\\min} = ${rMin.toFixed(2)}\\text{ cm}`)},
        ${tex(`w = ${sec.w.toFixed(2)}\\text{ kg/m}`)},
        ${tex(`F_y = ${Fy}\\text{ ksc}`)},
        ${tex(`L_{\\text{seg}} = ${L_cm.toFixed(0)}\\text{ cm}`)}
        &nbsp;|&nbsp;
        ${tex(`P_u = ${m.Pu.toFixed(0)}\\text{ kgf}`)},
        ${tex(`M_{ux} = ${m.Mux.toFixed(1)}\\text{ kg-m}`)},
        ${tex(`V_u = ${m.Vu.toFixed(0)}\\text{ kgf}`)}
      </div>

      <div class="calc-step">
        <div class="calc-step-label">1) ความชะลูดหน้าตัด (Section Compactness — AISC Table B4.1${sec.isColdFormed ? ' / AISI S100' : ''})</div>
        <div class="calc-eq-line">${tex(`\\lambda = \\frac{b}{t} = ${chk.bt.toFixed(1)},\\quad \\lambda_p = ${chk.lp.toFixed(1)},\\quad \\lambda_r = ${chk.lr.toFixed(1)} \\implies \\textbf{${chk.compact}}`)}</div>
      </div>

      <div class="calc-step">
        <div class="calc-step-label">2) กำลังรับแรงตามแนวแกน (Axial Capacity — AISC ${chk.isComp ? 'Ch. E Compression' : 'Ch. D Tension'}, ${tex(`${facSym} = ${phiC.toFixed(2)}`)})</div>
        ${axialEqHTML}
      </div>

      <div class="calc-step">
        <div class="calc-step-label">3) กำลังรับโมเมนต์ดัดรวม LTB &amp; Local Buckling (Flexural Strength — AISC Ch. F)</div>
        ${flexEqHTML}
      </div>

      <div class="calc-step">
        <div class="calc-step-label">4) กำลังรับแรงเฉือน (Shear Strength — AISC Ch. G)</div>
        ${shearEqHTML}
      </div>

      <div class="calc-step">
        <div class="calc-step-label">5) ตรวจสอบแรงร่วม (Combined Force Interaction — AISC Ch. H) &amp; การแอ่นตัวใช้งาน (SLS)</div>
        ${interEqHTML}
        ${deflEqHTML}
      </div>
    </div>
  `;
}

export function buildSteelFullCalcReportHTML(params: {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  exchange: RoofReactionsV1;
  detailed: boolean;
}): string {
  const { mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed } = params;
  const isRoof = mode === 'roof' && Boolean(roofModel && roofResult);

  const todayTh = new Date().toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const inp = isRoof ? roofModel!.inp : trussModel!.inp;
  const grade = isRoof ? roofResult!.grade : trussResult!.grade;
  const combos = isRoof ? roofResult!.combos : trussResult!.combos;
  const stability = isRoof ? roofResult!.stability : trussResult!.stability;
  const maxDC = isRoof ? roofResult!.maxDC : trussResult!.maxDC;
  const allPass = isRoof ? roofResult!.allPass : trussResult!.allPass;
  const failCount = isRoof
    ? roofResult!.elemResults.filter((e) => !e.pass).length
    : trussResult!.memberResults.filter((m) => !m.pass).length;
  const failNotes = [
    ...stability.warnings,
    ...(failCount > 0 ? [`ไม่ผ่าน ${failCount} ชิ้น (กำลัง ความชะลูด หรือการแอ่นตัว)`] : []),
    ...(!isRoof && !trussResult!.deflPass ? ['โครงถักแอ่นตัวเกินเกณฑ์'] : []),
  ];
  const failNote = failNotes.length ? ` <strong>${esc(failNotes.join(' · '))}</strong>` : '';
  const slopeDeg = isRoof ? roofModel!.inp.slopeDeg : Math.atan((trussModel!.inp.rise) / Math.max(0.5, trussModel!.inp.span / 2)) * (180 / Math.PI);
  const cosS = Math.cos((slopeDeg * Math.PI) / 180);

  // Group summary + governing member cards
  const groupSummaryRows: string[] = [];
  const detailedMemberCards: string[] = [];

  if (isRoof && roofModel && roofResult) {
    const orderedGroups: RoofMemberGroup[] = ['purlin', 'rafter', 'hip', 'valley', 'ridge', 'eave', 'king', 'strut'];
    for (const grp of orderedGroups) {
      const items = roofResult.elemResults.filter((e) => e.group === grp);
      if (items.length === 0) continue;
      const worst: RoofElementResult = pickWorst(items);
      const totalLen = items.reduce((s, e) => s + e.L, 0);
      const grpPass = items.every((e) => e.pass);

      groupSummaryRows.push(`
        <tr>
          <td><strong>${esc(ROOF_GROUP_LABELS[grp].th)}</strong></td>
          <td class="num">${items.length}</td>
          <td class="num">${totalLen.toFixed(1)}</td>
          <td><strong>${esc(worst.id)}</strong></td>
          <td>${esc(worst.secId)}</td>
          <td class="num">${worst.forces.Pu.toFixed(0)}</td>
          <td class="num">${worst.forces.Mux.toFixed(1)}</td>
          <td class="num">${worst.chk.deflCm.toFixed(2)}/${worst.chk.deflAllowCm.toFixed(2)}</td>
          <td class="num"><strong>${worst.dc.toFixed(2)}</strong></td>
          <td>${badge(grpPass)}</td>
        </tr>
      `);

      if (detailed) {
        detailedMemberCards.push(
          buildGoverningMemberCalcHTML({
            groupTitle: ROOF_GROUP_LABELS[grp].th,
            memberId: worst.id,
            memberCount: items.length,
            sec: worst.sec,
            method: roofModel.inp.method,
            govCombo: worst.govCombo,
            L_m: worst.L,
            Pu: worst.forces.Pu,
            Mux: worst.forces.Mux,
            Muy: worst.forces.Muy,
            Vu: worst.forces.Vu,
            chk: worst.chk,
            passAll: worst.pass,
          })
        );
      }
    }
  } else if (trussModel && trussResult) {
    const orderedGroups: TrussMemberGroup[] = ['tc', 'bc', 'vt', 'dg'];
    for (const grp of orderedGroups) {
      const items = trussResult.memberResults.filter((m) => m.group === grp);
      if (items.length === 0) continue;
      const worst: TrussMemberResult = pickWorst(items);
      const totalLen = items.reduce((s, m) => s + m.L, 0) * trussModel.inp.nBays;
      const grpPass = items.every((m) => m.pass) && (trussResult.deflPass || (grp !== 'tc' && grp !== 'bc'));

      groupSummaryRows.push(`
        <tr>
          <td><strong>${esc(TRUSS_GROUP_LABELS[grp].th)}</strong></td>
          <td class="num">${items.length * trussModel.inp.nBays}</td>
          <td class="num">${totalLen.toFixed(1)}</td>
          <td><strong>${esc(worst.id)}</strong></td>
          <td>${esc(worst.secId)}</td>
          <td class="num">${worst.P.toFixed(0)}</td>
          <td class="num">${worst.M.toFixed(1)}</td>
          <td class="num">${trussResult.deflCm.toFixed(2)}/${trussResult.deflAllowCm.toFixed(2)}</td>
          <td class="num"><strong>${worst.dc.toFixed(2)}</strong></td>
          <td>${badge(grpPass)}</td>
        </tr>
      `);

      if (detailed) {
        detailedMemberCards.push(
          buildGoverningMemberCalcHTML({
            groupTitle: TRUSS_GROUP_LABELS[grp].th,
            memberId: worst.id,
            memberCount: items.length * trussModel.inp.nBays,
            sec: worst.sec,
            method: trussModel.inp.method,
            govCombo: worst.govCombo,
            L_m: worst.L,
            Pu: worst.P,
            Mux: worst.M,
            Muy: 0,
            Vu: 0,
            chk: worst.chk,
            passAll: worst.pass,
          })
        );
      }
    }
  }

  const comboRows = combos
    .map(
      (c) => `
      <tr>
        <td><strong>${esc(c.id)}</strong></td>
        <td>${esc(c.name)}</td>
        <td class="num">${c.D.toFixed(2)}</td>
        <td class="num">${c.Lr.toFixed(2)}</td>
        <td class="num">${c.W >= 0 ? `+${c.W.toFixed(2)}` : c.W.toFixed(2)}</td>
        <td>${c.isStrength ? 'Strength (กำลัง)' : 'Service (แอ่นตัว)'}</td>
      </tr>
    `
    )
    .join('');

  const supportRows = exchange.supports
    .map(
      (s) => `
      <tr>
        <td><strong>${esc(s.label)}</strong> (${esc(s.id)})</td>
        <td class="num">${s.x.toFixed(2)}</td>
        <td class="num">${s.y.toFixed(2)}</td>
        <td>${esc(SUPPORT_TYPE_LABEL[s.restraint ?? 'pin'].en.replace(', column stiffness', ''))}</td>
        <td class="num">${s.unfactored.DL.fzDownKgf.toFixed(0)}</td>
        <td class="num">${s.unfactored.Lr.fzDownKgf.toFixed(0)}</td>
        <td class="num">${s.unfactored.Wp.fxKgf.toFixed(0)}</td>
        <td class="num"><strong>${s.envelope.serviceDownKgf.toFixed(0)}</strong></td>
        <td class="num"><strong>${s.envelope.maxFactoredDownKgf.toFixed(0)}</strong></td>
        <td class="num">${s.envelope.maxFactoredUpliftKgf.toFixed(0)}</td>
        <td class="num"><strong>${s.envelope.maxHorizontalKgf.toFixed(0)}</strong></td>
      </tr>
    `
    )
    .join('');

  const maxThrust = Math.max(0, ...exchange.supports.map((s) => s.envelope.maxHorizontalKgf)).toFixed(0);
  const supportBasis = isRoof
    ? (() => {
        const types = roofModel!.supports.map((s) => s.type ?? 'pin');
        const mix = (Object.keys(SUPPORT_TYPE_LABEL) as SupportType[])
          .map((t) => [t, types.filter((x) => x === t).length] as const)
          .filter(([, n]) => n > 0)
          .map(([t, n]) => `${esc(SUPPORT_TYPE_LABEL[t].th)} ${n} ต้น`)
          .join(' · ');
        const k = types.includes('spring') ? ` · k = ${num(roofModel!.inp.supportK ?? DEFAULT_SUPPORT_K)} kgf/ซม. ต่อต้น` : '';
        const note = types.includes('pin')
          ? ' เสาที่ยึดแบบ Pin ต้องออกแบบรับแรงถีบนี้'
          : ' รายละเอียดหัวเสาต้องเลื่อนหรือยืดหยุ่นได้ตามที่กำหนด';
        return `${mix}${k} · แรงถีบราบออกแบบสูงสุด <strong>${maxThrust} kgf ต่อต้น</strong>${note}`;
      })()
    : `${trussModel!.inp.support === 'pin-pin' ? 'Pin - Pin' : 'Pin - Roller'} · คอร์ดล่าง${
        (trussModel!.inp.bcBraceM ?? 0) > 0
          ? `ต้องมีค้ำข้างไม่ห่างกว่า <strong>${num(trussModel!.inp.bcBraceM)} ม.</strong> (ใช้เป็นความยาวโก่งเดาะนอกระนาบเมื่อลมยก)`
          : 'ไม่มีค้ำข้าง ใช้ความยาวโก่งเดาะนอกระนาบเท่าช่วงพาด'
      }`;

  const loadWarnings = getLoadWarnings(inp)
    .map((w) => `<div style="color:#be123c;font-weight:700;">คำเตือน: ${esc(w.th)}</div>`)
    .join('');

  const dlTotalSurf = inp.dlRoof + inp.dlCeil;
  const lrProj = inp.ll * cosS;
  const wpSurf = inp.wl * 0.6;
  const wmSurf = inp.wl * 0.85;

  // Split detailed cards into clean A4 pages (2 cards per page so print pagination is sharp)
  const calcPagesHTML: string[] = [];
  if (detailed) {
    for (let i = 0; i < detailedMemberCards.length; i += 2) {
      const slice = detailedMemberCards.slice(i, i + 2).join('');
      const pageNum = 2 + Math.floor(i / 2);
      calcPagesHTML.push(`
        <div class="a4-page">
          <div class="a4-header">
            <div>
              <div style="font-size:14px;font-weight:800;">รายการคำนวณออกแบบชิ้นส่วนเหล็กรายกลุ่ม (AISC 360-22 Full Calculation)</div>
              <div style="font-size:10.5px;color:#475569;">โครงการ: ${esc(exchange.projectName)} · แทนค่าสมการทุกขั้นตอน (Compactness · Axial · LTB · Shear · Interaction · SLS)</div>
            </div>
            <div style="text-align:right;font-size:10px;">
              <div><strong>หน้า ${pageNum}</strong></div>
              <div>วันที่: ${todayTh}</div>
            </div>
          </div>
          ${slice}
          <div class="a4-footer">
            <span>GO SteelRoof &amp; SteelTruss 3D FEM (${APP_VERSION}) — BuildSmart Engineering Suite</span>
            <span>หน้า ${pageNum}</span>
          </div>
        </div>
      `);
    }
  }

  const totalPages = 2 + calcPagesHTML.length;

  return `
    <!-- PAGE 1: DESIGN BASIS, LOADS & GLOBAL SUMMARY -->
    <div class="a4-page">
      <div class="a4-header">
        <div>
          <div style="font-size:15px;font-weight:800;">รายการคำนวณโครงสร้างเหล็ก (STRUCTURAL STEEL CALCULATION BOOK)</div>
          <div style="font-size:10.5px;color:#475569;">
            โครงการ: ${esc(exchange.projectName)} · โมดูล: ${isRoof ? 'โครงหลังคาเหล็ก 3D Space Frame FEM' : 'โครงถักเหล็ก 2D/3D Truss & Frame Studio'}
          </div>
        </div>
        <div style="text-align:right;font-size:10px;">
          <div><strong>หน้า 1 / ${totalPages}</strong></div>
          <div>วันที่: ${todayTh}</div>
        </div>
      </div>

      <div class="a4-sec-title">1. เกณฑ์การออกแบบ วัสดุ และมิติโครงสร้าง (Design Basis &amp; Material Properties)</div>
      <table class="a4-table a4-table-prose">
        <tbody>
          <tr>
            <th style="width:27%;">มาตรฐานออกแบบเหล็ก</th>
            <td>AISC 360-22 (${esc(inp.method)}) — ตรวจ Compactness (Table B4.1), Axial Buckling (Ch. E), Flexure &amp; LTB (Ch. F), Shear (Ch. G), Combined H1-1a/H1-1b (Ch. H), และ AISI S100 สำหรับแปกัลวาไนซ์ G450</td>
          </tr>
          <tr>
            <th>คุณสมบัติเหล็กรูปพรรณ</th>
            <td>ชั้นคุณภาพ <strong>${esc(grade.name)}</strong>: ${tex(`F_y = ${grade.Fy.toLocaleString()}\\text{ ksc},\\; F_u = ${grade.Fu.toLocaleString()}\\text{ ksc},\\; E = 2.04 \\times 10^6\\text{ ksc},\\; G = 7.80 \\times 10^5\\text{ ksc}`)}</td>
          </tr>
          <tr>
            <th>มิติและระบบโครงสร้าง</th>
            <td>
              ${
                isRoof && roofModel
                  ? `ทรงหลังคา <strong>${esc(roofModel.inp.roofType.toUpperCase())}</strong> · กว้าง×ยาว = <strong>${num(roofModel.inp.W)} × ${num(roofModel.inp.L)} ม.</strong> · ความชัน ${num(roofModel.inp.slopeDeg)}° · ชายคายื่นรอบด้าน ${num(roofModel.inp.oh)} ม. · แอดจันทัน ${num(roofModel.inp.rafSp)} ม. · แอดแป ${num(roofModel.inp.purSp)} ม. (${roofModel.nodes.length} โหนด, ${roofModel.elems.length} ชิ้นส่วน, ${roofModel.supports.length} หัวเสา)`
                  : trussModel
                  ? `โครงถัก <strong>${esc(trussModel.inp.type.toUpperCase())}</strong> (${esc(trussModel.inp.modelMode)}) · ช่วง Span = <strong>${num(trussModel.inp.span)} ม.</strong> · สูง Rise = <strong>${num(trussModel.inp.rise)} ม.</strong> · ชายคา ${num(trussModel.inp.oh)} ม. · จำนวน ${num(trussModel.inp.nBays)} โครง (ระยะห่าง ${num(trussModel.inp.spacing)} ม.)`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <th>สมมติฐานจุดรองรับ</th>
            <td>${supportBasis}</td>
          </tr>
          <tr>
            <th>เสถียรภาพ 3D FEM &amp; สรุปผล</th>
            <td>
              ${badge(stability.isStable, 'STABLE', 'WARNING')} &nbsp;
              Max D/C = <strong>${maxDC.toFixed(2)}</strong> ${badge(allPass)}${failNote} ·
              น้ำหนักเหล็กรวม = <strong>${exchange.totals.totalSteelWeightKg.toFixed(1)} kg</strong> ·
              แรงลงหัวเสารวม (SLS) = <strong>${exchange.totals.totalServiceDownKgf.toFixed(0)} kgf</strong>
            </td>
          </tr>
        </tbody>
      </table>

      <div class="a4-sec-title">2. น้ำหนักบรรทุกออกแบบและสมการรวมแรง (Design Loads &amp; Combinations — กฎกระทรวง พ.ศ. 2566 / วสท.)</div>
      <div class="calc-eq-box">
        <div class="calc-eq-line">${tex(`\\text{Dead Load (พื้นผิวหลังคา): } w_D = DL_{\\text{roof}} + DL_{\\text{ceil}} = ${num(inp.dlRoof)} + ${num(inp.dlCeil)} = \\mathbf{${dlTotalSurf.toFixed(1)}\\text{ kg/m}^2} \\; (+\\text{น้ำหนักเหล็กจริงอัตโนมัติใน 3D FEM})`)}</div>
        <div class="calc-eq-line">${tex(`\\text{Roof Live Load (ฉายแนวนอน): } w_{Lr} = L_r \\cos\\theta = ${num(inp.ll)} \\times \\cos(${slopeDeg.toFixed(1)}^\\circ) = \\mathbf{${lrProj.toFixed(1)}\\text{ kg/m}^2}`)}</div>
        <div class="calc-eq-line">${tex(`\\text{Wind Load (ตั้งฉากผืนหลังคา): } w_{W+} = 0.60 W_L = \\mathbf{${wpSurf.toFixed(1)}\\text{ kg/m}^2}\\;(\\text{แรงกด}),\\quad w_{W-} = -0.85 W_L = \\mathbf{-${wmSurf.toFixed(1)}\\text{ kg/m}^2}\\;(\\text{แรงดูด Uplift})`)}</div>
        ${loadWarnings}
      </div>

      <div class="table-scroll">
        <table class="a4-table">
          <thead>
            <tr>
              <th>รหัส</th>
              <th>สมการน้ำหนักบรรทุกประลัย / ใช้งาน</th>
              <th class="num">D</th>
              <th class="num">Lr</th>
              <th class="num">W</th>
              <th>ประเภท</th>
            </tr>
          </thead>
          <tbody>${comboRows}</tbody>
        </table>
      </div>

      <div class="a4-sec-title">3. สรุปผลการตรวจสอบกำลังชิ้นส่วนวิกฤตแยกตามกลุ่ม (Summary by Structural Group)</div>
      <div class="table-scroll">
        <table class="a4-table">
          <thead>
            <tr>
              <th>กลุ่มโครงสร้าง</th>
              <th class="num">จำนวน</th>
              <th class="num">ยาวรวม (ม.)</th>
              <th>ตัววิกฤต</th>
              <th>หน้าตัดเหล็ก</th>
              <th class="num">Pu (kgf)</th>
              <th class="num">Mux (kg-m)</th>
              <th class="num">แอ่นตัว (ซม.)</th>
              <th class="num">Max D/C</th>
              <th>ผล</th>
            </tr>
          </thead>
          <tbody>${groupSummaryRows.join('')}</tbody>
        </table>
      </div>

      <div class="a4-footer">
        <span>GO SteelRoof &amp; SteelTruss 3D FEM (${APP_VERSION}) — BuildSmart Engineering Suite</span>
        <span>หน้า 1 / ${totalPages}</span>
      </div>
    </div>

    ${calcPagesHTML.join('')}

    <!-- FINAL PAGE: SUPPORT REACTIONS & SIGNATURE -->
    <div class="a4-page">
      <div class="a4-header">
        <div>
          <div style="font-size:15px;font-weight:800;">ตารางแรงปฏิกิริยาหัวเสาและสมดุลรวม (Support Reactions &amp; Equilibrium)</div>
          <div style="font-size:10.5px;color:#475569;">
            สำหรับถ่ายน้ำหนักลงโครงสร้าง ค.ส.ล. (RC-FloorFEM ACI 318-25 · Schema: buildsmart.roof-reactions.v1)
          </div>
        </div>
        <div style="text-align:right;font-size:10px;">
          <div><strong>หน้า ${totalPages} / ${totalPages}</strong></div>
          <div>วันที่: ${todayTh}</div>
        </div>
      </div>

      <div class="a4-sec-title">4. ตรวจสอบสมดุลแรงรวม (Global Vertical Equilibrium Verification)</div>
      <div class="calc-eq-box">
        <div class="calc-eq-line">${tex(`\\sum R_{z,\\text{SLS}} = \\mathbf{${exchange.totals.totalServiceDownKgf.toFixed(0)}\\text{ kgf}},\\quad \\sum R_{z,\\text{Factored}} = \\mathbf{${exchange.supports.reduce((s, sp) => s + sp.envelope.maxFactoredDownKgf, 0).toFixed(0)}\\text{ kgf}},\\quad W_{\\text{steel}} = \\mathbf{${exchange.totals.totalSteelWeightKg.toFixed(1)}\\text{ kg}}`)}</div>
      </div>

      <div class="a4-sec-title">5. แรงถ่ายลงจุดรองรับหัวเสา (Action on Supporting RC Columns — + = กดลง, − = แรงยก Uplift)</div>
      <div class="table-scroll">
        <table class="a4-table">
          <thead>
            <tr>
              <th>จุดรองรับ</th>
              <th class="num">X (ม.)</th>
              <th class="num">Y (ม.)</th>
              <th>การยึดแนวราบ</th>
              <th class="num">DL ลง (kgf)</th>
              <th class="num">Lr ลง (kgf)</th>
              <th class="num">Wp ราบ Fx (kgf)</th>
              <th class="num">SLS ลง (kgf)</th>
              <th class="num">Max Factored ลง (kgf)</th>
              <th class="num">Max Uplift (kgf)</th>
              <th class="num">แรงถีบราบ H สูงสุด (kgf)</th>
            </tr>
          </thead>
          <tbody>${supportRows}</tbody>
        </table>
      </div>

      <div class="a4-sign-grid">
        <div class="a4-sign-box">
          <div style="font-weight:700;margin-bottom:28px;">ผู้คำนวณ / ออกแบบโครงสร้าง (Structural Engineer)</div>
          <div style="border-bottom:1px dotted #64748b;margin-bottom:6px;"></div>
          <div style="font-size:10px;color:#475569;">ชื่อ-สกุล: ${esc(inp.engineer || '........................................................................')}</div>
          <div style="font-size:10px;color:#475569;margin-top:4px;">ใบอนุญาตประกอบวิชาชีพวิศวกรรมควบคุม (ภย./สย.): ${esc(inp.licenseNo || '...................')}</div>
        </div>
        <div class="a4-sign-box">
          <div style="font-weight:700;margin-bottom:28px;">ผู้ตรวจสอบรายการคำนวณ (Checker / Reviewer)</div>
          <div style="border-bottom:1px dotted #64748b;margin-bottom:6px;"></div>
          <div style="font-size:10px;color:#475569;">ชื่อ-สกุล: ........................................................................</div>
          <div style="font-size:10px;color:#475569;margin-top:4px;">วันที่ตรวจสอบ: .................................................................</div>
        </div>
      </div>

      <div class="a4-footer">
        <span>GO SteelRoof &amp; SteelTruss 3D FEM (${APP_VERSION}) — BuildSmart Engineering Suite</span>
        <span>หน้า ${totalPages} / ${totalPages}</span>
      </div>
    </div>
  `;
}

/**
 * Wraps the Calculation Book HTML in a standalone, printable HTML document with KaTeX CSS.
 */
export function buildStandaloneReportDocument(bodyHtml: string, title: string): string {
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)} — Calculation Book</title>
  ${KATEX_PRINT_CSS_LINK}
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px; background: #e5e7eb; font-family: Inter, Sarabun, system-ui, sans-serif; color: #0f172a; }
    .a4-page { width: 210mm; min-height: 297mm; margin: 0 auto 14px auto; padding: 12mm 13mm; background: #fff; border: 1px solid #cbd5e1; display: flex; flex-direction: column; font-size: 10px; line-height: 1.45; }
    .a4-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
    .a4-sec-title { background: #f1f5f9; border-left: 3.5px solid #0f172a; padding: 3px 8px; font-weight: 800; font-size: 10.5px; margin: 8px 0 5px 0; }
    .a4-table { width: 100%; border-collapse: collapse; font-size: 9.5px; margin-bottom: 7px; }
    .a4-table th, .a4-table td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; }
    .a4-table th { background: #f8fafc; font-weight: 700; }
    .num { text-align: right; font-family: ui-monospace, monospace; }
    .calc-eq-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 5px; padding: 6px 9px; margin-bottom: 7px; }
    .calc-member-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-bottom: 9px; break-inside: avoid; }
    .calc-member-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin-bottom: 5px; }
    .calc-member-title { font-size: 11px; font-weight: 800; }
    .calc-member-sub { font-size: 9.5px; color: #475569; }
    .calc-props-strip { background: #f8fafc; border-radius: 4px; padding: 4px 6px; font-size: 9.2px; margin-bottom: 5px; line-height: 1.6; }
    .calc-step { margin-bottom: 4px; }
    .calc-step-label { font-weight: 700; font-size: 9.5px; color: #1e293b; }
    .calc-eq-line { padding-left: 8px; line-height: 1.75; overflow-x: auto; }
    .calc-badge-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; padding: 1px 6px; border-radius: 4px; font-weight: 700; font-size: 9px; }
    .calc-badge-ng { background: #fef2f2; color: #be123c; border: 1px solid #fecdd3; padding: 1px 6px; border-radius: 4px; font-weight: 700; font-size: 9px; }
    .a4-sign-grid { margin-top: 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
    .a4-sign-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; }
    .a4-footer { margin-top: auto; padding-top: 6px; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; font-size: 8.5px; color: #64748b; }
    @media print { @page { size: A4 portrait; margin: 0; } body { background: #fff; padding: 0; } .a4-page { border: none; margin: 0; page-break-after: always; } .a4-page:last-child { page-break-after: auto; } }
  </style>
</head>
<body>${bodyHtml}</body>
</html>`;
}
