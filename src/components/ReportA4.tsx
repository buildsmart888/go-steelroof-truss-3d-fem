import { Printer } from 'lucide-react';
import type { RoofModel } from '../engine/fem3dSolver';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type {
  RoofAnalysisResult,
  TrussAnalysisResult,
  TrussModel,
} from '../types/steel';

interface ReportA4Props {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  exchange: RoofReactionsV1;
}

export default function ReportA4({
  mode,
  roofModel,
  roofResult,
  trussModel,
  trussResult,
  exchange,
}: ReportA4Props) {
  const todayTh = new Date().toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const isRoof = mode === 'roof' && roofModel && roofResult;
  const stability = isRoof ? roofResult.stability : trussResult?.stability;
  const maxDC = isRoof ? roofResult.maxDC : trussResult?.maxDC ?? 0;

  return (
    <div className="a4-stage">
      <div className="no-print" style={{ maxWidth: '210mm', margin: '0 auto 12px auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontWeight: 700, fontSize: 13 }}>รายการคำนวณโครงสร้างเหล็ก (A4 พร้อมพิมพ์ / Save as PDF)</div>
        <button className="btn btn-primary" onClick={() => window.print()}>
          <Printer size={14} /> พิมพ์ / บันทึกเป็น PDF (A4)
        </button>
      </div>

      {/* PAGE 1: DESIGN BASIS & SUMMARY */}
      <div className="a4-page">
        <div className="a4-header">
          <div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>รายการคำนวณโครงสร้างเหล็ก (STRUCTURAL CALCULATION BOOK)</div>
            <div style={{ fontSize: 11, color: '#475569' }}>
              โครงการ: {exchange.projectName} · โมดูล: {mode === 'roof' ? 'โครงหลังคาเหล็ก 3D Space Frame FEM' : 'โครงถักเหล็ก 2D Truss/Frame Studio'}
            </div>
          </div>
          <div style={{ textAlign: 'right', fontSize: 10 }}>
            <div><strong>หน้า 1 / 2</strong></div>
            <div>วันที่: {todayTh}</div>
          </div>
        </div>

        <div className="a4-sec-title">1. เกณฑ์การออกแบบและมาตรฐานอ้างอิง (Design Criteria)</div>
        <table className="a4-table">
          <tbody>
            <tr>
              <th style={{ width: '28%' }}>มาตรฐานออกแบบเหล็ก</th>
              <td>AISC 360-22 ({exchange.designStandard.method}) — รวมตรวจ Compactness, LTB, Local Buckling (AISI S100 สำหรับแป G450)</td>
            </tr>
            <tr>
              <th>มาตรฐานน้ำหนักบรรทุก</th>
              <td>{exchange.designStandard.loadCode === 'thai2566' ? 'กฎกระทรวง พ.ศ. 2566 / วสท. (1.4D + 1.7Lr, 0.75(1.4D+1.7Lr+1.6W), 0.9D+1.6W)' : 'AISC 360 / ASCE 7'}</td>
            </tr>
            <tr>
              <th>ชั้นคุณภาพเหล็ก</th>
              <td>{exchange.designStandard.steelGrade} (E = 2.04 × 10⁶ ksc)</td>
            </tr>
            <tr>
              <th>สถานะเสถียรภาพ FEM</th>
              <td>
                <strong style={{ color: stability?.isStable ? '#047857' : '#be123c' }}>
                  {stability?.isStable ? 'STABLE — โครงสร้างมีเสถียรภาพสมบูรณ์' : `WARNING — ${stability?.warnings.join(', ')}`}
                </strong>
              </td>
            </tr>
            <tr>
              <th>สรุปผลภาพรวม</th>
              <td>
                Max D/C = <strong>{maxDC.toFixed(2)}</strong> ({maxDC <= 1.0 ? 'PASS' : 'FAIL'}) · น้ำหนักเหล็กรวม = <strong>{exchange.totals.totalSteelWeightKg.toFixed(1)} kg</strong> · แรงลงหัวเสารวม (SLS) = <strong>{exchange.totals.totalServiceDownKgf.toFixed(0)} kgf</strong>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="a4-sec-title">2. ผลการตรวจสอบกำลังชิ้นส่วนวิกฤต (AISC 360-22 Interaction &amp; Deflection)</div>
        {isRoof ? (
          <table className="a4-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>กลุ่ม</th>
                <th>หน้าตัดเหล็ก</th>
                <th>Compact</th>
                <th className="num">LTB</th>
                <th className="num">Pu (kgf)</th>
                <th className="num">Mux (kg-m)</th>
                <th className="num">แอ่นตัว (ซม.)</th>
                <th className="num">D/C</th>
                <th>ผล</th>
              </tr>
            </thead>
            <tbody>
              {[...roofResult.elemResults]
                .sort((a, b) => b.dc - a.dc)
                .slice(0, 14)
                .map((e) => (
                  <tr key={e.id}>
                    <td><strong>{e.id}</strong></td>
                    <td>{e.group}</td>
                    <td>{e.secId}</td>
                    <td>{e.chk.compact}</td>
                    <td className="num">{e.chk.MnLTBReduction.toFixed(2)}</td>
                    <td className="num">{e.forces.Pu.toFixed(0)}</td>
                    <td className="num">{e.forces.Mux.toFixed(1)}</td>
                    <td className="num">{e.chk.deflCm.toFixed(2)}/{e.chk.deflAllowCm.toFixed(2)}</td>
                    <td className="num"><strong>{e.dc.toFixed(2)}</strong></td>
                    <td style={{ fontWeight: 700, color: e.pass && e.chk.deflPass ? '#047857' : '#be123c' }}>
                      {e.pass && e.chk.deflPass ? 'PASS' : 'FAIL'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : trussModel && trussResult ? (
          <table className="a4-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>กลุ่ม</th>
                <th>หน้าตัดเหล็ก</th>
                <th className="num">ความยาว (ม.)</th>
                <th className="num">P (kgf)</th>
                <th className="num">M (kg-m)</th>
                <th className="num">KL/r</th>
                <th className="num">D/C</th>
                <th>ผล</th>
              </tr>
            </thead>
            <tbody>
              {[...trussResult.memberResults]
                .sort((a, b) => b.dc - a.dc)
                .slice(0, 16)
                .map((m) => (
                  <tr key={m.id}>
                    <td><strong>{m.id}</strong></td>
                    <td>{m.group}</td>
                    <td>{m.secId}</td>
                    <td className="num">{m.L.toFixed(2)}</td>
                    <td className="num">{m.P.toFixed(0)}</td>
                    <td className="num">{m.M.toFixed(1)}</td>
                    <td className="num">{m.chk.KLr.toFixed(0)}</td>
                    <td className="num"><strong>{m.dc.toFixed(2)}</strong></td>
                    <td style={{ fontWeight: 700, color: m.pass ? '#047857' : '#be123c' }}>
                      {m.pass ? 'PASS' : 'FAIL'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : null}

        <div className="a4-footer">
          <span>GO SteelRoof &amp; SteelTruss 3D FEM (v0.2.0) — BuildSmart Engineering Suite</span>
          <span>หน้า 1 / 2</span>
        </div>
      </div>

      {/* PAGE 2: SUPPORT REACTIONS FOR RC-FLOORFIM & SIGNATURE */}
      <div className="a4-page">
        <div className="a4-header">
          <div>
            <div style={{ fontSize: 15, fontWeight: 800 }}>ตารางแรงปฏิกิริยาหัวเสา (Column-Head Support Reactions)</div>
            <div style={{ fontSize: 11, color: '#475569' }}>
              สำหรับถ่ายน้ำหนักลงโครงสร้าง ค.ส.ล. (RC-FloorFEM ACI 318-25 · Schema: buildsmart.roof-reactions.v1)
            </div>
          </div>
          <div style={{ textAlign: 'right', fontSize: 10 }}>
            <div><strong>หน้า 2 / 2</strong></div>
            <div>วันที่: {todayTh}</div>
          </div>
        </div>

        <div className="a4-sec-title">3. แรงถ่ายลงจุดรองรับ (Action on Supporting RC Structure — + = กดลง, − = แรงยก Uplift)</div>
        <table className="a4-table">
          <thead>
            <tr>
              <th>จุดรองรับ</th>
              <th className="num">X (ม.)</th>
              <th className="num">Y (ม.)</th>
              <th className="num">DL ลง (kgf)</th>
              <th className="num">Lr ลง (kgf)</th>
              <th className="num">Wp ราบ Fx (kgf)</th>
              <th className="num">SLS ลง (kgf)</th>
              <th className="num">Max Factored ลง (kgf)</th>
              <th className="num">Max Uplift (kgf)</th>
            </tr>
          </thead>
          <tbody>
            {exchange.supports.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.label}</strong> ({s.id})</td>
                <td className="num">{s.x.toFixed(2)}</td>
                <td className="num">{s.y.toFixed(2)}</td>
                <td className="num">{s.unfactored.DL.fzDownKgf.toFixed(0)}</td>
                <td className="num">{s.unfactored.Lr.fzDownKgf.toFixed(0)}</td>
                <td className="num">{s.unfactored.Wp.fxKgf.toFixed(0)}</td>
                <td className="num"><strong>{s.envelope.serviceDownKgf.toFixed(0)}</strong></td>
                <td className="num"><strong>{s.envelope.maxFactoredDownKgf.toFixed(0)}</strong></td>
                <td className="num">{s.envelope.maxFactoredUpliftKgf.toFixed(0)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ marginTop: 32, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          <div style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: 14 }}>
            <div style={{ fontWeight: 700, marginBottom: 28 }}>ผู้คำนวณ / ออกแบบโครงสร้าง (Structural Engineer)</div>
            <div style={{ borderBottom: '1px dotted #64748b', marginBottom: 6 }} />
            <div style={{ fontSize: 10, color: '#475569' }}>ชื่อ-สกุล: ........................................................................</div>
            <div style={{ fontSize: 10, color: '#475569', marginTop: 4 }}>ใบอนุญาตประกอบวิชาชีพวิศวกรรมควบคุม (ภย./สย.): ...................</div>
          </div>
          <div style={{ border: '1px solid #cbd5e1', borderRadius: 6, padding: 14 }}>
            <div style={{ fontWeight: 700, marginBottom: 28 }}>ผู้ตรวจสอบรายการคำนวณ (Checker / Reviewer)</div>
            <div style={{ borderBottom: '1px dotted #64748b', marginBottom: 6 }} />
            <div style={{ fontSize: 10, color: '#475569' }}>ชื่อ-สกุล: ........................................................................</div>
            <div style={{ fontSize: 10, color: '#475569', marginTop: 4 }}>วันที่ตรวจสอบ: .................................................................</div>
          </div>
        </div>

        <div className="a4-footer">
          <span>GO SteelRoof &amp; SteelTruss 3D FEM (v0.2.0) — BuildSmart Engineering Suite</span>
          <span>หน้า 2 / 2</span>
        </div>
      </div>
    </div>
  );
}
