import React from 'react';
import { RELEASE_KINDS, RELEASE_NOTES } from '../data/releaseNotes';
import { STARTERS, type Starter } from '../data/starters';
import { useI18n } from '../i18n/I18nContext';
import { IconClose, IconDrawing, IconGuide, IconNewFile, IconNews, IconRatio, IconSketch, IconStart } from './icons';

/** Small plan or elevation, enough to tell the samples apart */
const SHAPES: Record<string, string> = {
  hip: 'M8 10h64v36H8zM8 10l18 18h28l18-18M8 46l18-18M54 28l18 18',
  gable: 'M8 10h64v36H8zM8 28h64M24 10v36M40 10v36M56 10v36',
  L: 'M8 6h64v20H34v24H8zM8 6l13 10h51M21 16v34M34 26 21 16',
  leanto: 'M12 40V14l56 12v14M12 14l56 12M12 40h56',
  pratt: 'M6 42h68L40 12zM40 12v30M23 27v15M57 27v15M23 27l17 15 17-15',
  warehouse: 'M6 44V26l34-14 34 14v18M6 26h68M20 20v6M40 12v14M60 20v6M6 26l14-6 20 6 20-6 14 6',
};

export const QuickStartModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onPick: (s: Starter) => void;
  onNewProject: () => void;
  onOpenGuide: () => void;
}> = ({ open, onClose, onPick, onNewProject, onOpenGuide }) => {
  const { tr } = useI18n();
  if (!open) return null;
  const steps = [
    { icon: <IconSketch />, name: tr('วาดหรือเลือกรูปทรง', 'Draw or pick a shape', 'ແຕ້ມ ຫຼື ເລືອກຮູບຊົງ'), text: tr('ลากขอบหลังคา วางเสา เลือกวัสดุ หน้าตัด และแรง', 'Drag out the roof, place columns, then set material, sections and loads', 'ລາກຂອບຫຼັງຄາ ວາງເສົາ ເລືອກວັດສະດຸ ໜ້າຕັດ ແລະ ແຮງ') },
    { icon: <IconRatio />, name: tr('กดวิเคราะห์และออกแบบ', 'Analyse and design', 'ກົດວິເຄາະ ແລະ ອອກແບບ'), text: tr('โปรแกรมหาแรงแบบ 3D และเลือกหน้าตัดที่ผ่านให้', 'The 3D solver finds the forces and picks sections that pass', 'ໂປຣແກຣມຫາແຮງແບບ 3D ແລະ ເລືອກໜ້າຕັດທີ່ຜ່ານໃຫ້') },
    { icon: <IconDrawing />, name: tr('ตรวจแล้วส่งออก', 'Check and export', 'ກວດແລ້ວສົ່ງອອກ'), text: tr('รายการคำนวณ PDF หรือ Word แบบ A3 DXF BOQ และ SketchUp', 'Report in PDF or Word, A3 drawings, DXF, BOQ and SketchUp', 'ລາຍການຄຳນວນ PDF ຫຼື Word ແບບ A3 DXF BOQ ແລະ SketchUp') },
  ];
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="quickStartTitle" style={{ width: 'min(720px, 95vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong id="quickStartTitle" className="with-icon"><IconStart /> {tr('เริ่มใช้งานเร็ว', 'Quick start', 'ເລີ່ມໃຊ້ງານໄວ')}</strong>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close', 'ປິດ')}><IconClose /></button>
        </div>
        <div className="modal-body start-body">
          <ol className="start-steps">
            {steps.map((s, i) => (
              <li key={i}>
                <strong className="with-icon">{s.icon} {i + 1}. {s.name}</strong>
                <span>{s.text}</span>
              </li>
            ))}
          </ol>
          <div className="sec-heading">{tr('เปิดตัวอย่างแล้วแก้เป็นงานของคุณ', 'Open a sample and make it yours', 'ເປີດຕົວຢ່າງແລ້ວແກ້ເປັນງານຂອງທ່ານ')}</div>
          <div className="start-grid">
            {STARTERS.map((s) => (
              <button key={s.id} type="button" className="start-card" onClick={() => onPick(s)}>
                <svg viewBox="0 0 80 56" aria-hidden="true"><path d={SHAPES[s.id]} /></svg>
                <span><strong>{tr(...s.name)}</strong><small>{tr(...s.detail)}</small></span>
              </button>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={onOpenGuide}><IconGuide /> {tr('คู่มือเต็ม', 'Full guide', 'ຄູ່ມືເຕັມ')}</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onNewProject}><IconNewFile /> {tr('เริ่มโครงการใหม่', 'Start a new project', 'ເລີ່ມໂຄງການໃໝ່')}</button>
        </div>
      </div>
    </div>
  );
};

const DATE_LOCALE = { th: 'th-TH', en: 'en-GB', lo: 'lo-LA' } as const;

export const WhatsNewModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { locale, tr } = useI18n();
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="whatsNewTitle" style={{ width: 'min(560px, 95vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong id="whatsNewTitle" className="with-icon"><IconNews /> {tr('มีอะไรใหม่', "What's new", 'ມີຫຍັງໃໝ່')}</strong>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close', 'ປິດ')}><IconClose /></button>
        </div>
        <div className="modal-body">
          {RELEASE_NOTES.map((r) => (
            <section key={r.id}>
              <div className="sec-heading">{r.version} · {new Date(`${r.date}T00:00:00`).toLocaleDateString(DATE_LOCALE[locale], { day: 'numeric', month: 'long', year: 'numeric' })}</div>
              <ul className="news-list">
                {r.changes.map((c) => (
                  <li key={c.title[1]}>
                    <span className={`news-kind ${c.kind}`}>{tr(...RELEASE_KINDS[c.kind])}</span>
                    <div><strong>{tr(...c.title)}</strong><p>{tr(...c.detail)}</p></div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>{tr('เข้าใจแล้ว', 'Got it', 'ເຂົ້າໃຈແລ້ວ')}</button>
        </div>
      </div>
    </div>
  );
};
