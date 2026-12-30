import { useMemo } from 'react';
import type { RoofRun, TrussRun } from '../engine/analysis';
import { memberSteps, STEP_LABELS, type StepGroup } from '../engine/calcSteps';
import { memberDiagrams } from '../engine/figures';
import { tex } from '../engine/mathTex';
import { roofMemberSheet, trussMemberSheet, type MemberSheet } from '../engine/memberSheet';
import { sectionProps } from '../engine/sectionProps';
import { digits, type CalcStep } from '../engine/stepWriter';
import { useI18n } from '../i18n/I18nContext';

const Tex = ({ children }: { children: string }) => <span dangerouslySetInnerHTML={{ __html: tex(children) }} />;
const Eq = ({ latex, note }: { latex: string; note?: string }) => (
  <div className="mc-eq"><Tex>{latex}</Tex>{note && <small>{note}</small>}</div>
);
const n0 = (v: number) => (Math.round(v) + 0).toLocaleString('en-US');
const n1 = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** Full calculation of one member: the same lines as in the calculation book, for any member on screen */
export default function MemberCalc({ roof, truss, id }: { roof?: RoofRun; truss?: TrussRun; id: string }) {
  const { tr } = useI18n();
  const sheet = useMemo<MemberSheet | undefined>(
    () => (roof ? roofMemberSheet(roof.model, roof.result, id) : trussMemberSheet(truss!.model, truss!.result, id)),
    [roof, truss, id]
  );
  const steps = useMemo(() => {
    const groups: Array<{ key: StepGroup; lines: CalcStep<StepGroup>[] }> = [];
    if (sheet?.chk) memberSteps(sheet.sec, sheet.chk, sheet.forces).forEach((s) => {
      if (groups.at(-1)?.key !== s.group) groups.push({ key: s.group, lines: [] });
      groups.at(-1)!.lines.push(s);
    });
    return groups;
  }, [sheet]);
  if (!sheet) return null;

  const { sec, chk, forces, gov, sum } = sheet;
  const p = sectionProps(sec);
  const lrfd = (roof?.model.inp ?? truss!.model.inp).method === 'LRFD';
  const prop = (sym: string, v: number, unit: string) => <Tex key={sym}>{`${sym} = ${digits(v)}\\text{ ${unit}}`}</Tex>;
  // The diagram already shows what drives the member, so the sum is written for that force only
  const key = chk && chk.rP > chk.rMx ? 'N' : 'M';
  const unit = key === 'N' ? 'kgf' : 'kg-m';
  const use = (label: string, need: string, have: string, ratio: number, ref: string) => (
    <tr key={label}>
      <td>{label}</td><td className="num">{need}</td><td className="num">{have}</td>
      <td className="num"><strong style={{ color: ratio > 1 ? 'var(--fail-fg)' : undefined }}>{ratio.toFixed(2)}</strong></td><td>{ref}</td>
    </tr>
  );
  let no = 0;

  return (
    <div className="mc">
      <h4>{++no}. {tr('ข้อมูลชิ้นส่วนและหน้าตัด', 'Member and section', 'ຂໍ້ມູນຊິ້ນສ່ວນ ແລະ ໜ້າຕັດ')}</h4>
      <div className="mc-props">
        {[
          prop('d', sec.d, 'mm'), prop('b', sec.b, 'mm'), prop('t', sec.t, 'mm'), prop('A', sec.A, 'cm²'), prop('I_x', sec.Ix, 'cm⁴'), prop('I_y', sec.Iy, 'cm⁴'), prop('S_x', sec.Sx, 'cm³'), prop('S_y', sec.Sy, 'cm³'),
          prop('Z_x', sec.Zx, 'cm³'), prop('r_x', sec.rx, 'cm'), prop('r_y', sec.ry, 'cm'), prop('J', p.J, 'cm⁴'), prop('C_w', p.Cw, 'cm⁶'), prop('w', sec.w, 'kg/m'),
          prop('L', sheet.L, 'm'),
          ...(chk ? [prop('F_y', chk.Fy, 'ksc'), prop('L_x', chk.Lbx, 'cm'), prop('L_y', chk.Lby, 'cm'), prop('L_b', chk.Lb, 'cm'), prop('C_b', chk.Cb, '')] : []),
        ]}
      </div>

      <h4>{++no}. {tr('แรงที่ใช้ออกแบบ', 'Design forces', 'ແຮງທີ່ໃຊ້ອອກແບບ')}: {gov.id} ({gov.name}){sheet.line ? ` · ${sheet.line}` : ''}</h4>
      {sheet.diagram.length > 0 && (
        <div className="mc-figure" dangerouslySetInnerHTML={{ __html: memberDiagrams(sheet.diagram, { N: 'N (kgf)', V: 'V (kgf)', M: 'M (kg-m)' }) }} />
      )}
      {sum && (
        <Eq
          latex={`${key}_{x=${sum.x.toFixed(2)}} = ${sum.parts.map((q) => `${q.factor}(${digits(q[key])})_{${q.id === 'Lr' ? 'L_r' : q.id === 'DL' ? 'D' : 'W'}}`).join(' + ')} = ${digits(sum.total[key])}\\text{ ${unit}}`}
          note={tr('ที่ตำแหน่งแรงสูงสุดของชิ้นส่วน', 'where the force in the member peaks', 'ຢູ່ຕຳແໜ່ງແຮງສູງສຸດ')}
        />
      )}
      <Eq latex={[`P = ${digits(forces.Pu)}\\text{ kgf}`, `M_x = ${digits(forces.Mux)}\\text{ kg-m}`, `M_y = ${digits(forces.Muy)}\\text{ kg-m}`, `V = ${digits(forces.Vu)}\\text{ kgf}`].join(',\\quad ')} note={tr('บวกคือดึง ลบคืออัด', 'tension positive', 'ບວກແມ່ນດຶງ ລົບແມ່ນອັດ')} />

      {sheet.cases.length > 0 && (
        <details>
          <summary>{tr(`แรงสูงสุดจากทุกกรณีและทุกสมการ (${sheet.cases.length})`, `Largest forces in every case and combination (${sheet.cases.length})`, `ແຮງສູງສຸດຈາກທຸກກໍລະນີ (${sheet.cases.length})`)}</summary>
          <div className="mc-scroll">
            <table>
              <thead><tr><th>{tr('กรณี', 'Case', 'ກໍລະນີ')}</th><th className="num">N (kgf)</th><th className="num">V (kgf)</th><th className="num">M (kg-m)</th></tr></thead>
              <tbody>
                {sheet.cases.map((c) => (
                  <tr key={c.id} className={c.gov ? 'mc-gov' : undefined}>
                    <td><strong>{c.id}</strong> {c.name}{c.gov ? ` · ${tr('ควบคุม', 'governs', 'ຄວບຄຸມ')}` : ''}</td><td className="num">{n0(c.N)}</td><td className="num">{n0(c.V)}</td><td className="num">{n1(c.M)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {chk && (
        <>
          <h4>{++no}. {tr('สรุปแรงเทียบกำลัง', 'Demand against strength', 'ສະຫຼຸບແຮງທຽບກຳລັງ')}</h4>
          <div className="mc-scroll">
            <table>
              <thead><tr><th>{tr('รายการ', 'Item')}</th><th className="num">{tr('แรงที่ต้องการ', 'Required', 'ແຮງທີ່ຕ້ອງການ')}</th><th className="num">{tr('กำลังออกแบบ', 'Available', 'ກຳລັງອອກແບບ')}</th><th className="num">{tr('อัตราส่วน', 'Ratio', 'ອັດຕາສ່ວນ')}</th><th>{tr('อ้างอิง', 'Clause', 'ອ້າງອີງ')}</th></tr></thead>
              <tbody>
                {use(forces.Pu < 0 ? tr('แรงอัด', 'Compression', 'ແຮງອັດ') : tr('แรงดึง', 'Tension', 'ແຮງດຶງ'), `${n0(Math.abs(forces.Pu))} kgf`, `${n0(chk.Pc)} kgf`, chk.rP, chk.code === 'AISI' ? 'AISI D, E' : 'AISC D, E')}
                {use(tr('โมเมนต์แกนหลัก', 'Strong-axis moment', 'ໂມເມັນແກນຫຼັກ'), `${n1(Math.abs(forces.Mux))} kg-m`, `${n1(chk.Mcx)} kg-m`, chk.rMx, chk.code === 'AISI' ? 'AISI F' : 'AISC F')}
                {use(tr('แรงร่วม', 'Combined', 'ແຮງຮ່ວມ'), '', '1.00', chk.dcInt, chk.code === 'AISI' ? 'AISI H1' : 'AISC H1')}
                {use(tr('แรงเฉือน', 'Shear', 'ແຮງຕັດ'), `${n0(Math.abs(forces.Vu))} kgf`, `${n0(chk.Vc)} kgf`, chk.rV, chk.code === 'AISI' ? 'AISI G' : 'AISC G')}
                {use(tr('การแอ่นตัว', 'Deflection', 'ການແອ່ນຕົວ'), `${chk.deflCm.toFixed(2)} cm`, `${chk.deflAllowCm.toFixed(2)} cm`, chk.deflCm / Math.max(1e-9, chk.deflAllowCm), `L/${chk.deflLimitRatio}`)}
              </tbody>
            </table>
          </div>

          <h4>{++no}. {tr('ขั้นตอนการคำนวณ', 'Step by step', 'ຂັ້ນຕອນການຄຳນວນ')} ({chk.code === 'AISI' ? 'AISI S100-16' : 'AISC 360-22'} {lrfd ? 'LRFD' : 'ASD'})</h4>
          {steps.map(({ key: k, lines }, i) => (
            <details key={`${k}${i}`} open>
              <summary>{no}.{i + 1} {tr(STEP_LABELS[k].th, STEP_LABELS[k].en, STEP_LABELS[k].lo)}</summary>
              {lines.map((s, j) => <Eq key={j} latex={s.latex} note={s.ref} />)}
            </details>
          ))}
          <Eq
            latex={`\\Delta = ${chk.deflCm.toFixed(2)}\\text{ cm} ${chk.deflPass ? '\\le' : '>'} \\frac{L}{${chk.deflLimitRatio}} = \\frac{${(chk.deflSpanM * 100).toFixed(0)}}{${chk.deflLimitRatio}} = ${chk.deflAllowCm.toFixed(2)}\\text{ cm}`}
            note={tr('น้ำหนักใช้งาน D + Lr', 'service load D + Lr', 'ນ້ຳໜັກໃຊ້ງານ D + Lr')}
          />
        </>
      )}
      {sheet.tie && <TieSteps sheet={sheet} lrfd={lrfd} />}
      <p className="mc-end">
        <span className={sheet.pass ? 'badge-pass' : 'badge-fail'}>D/C {sheet.dc.toFixed(2)} {sheet.pass ? 'PASS' : 'FAIL'}</span> {chk && tr(chk.reason, chk.reasonEn)}
      </p>
    </div>
  );
}

/** Bars that only work in tension: threaded rods, and angles welded on one leg */
function TieSteps({ sheet, lrfd }: { sheet: MemberSheet; lrfd: boolean }) {
  const { tr } = useI18n();
  const t = sheet.tie!;
  const A = sheet.sec.A;
  const cap = Math.min(t.cap, t.yieldCap ?? Infinity);
  return (
    <>
      <h4>3. {tr('กำลังรับแรงดึง', 'Tensile strength', 'ກຳລັງຮັບແຮງດຶງ')}</h4>
      <Eq latex={`T = ${digits(t.T)}\\text{ kgf}`} note={tr('แรงดึงออกแบบ', 'Design tension')} />
      {t.yieldCap === undefined
        ? <Eq latex={`${lrfd ? '\\phi R_n' : 'R_n/\\Omega'} = ${lrfd ? '0.75' : '0.50'} \\times 0.75F_uA_b = ${lrfd ? '0.75' : '0.50'} \\times 0.75 \\times ${t.Fu} \\times ${A} = ${digits(t.cap)}\\text{ kgf}`} note="AISC J3.7" />
        : (
          <>
            <Eq latex={`${lrfd ? '0.90' : '\\tfrac{1}{1.67}'}F_yA_g = ${lrfd ? '0.90' : '\\tfrac{1}{1.67}'} \\times ${t.Fy} \\times ${A} = ${digits(t.yieldCap)}\\text{ kgf}`} note="AISC D2(a)" />
            <Eq latex={`${lrfd ? '0.75' : '0.50'}F_uUA_g = ${lrfd ? '0.75' : '0.50'} \\times ${t.Fu} \\times 0.60 \\times ${A} = ${digits(t.cap)}\\text{ kgf}`} note="AISC D2(b), U = 0.60" />
            <Eq latex={`\\frac{0.5L}{r_z} = ${t.slender!.toFixed(0)} ${t.slender! <= 300 ? '\\le' : '>'} 300`} note="AISC D1" />
          </>
        )}
      <Eq latex={`D/C = \\frac{${digits(t.T)}}{${digits(cap)}} = ${(t.T / cap).toFixed(2)}`} />
    </>
  );
}
