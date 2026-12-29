import { useEffect, useRef, type ReactNode } from 'react';
import { STEPS, type StepId, type StepState } from '../engine/workflow';
import { useI18n } from '../i18n/I18nContext';
import { IconCaretRight, IconCheck, IconWarning } from './icons';

export const STEP_NAME: Record<StepId, [th: string, en: string, lo: string]> = {
  outline: ['ขอบเขต', 'Outline', 'ຂອບເຂດ'],
  shape: ['รูปแบบ', 'Shape', 'ຮູບແບບ'],
  material: ['วัสดุ', 'Material', 'ວັດສະດຸ'],
  support: ['จุดรองรับ', 'Supports', 'ຈຸດຮອງຮັບ'],
  section: ['หน้าตัด', 'Sections', 'ໜ້າຕັດ'],
  load: ['แรงกระทำ', 'Loads', 'ແຮງກະທຳ'],
  analyse: ['วิเคราะห์', 'Analyse', 'ວິເຄາະ'],
  design: ['ออกแบบ', 'Design', 'ອອກແບບ'],
  report: ['รายการคำนวณ', 'Report', 'ລາຍການຄຳນວນ'],
  drawing: ['แบบ PDF', 'Drawings', 'ແບບ PDF'],
  export: ['ส่งออก', 'Export', 'ສົ່ງອອກ'],
};

interface WorkflowBarProps {
  step: StepId;
  states: Record<StepId, StepState>;
  /** Every setting is shown at once instead of one step at a time */
  showAll: boolean;
  onStep: (s: StepId) => void;
  onShowAll: () => void;
  /** The one button that carries the work forward */
  action: { label: string; icon?: ReactNode; onClick: () => void; disabled?: boolean };
}

/** The order of work: outline, shape, material, supports, sections, loads, analyse, design, report, drawings, export */
export default function WorkflowBar({ step, states, showAll, onStep, onShowAll, action }: WorkflowBarProps) {
  const { tr } = useI18n();
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const [ol, li] = [list.current, list.current?.querySelector('[aria-current]')?.parentElement];
    if (ol && li) ol.scrollTo({ left: li.offsetLeft - (ol.clientWidth - li.offsetWidth) / 2, behavior: 'smooth' });
  }, [step]);
  const STATE_TEXT: Record<StepState, string> = {
    todo: tr('ยังไม่ทำ', 'to do', 'ຍັງບໍ່ເຮັດ'),
    done: tr('เสร็จแล้ว', 'done', 'ສຳເລັດ'),
    stale: tr('แบบเปลี่ยนแล้ว ต้องทำใหม่', 'model changed, do it again', 'ແບບປ່ຽນແລ້ວ ຕ້ອງເຮັດໃໝ່'),
    fix: tr('ต้องแก้ไข', 'needs fixing', 'ຕ້ອງແກ້ໄຂ'),
  };
  return (
    <nav className="workflow-bar no-print" aria-label={tr('ขั้นตอนทำงาน', 'Work steps', 'ຂັ້ນຕອນ')}>
      <ol ref={list}>
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              className={`wf-step ${states[s]} ${s === step ? 'current' : ''}`}
              aria-current={s === step ? 'step' : undefined}
              title={`${tr(...STEP_NAME[s])}: ${STATE_TEXT[states[s]]}`}
              onClick={() => onStep(s)}
            >
              <span className="wf-no">{states[s] === 'done' ? <IconCheck /> : states[s] === 'fix' ? <IconWarning /> : i + 1}</span>
              {tr(...STEP_NAME[s])}
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className={`btn btn-sm wf-all ${showAll ? 'active' : ''}`} aria-pressed={showAll} onClick={onShowAll}>
        {tr('ทุกหัวข้อ', 'All settings', 'ທຸກຫົວຂໍ້')}
      </button>
      <button id="btnNextStep" type="button" className="btn btn-primary wf-next" onClick={action.onClick} disabled={action.disabled}>
        {action.icon}
        <span>{action.label}</span>
        {!action.icon && <IconCaretRight />}
      </button>
    </nav>
  );
}
