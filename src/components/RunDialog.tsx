import { allGood, isRunning, type RunFlow, type RunStage } from '../engine/runFlow';
import { useI18n } from '../i18n/I18nContext';
import { IconAuto, IconClose, IconPass, IconRatio, IconWarning } from './icons';

/** Name of a stage while it runs and once it is done */
const STAGE: Record<RunStage, { run: [string, string, string]; done: [string, string, string] }> = {
  model: { run: ['กำลังสร้างแบบจำลอง', 'Building the model', 'ກຳລັງສ້າງແບບຈຳລອງ'], done: ['สร้างแบบจำลองเสร็จ', 'Model built', 'ສ້າງແບບຈຳລອງແລ້ວ'] },
  analyse: { run: ['กำลังวิเคราะห์แรง', 'Analysing the forces', 'ກຳລັງວິເຄາະແຮງ'], done: ['วิเคราะห์เสร็จ', 'Analysed', 'ວິເຄາະແລ້ວ'] },
  design: { run: ['กำลังออกแบบหน้าตัด', 'Designing the sections', 'ກຳລັງອອກແບບໜ້າຕັດ'], done: ['ออกแบบหน้าตัดเสร็จ', 'Sections designed', 'ອອກແບບໜ້າຕັດແລ້ວ'] },
  base: { run: ['กำลังออกแบบแผ่นหัวเสา โบลต์ และรอยเชื่อม', 'Designing plates, rods and welds', 'ກຳລັງອອກແບບແຜ່ນຫົວເສົາ'], done: ['ออกแบบแผ่นหัวเสาเสร็จ', 'Plates designed', 'ອອກແບບແຜ່ນຫົວເສົາແລ້ວ'] },
};
/** The Analyse button checks sections and does not change them */
const CHECK: { run: [string, string, string]; done: [string, string, string] } = {
  run: ['กำลังตรวจหน้าตัดเหล็ก', 'Checking the sections', 'ກຳລັງກວດໜ້າຕັດ'], done: ['ตรวจหน้าตัดเสร็จ', 'Sections checked', 'ກວດໜ້າຕັດແລ້ວ'],
};

interface RunDialogProps {
  flow: RunFlow | null;
  auto: boolean;
  onAuto: (on: boolean) => void;
  onClose: () => void;
  onDesign: () => void;
  onIssues: () => void;
  onBase: () => void;
}

export default function RunDialog({ flow, auto, onAuto, onClose, onDesign, onIssues, onBase }: RunDialogProps) {
  const { tr } = useI18n();
  if (!flow) return null;
  const running = isRunning(flow);
  const s = flow.summary;
  const good = s && allGood(s);
  const time = (ms?: number) => (ms === undefined ? '' : ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
  const title = running
    ? flow.kind === 'analyse' ? tr('กำลังวิเคราะห์โครงสร้าง', 'Analysing the structure', 'ກຳລັງວິເຄາະໂຄງສ້າງ') : tr('กำลังออกแบบโครงสร้าง', 'Designing the structure', 'ກຳລັງອອກແບບໂຄງສ້າງ')
    : flow.error !== undefined ? tr('ทำไม่สำเร็จ', 'Not finished', 'ບໍ່ສຳເລັດ')
    : good ? tr('เสร็จแล้ว ผ่านทุกรายการ', 'Done, everything passes', 'ສຳເລັດ ຜ່ານທຸກລາຍການ') : tr('เสร็จแล้ว แต่ยังมีจุดที่ต้องแก้', 'Done, with points to fix', 'ສຳເລັດ ແຕ່ຍັງມີຈຸດຕ້ອງແກ້');
  return (
    <div className="modal-backdrop" onClick={running ? undefined : onClose}>
      <div className="modal-card run-dialog" role="dialog" aria-modal="true" aria-label={title} aria-busy={running} onClick={(e) => e.stopPropagation()}>
        <div className="run-head">
          {running ? <span className="run-spin" aria-hidden /> : <span className={`run-mark ${good ? 'ok' : 'bad'}`}>{good ? <IconPass /> : <IconWarning />}</span>}
          <strong role="status">{title}</strong>
          {!running && <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>}
        </div>
        <ol className="run-line">
          {flow.stages.map(({ id, state, ms }) => {
            const words = id === 'design' && flow.kind === 'analyse' ? CHECK : STAGE[id];
            return (
              <li key={id} className={state}>
                <span className="run-dot">{state === 'done' ? <IconPass /> : state === 'fail' ? <IconWarning /> : null}</span>
                <span>{tr(...(state === 'done' ? words.done : words.run))}</span>
                <small>{time(ms)}</small>
              </li>
            );
          })}
        </ol>
        {flow.error !== undefined && <div className="warn-box" role="alert">{flow.error}</div>}
        {s && (
          <>
            <div className="kpi-row run-kpi">
              <div className="kpi"><div className="kpi-label">{tr('เสถียรภาพ', 'Stability')}</div><div className={`kpi-val ${s.stable ? 'ok' : 'bad'}`}>{s.stable ? tr('มั่นคง', 'Stable', 'ໝັ້ນຄົງ') : tr('ไม่มั่นคง', 'Unstable', 'ບໍ່ໝັ້ນຄົງ')}</div></div>
              <div className="kpi"><div className="kpi-label">Max D/C</div><div className={`kpi-val ${s.fails ? 'bad' : 'ok'}`}>{s.maxDC.toFixed(2)}</div></div>
              <div className="kpi"><div className="kpi-label">{tr('แผ่นหัวเสา', 'Base plate', 'ແຜ່ນຫົວເສົາ')} D/C</div><div className={`kpi-val ${s.basePass ? 'ok' : 'bad'}`}>{s.baseDC.toFixed(2)}</div></div>
              <div className="kpi"><div className="kpi-label">{tr('น้ำหนักเหล็ก', 'Steel weight', 'ນ້ຳໜັກເຫຼັກ')}</div><div className="kpi-val">{Math.round(s.weightKg).toLocaleString('en-US')} kg</div></div>
            </div>
            <ul className="run-notes">
              {s.changed > 0 && <li>{tr(`เปลี่ยนหน้าตัดให้ ${s.changed} กลุ่ม`, `${s.changed} groups got a new section`, `ປ່ຽນໜ້າຕັດ ${s.changed} ກຸ່ມ`)}</li>}
              {flow.kind === 'auto' && s.changed === 0 && s.fails === 0 && <li>{tr('หน้าตัดเดิมเหมาะสมแล้ว ไม่ได้เปลี่ยน', 'The present sections are already suitable, nothing changed', 'ໜ້າຕັດເດີມເໝາະສົມແລ້ວ')}</li>}
              {s.baseChanged && <li>{tr('หาขนาดแผ่นหัวเสาและโบลต์ให้ใหม่', 'The plate and rods were sized again', 'ຫາຂະໜາດແຜ່ນຫົວເສົາໃຫ້ໃໝ່')}</li>}
              {s.fails > 0 && <li className="bad">{flow.kind === 'analyse'
                ? tr(`มี ${s.fails} ชิ้นที่ยังไม่ผ่าน`, `${s.fails} members do not pass yet`, `ມີ ${s.fails} ຊິ້ນທີ່ຍັງບໍ່ຜ່ານ`)
                : tr(`ยังไม่ผ่าน ${s.fails} ชิ้น ลองลดช่วงพาด เพิ่มเสา หรือเพิ่มความลึกโครง`, `${s.fails} members still fail. Shorten the span, add columns or make the truss deeper.`, `ຍັງບໍ່ຜ່ານ ${s.fails} ຊິ້ນ ລອງຫຼຸດຊ່ວງ ຫຼື ເພີ່ມເສົາ`)}</li>}
              {s.overridden > 0 && <li className="bad">{tr(`ในนั้น ${s.overridden} ชิ้นคุณตั้งหน้าตัดเอง โปรแกรมจึงไม่เปลี่ยนให้`, `${s.overridden} of them have a section you picked, so they were left alone`, `ໃນນັ້ນ ${s.overridden} ຊິ້ນທ່ານຕັ້ງໜ້າຕັດເອງ`)}</li>}
              {!s.basePass && <li className="bad">{s.enlargeTo
                ? tr(`แผ่นหัวเสาไม่ผ่านบนเสานี้ ต้องขยายหัวเสาเป็น ${s.enlargeTo}×${s.enlargeTo} ซม. หรือลดแรงถีบ`, `The plate fails on this column: it needs a ${s.enlargeTo}×${s.enlargeTo} cm head, or less thrust`, `ແຜ່ນຫົວເສົາບໍ່ຜ່ານ ຕ້ອງຂະຫຍາຍຫົວເສົາເປັນ ${s.enlargeTo}×${s.enlargeTo} ຊມ.`)
                : tr('แผ่นหัวเสายังไม่ผ่าน', 'The column-head plate does not pass', 'ແຜ່ນຫົວເສົາຍັງບໍ່ຜ່ານ')}</li>}
            </ul>
          </>
        )}
        <div className="run-foot">
          <label className="check-row"><input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} /> {tr('วิเคราะห์ให้อัตโนมัติทุกครั้งที่แก้แบบ', 'Analyse automatically after every change', 'ວິເຄາະອັດຕະໂນມັດທຸກຄັ້ງທີ່ແກ້ແບບ')}</label>
          {s && (
            <div className="run-actions">
              {s.fails > 0 && <button type="button" className="btn btn-sm" onClick={onIssues}>{tr('ดูชิ้นที่ไม่ผ่าน', 'Show what fails', 'ເບິ່ງຊິ້ນທີ່ບໍ່ຜ່ານ')}</button>}
              {s.fails > 0 && flow.kind === 'analyse' && s.stable
                ? <button type="button" className="btn btn-sm btn-primary" onClick={onDesign}><IconAuto /> {tr('ออกแบบหน้าตัดให้ผ่าน', 'Design sections that pass', 'ອອກແບບໜ້າຕັດໃຫ້ຜ່ານ')}</button>
                : !s.basePass && s.fails === 0
                ? <button type="button" className="btn btn-sm btn-primary" onClick={onBase}>{tr('ไปแก้แผ่นหัวเสา', 'Fix the base plate', 'ໄປແກ້ແຜ່ນຫົວເສົາ')}</button>
                : <button type="button" className="btn btn-sm btn-primary" onClick={onClose}><IconRatio /> {tr('ดูผล', 'See the result', 'ເບິ່ງຜົນ')}</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
