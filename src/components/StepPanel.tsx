import { useMemo, type ReactNode } from 'react';
import type { RoofRun, TrussRun } from '../engine/analysis';
import { designRoofBase, designTrussBase, proposeBase } from '../engine/baseConnection';
import { GROUP_INFO, GROUP_ORDER, trussParts, type SteelGroup } from '../engine/steelPieces';
import type { StepId } from '../engine/workflow';
import { useI18n } from '../i18n/I18nContext';
import type { BaseInputs, RoofInputs, TrussInputs } from '../types/steel';
import type { ActiveTab } from './BottomNav';
import {
  IconAuto, IconBim, IconBolts, IconCode, IconDrawing, IconExport, IconPrint, IconRatio, IconReaction, IconReport, IconSheets, IconSketchUp, IconSpreadsheet, IconViewIso,
} from './icons';
import { ProjectFields } from './ParamsForm';

export interface ExportActions {
  skp: () => void;
  excel: () => void;
  csv: () => void;
  dxf: (is3D: boolean) => void;
  ifc: () => void;
  reactions: () => void;
  printReport: () => void;
  printSheets: () => void;
  projectFile: () => void;
}

interface StepPanelProps {
  step: Extract<StepId, 'analyse' | 'design' | 'report' | 'drawing' | 'export'>;
  roof?: RoofRun;
  truss?: TrussRun;
  inp: RoofInputs | TrussInputs;
  /** False until the step was carried out on the present model */
  ready: boolean;
  busy: boolean;
  /** False while the present model waits for its analysis: no figures are shown then */
  judged: boolean;
  onAnalyse: () => void;
  onInput: (patch: Pick<RoofInputs, 'projectName' | 'engineer' | 'licenseNo'>) => void;
  onBase: (base: BaseInputs) => void;
  onAuto: () => void;
  onAcceptDesign: () => void;
  onTab: (t: ActiveTab) => void;
  onSelect: (id: string) => void;
  exports: ExportActions;
}

/** Left panel of the steps that follow the inputs: results, design, and what comes out of them */
export default function StepPanel({ step, roof, truss, inp, ready, busy, judged, onAnalyse, onInput, onBase, onAuto, onAcceptDesign, onTab, onSelect, exports: out }: StepPanelProps) {
  const { tr } = useI18n();
  const run = (roof ?? truss)!;
  const res = run.result;
  const base = useMemo(() => (roof ? designRoofBase(roof.model, roof.result) : designTrussBase(truss!.model, truss!.result)), [roof, truss]);
  const fix = useMemo(() => (step === 'design' && !base.pass ? proposeBase((roof ?? truss)!) : undefined), [step, base, roof, truss]);
  const totals = run.exchange.totals;
  const maxThrust = Math.max(0, ...run.exchange.supports.map((s) => s.envelope.maxHorizontalKgf ?? 0));
  const members: Array<{ id: string; group: string; dc: number; pass: boolean; secId: string }> = roof ? roof.result.elemResults : trussParts(truss!.result);
  const groups = GROUP_ORDER.flatMap((g) => {
    const list = members.filter((m) => m.group === g);
    if (!list.length) return [];
    // A member can fail on deflection or slenderness with a D/C below 1, so failing ones come first
    const failed = list.filter((m) => !m.pass);
    const worst = (failed.length ? failed : list).reduce((a, b) => (b.dc > a.dc ? b : a));
    return [{ g: g as SteelGroup, n: list.length, fails: failed.length, worst }];
  });
  const kg = (v: number) => Math.round(v).toLocaleString();
  const row = (name: string, value: string, ok?: boolean) => (
    <div className="step-row">
      <span>{name}</span>
      <strong className={ok === undefined ? '' : ok ? 'ok' : 'bad'}>{value}</strong>
    </div>
  );
  const go = (icon: ReactNode, name: string, onClick: () => void, sub?: string, main = false) => (
    <button type="button" className={`btn step-go ${main ? 'btn-primary' : ''}`} onClick={onClick}>
      {icon}
      <span>{name}{sub && <small>{sub}</small>}</span>
    </button>
  );
  const head = (icon: ReactNode, th: string, en: string, lo: string) => <div className="sec-heading">{icon} {tr(th, en, lo)}</div>;

  if (!judged && (step === 'analyse' || step === 'design')) {
    return (
      <section>
        {step === 'analyse' ? head(<IconRatio />, 'ผลวิเคราะห์', 'Analysis result', 'ຜົນວິເຄາະ') : head(<IconAuto />, 'ออกแบบหน้าตัด', 'Section design', 'ອອກແບບໜ້າຕັດ')}
        <div className="support-note">{tr('แบบล่าสุดยังไม่ได้วิเคราะห์ แก้แบบให้พอใจก่อน แล้วค่อยกดวิเคราะห์', 'The latest model is not analysed yet. Finish editing, then press Analyse.', 'ແບບຫຼ້າສຸດຍັງບໍ່ໄດ້ວິເຄາະ ແກ້ແບບໃຫ້ພໍໃຈກ່ອນ ແລ້ວຄ່ອຍກົດວິເຄາະ')}</div>
        <div className="step-list">
          <button type="button" className="btn step-go btn-primary" disabled={busy} onClick={onAnalyse}><IconRatio /><span>{tr('วิเคราะห์', 'Analyse', 'ວິເຄາະ')}</span></button>
        </div>
      </section>
    );
  }

  if (step === 'analyse') {
    return (
      <section>
        {head(<IconRatio />, 'ผลวิเคราะห์', 'Analysis result', 'ຜົນວິເຄາະ')}
        {!ready && <div className="support-note">{tr('กดวิเคราะห์เพื่อยืนยันผลของแบบล่าสุด', 'Press Analyse to confirm the result of the latest model.', 'ກົດວິເຄາະເພື່ອຢືນຢັນຜົນລ່າສຸດ')}</div>}
        {row(tr('เสถียรภาพ', 'Stability', 'ສະຖຽນ'), res.stability.isStable ? tr('มั่นคง', 'Stable', 'ໝັ້ນຄົງ') : tr('ไม่มั่นคง', 'Unstable', 'ບໍ່ໝັ້ນຄົງ'), res.stability.isStable)}
        {row(tr('ชิ้นส่วน', 'Members', 'ຊິ້ນສ່ວນ'), String(members.length))}
        {row(tr('น้ำหนักเหล็ก', 'Steel weight', 'ນ້ຳໜັກເຫຼັກ'), `${kg(totals.totalSteelWeightKg)} kg`)}
        {row(tr('แรงลงหัวเสารวม (ใช้งาน)', 'Total service reaction', 'ແຮງລົງຫົວເສົາລວມ'), `${kg(totals.totalServiceDownKgf)} kgf`)}
        {row(tr('แรงถีบหัวเสาสูงสุด (ออกแบบ)', 'Largest factored thrust', 'ແຮງຖີບສູງສຸດ'), `${kg(maxThrust)} kgf`)}
        {row(tr('Max D/C', 'Max D/C'), res.maxDC.toFixed(2), res.maxDC <= 1)}
        <div className="step-list">
          {go(<IconViewIso />, tr('ดูแรงและการแอ่นตัวใน 3D', 'Forces and deflection in 3D', 'ເບິ່ງແຮງໃນ 3D'), () => onTab('3d'))}
          {go(<IconReaction />, tr('ดูแรงลงหัวเสาบนแปลน', 'Reactions on the plan', 'ເບິ່ງແຮງລົງຫົວເສົາ'), () => onTab('2d'))}
        </div>
      </section>
    );
  }

  if (step === 'design') {
    const ok = res.allPass && base.pass;
    return (
      <section>
        {head(<IconAuto />, 'ออกแบบหน้าตัด', 'Section design', 'ອອກແບບໜ້າຕັດ')}
        <table className="step-table">
          <thead><tr><th>{tr('ชิ้นส่วน', 'Member', 'ຊິ້ນສ່ວນ')}</th><th>{tr('หน้าตัด', 'Section', 'ໜ້າຕັດ')}</th><th className="num">D/C</th></tr></thead>
          <tbody>
            {groups.map(({ g, worst, fails }) => (
              <tr key={g} className={fails ? 'bad' : ''}>
                <td>
                  <button type="button" className="link-btn" title={tr('ดูชิ้นที่รับแรงมากสุดใน 3D', 'Show the worst one in 3D', 'ເບິ່ງຊິ້ນທີ່ຮັບແຮງຫຼາຍສຸດ')} onClick={() => { onSelect(worst.id); onTab('3d'); }}>
                    {tr(GROUP_INFO[g].th, GROUP_INFO[g].en)}
                  </button>
                </td>
                <td>
                  {worst.secId}
                  {fails > 0 && <small> {tr(`ไม่ผ่าน ${fails} ชิ้น`, `${fails} fail`, `ບໍ່ຜ່ານ ${fails}`)}{worst.dc <= 1 && tr(' (แอ่นตัวหรือความชะลูด)', ' (deflection or slenderness)', ' (ແອ່ນຕົວ ຫຼື ຄວາມຊະລູດ)')}</small>}
                </td>
                <td className="num"><strong className={fails ? 'bad' : 'ok'}>{worst.dc.toFixed(2)}</strong></td>
              </tr>
            ))}
            <tr className={base.pass ? '' : 'bad'}>
              <td>{tr('แผ่นหัวเสา', 'Base plate', 'ແຜ່ນຫົວເສົາ')}</td>
              <td>{base.inp.plateB}×{base.inp.plateN}×{base.inp.plateT} · {base.inp.nBolts}-M{base.inp.boltD}</td>
              <td className="num"><strong className={base.pass ? 'ok' : 'bad'}>{base.dc.toFixed(2)}</strong></td>
            </tr>
          </tbody>
        </table>
        {truss && !truss.result.deflPass && (
          <div className="warn-box">{tr(`แอ่นตัว ${truss.result.deflCm.toFixed(2)} ซม. เกิน ${truss.result.deflAllowCm.toFixed(2)} ซม.`, `Deflection ${truss.result.deflCm.toFixed(2)} cm is over ${truss.result.deflAllowCm.toFixed(2)} cm`)}</div>
        )}
        <div className="step-list">
          <button type="button" className={`btn step-go ${res.allPass ? '' : 'btn-primary'}`} disabled={busy} onClick={onAuto}>
            <IconAuto /><span>{tr('ออกแบบหน้าตัดอัตโนมัติ', 'Design sections automatically', 'ອອກແບບໜ້າຕັດອັດຕະໂນມັດ')}<small>{tr('เลือกหน้าตัดให้ผ่าน AISC 360-22 ทุกกลุ่ม', 'Picks sections that pass AISC 360-22', 'ເລືອກໜ້າຕັດໃຫ້ຜ່ານ AISC 360-22')}</small></span>
          </button>
          {!base.pass && fix && go(<IconBolts />, fix.enlarged
              ? tr(`ขยายหัวเสาเป็น ${fix.base.colB}×${fix.base.colN} ซม.`, `Enlarge the column head to ${fix.base.colB}×${fix.base.colN} cm`, `ຂະຫຍາຍຫົວເສົາເປັນ ${fix.base.colB}×${fix.base.colN} ຊມ`)
              : tr('หาขนาดแผ่นเหล็กและโบลต์ให้ผ่าน', 'Size the plate and rods', 'ຫາຂະໜາດແຜ່ນເຫຼັກ'),
            () => onBase(fix.base),
            fix.enlarged ? tr(`เสาเดิม ${base.inp.colB}×${base.inp.colN} ซม. รับแรงถีบไม่พอ เสาจริงต้องใหญ่ตามนี้ด้วย`, `${base.inp.colB}×${base.inp.colN} cm cannot take the thrust. The real column must match.`, 'ເສົາເດີມຮັບແຮງບໍ່ພໍ') : undefined)}
          {ok && !ready && go(<IconRatio />, tr('ใช้หน้าตัดชุดนี้', 'Keep these sections', 'ໃຊ້ໜ້າຕັດຊຸດນີ້'), onAcceptDesign)}
        </div>
        {!base.pass && (!fix || fix.enlarged) && (
          <div className="support-note">
            {tr('อีกทางคือลดแรงถีบ: ในขั้นจุดรองรับ เลือก Pin ฝั่งหนึ่ง Roller ฝั่งตรงข้าม หรือเพิ่มเสา', 'Or reduce the thrust: in the Supports step use pin on one side and roller on the other, or add columns.', 'ຫຼືຫຼຸດແຮງຖີບໃນຂັ້ນຈຸດຮອງຮັບ')}
          </div>
        )}
        {base.isDefault && <div className="support-note">{tr('หัวเสายังเป็นขนาดที่โปรแกรมเสนอ กรุณายืนยันในขั้นจุดรองรับ', 'The column head is still the proposed size. Confirm it in the Supports step.')}</div>}
      </section>
    );
  }

  if (step === 'report') {
    return (
      <section>
        {head(<IconReport />, 'รายการคำนวณ', 'Calculation report', 'ລາຍການຄຳນວນ')}
        <ProjectFields inp={inp} onChange={onInput} />
        <div className="support-note">{tr('ชื่อเหล่านี้จะขึ้นบนปกรายการคำนวณและกรอบแบบทุกแผ่น', 'These go on the report cover and every drawing title block.', 'ຊື່ເຫຼົ່ານີ້ຈະຂຶ້ນໃນໜ້າປົກ ແລະແບບທຸກແຜ່ນ')}</div>
        <div className="step-list">{go(<IconPrint />, tr('พิมพ์ / บันทึก PDF (A4)', 'Print / save PDF (A4)', 'ພິມ / ບັນທຶກ PDF (A4)'), out.printReport, undefined, true)}</div>
      </section>
    );
  }

  if (step === 'drawing') {
    return (
      <section>
        {head(<IconSheets />, 'แบบก่อสร้าง', 'Construction drawings', 'ແບບກໍ່ສ້າງ')}
        <ProjectFields inp={inp} onChange={onInput} />
        <div className="support-note">
          {tr('ตรวจแบบทุกแผ่นด้านขวาก่อน แล้วกดพิมพ์ เลือก "บันทึกเป็น PDF" กระดาษ A3 แนวนอน ขนาดจริง 100% มาตราส่วนจึงจะตรง', 'Check every sheet on the right first. Then print, choose "Save as PDF", A3 landscape at 100% so the scale is true.', 'ກວດແບບທຸກແຜ່ນກ່ອນ ແລ້ວພິມເປັນ PDF ຂະໜາດ A3 100%')}
        </div>
        <div className="step-list">{go(<IconPrint />, tr('พิมพ์ / บันทึก PDF (A3)', 'Print / save PDF (A3)', 'ພິມ / ບັນທຶກ PDF (A3)'), out.printSheets, undefined, true)}</div>
      </section>
    );
  }

  return (
    <section>
      {head(<IconExport />, 'ส่งออกไฟล์', 'Export files', 'ສົ່ງອອກໄຟລ໌')}
      <div className="step-list">
        {go(<IconSpreadsheet />, tr('BOQ Excel (.xlsx)', 'BOQ Excel (.xlsx)'), out.excel, tr('ปริมาณเหล็ก รายการชิ้นส่วน และแผนตัด มีสูตรในตาราง', 'Quantities, member list and cutting plan, with live formulas', 'ປະລິມານເຫຼັກ ລາຍການຊິ້ນສ່ວນ ແລະແຜນຕັດ'), true)}
        {go(<IconSketchUp />, tr('SketchUp (.skp)', 'SketchUp (.skp)'), out.skp, tr('แยก tag และกลุ่มตามชนิดชิ้นส่วน ทุกท่อนมีชื่อ', 'A tag and group for each member type, every piece named', 'ແຍກ tag ແລະກຸ່ມ ທຸກທ່ອນມີຊື່'), true)}
        {go(<IconDrawing />, tr('AutoCAD 2D (.dxf)', 'AutoCAD 2D (.dxf)'), () => out.dxf(false))}
        {go(<IconViewIso />, tr('AutoCAD 3D (.dxf)', 'AutoCAD 3D (.dxf)'), () => out.dxf(true))}
        {go(<IconBim />, tr('Revit / BIM (.ifc)', 'Revit / BIM (.ifc)'), out.ifc)}
        {go(<IconReaction />, tr('แรงหัวเสาไป RC-FloorFEM (.json)', 'Reactions for RC-FloorFEM (.json)', 'ແຮງຫົວເສົາໄປ RC-FloorFEM (.json)'), out.reactions)}
        {go(<IconSpreadsheet />, tr('BOQ (.csv)', 'BOQ (.csv)'), out.csv)}
        {go(<IconCode />, tr('ไฟล์โครงการ (.json)', 'Project file (.json)', 'ໄຟລ໌ໂຄງການ (.json)'), out.projectFile)}
      </div>
    </section>
  );
}
