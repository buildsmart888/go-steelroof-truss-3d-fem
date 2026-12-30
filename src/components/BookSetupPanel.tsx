import { useEffect, useState } from 'react';
import { BOOK_TEXT_MAX, FIXED_CHAPTERS, type BookSetup, type ChapterId } from '../engine/bookSetup';
import type { Book } from '../engine/steelReportGenerator';
import { useI18n } from '../i18n/I18nContext';

type TextKey = keyof typeof BOOK_TEXT_MAX;

/** Chapters, cover details and notes of the calculation book */
export default function BookSetupPanel({ chapters, setup, onChange }: { chapters: Book['chapters']; setup: BookSetup; onChange: (next: BookSetup) => void }) {
  const { tr } = useI18n();
  // Text goes to the book when the field is left, so the pages are not laid out again at every key
  const [text, setText] = useState(setup);
  useEffect(() => setText(setup), [setup]);
  const omit = setup.omit ?? [];
  const optional = chapters.filter((c) => !FIXED_CHAPTERS.includes(c.id));
  const keep = (ids: ChapterId[]) => onChange({ ...setup, omit: optional.map((c) => c.id).filter((id) => !ids.includes(id)) });

  const field = (key: TextKey, label: string, placeholder = '') => (
    <div>
      <label htmlFor={`book-${key}`}>{label}</label>
      <input id={`book-${key}`} value={text[key] ?? ''} maxLength={BOOK_TEXT_MAX[key]} placeholder={placeholder} onChange={(e) => setText({ ...text, [key]: e.target.value })} onBlur={() => text[key] !== setup[key] && onChange({ ...setup, [key]: text[key] })} />
    </div>
  );
  return (
    <div className="book-setup no-print">
      <fieldset>
        <legend>{tr('บทที่จะพิมพ์', 'Chapters to print', 'ບົດທີ່ຈະພິມ')}</legend>
        <div className="book-presets">
          <button type="button" className="btn btn-sm" onClick={() => keep(optional.map((c) => c.id))}>{tr('ครบทุกบท', 'All chapters', 'ຄົບທຸກບົດ')}</button>
          <button type="button" className="btn btn-sm" onClick={() => keep(['drawings', 'loads', 'members', 'secondary', 'system', 'base', 'signatures'])}>{tr('ยื่นขออนุญาต', 'Permit set', 'ຍື່ນຂໍອະນຸຍາດ')}</button>
          <button type="button" className="btn btn-sm" onClick={() => keep(['drawings', 'reactions', 'signatures'])}>{tr('ส่งผู้ออกแบบฐานราก', 'For the foundation designer', 'ສົ່ງຜູ້ອອກແບບຮາກຖານ')}</button>
        </div>
        <div className="book-chapters">
          {chapters.map((c) => {
            const fixed = FIXED_CHAPTERS.includes(c.id);
            return (
              <label key={c.id} title={fixed ? tr('บทนี้ต้องมีเสมอ เพราะใช้ตรวจเล่ม', 'Always printed: the book cannot be checked without it', 'ບົດນີ້ຕ້ອງມີສະເໝີ ເພາະໃຊ້ກວດເຫຼັ້ມ') : undefined}>
                <input type="checkbox" checked={c.included} disabled={fixed} onChange={(e) => onChange({ ...setup, omit: e.target.checked ? omit.filter((k) => k !== c.id) : [...omit, c.id] })} />
                <span>{c.name}</span>
              </label>
            );
          })}
        </div>
        <p className="hint">{tr('บทที่ไม่ได้พิมพ์จะมีชื่อบอกไว้ที่หน้าปก', 'Chapters left out are named on the cover.', 'ບົດທີ່ບໍ່ໄດ້ພິມຈະມີຊື່ບອກໄວ້ທີ່ໜ້າປົກ')}</p>
      </fieldset>
      <fieldset>
        <legend>{tr('หน้าปกและหมายเหตุ', 'Cover and notes', 'ໜ້າປົກ ແລະ ໝາຍເຫດ')}</legend>
        <div className="field-grid">
          {field('title', tr('ชื่อเล่ม', 'Title of the book', 'ຊື່ເຫຼັ້ມ'), tr('รายการคำนวณโครงสร้างเหล็ก', 'Structural Steel Calculations', 'ລາຍການຄຳນວນໂຄງສ້າງເຫຼັກ'))}
          {field('docNo', tr('เลขที่เอกสาร / ฉบับที่', 'Document no. / revision', 'ເລກທີເອກະສານ / ສະບັບທີ'))}
          {field('client', tr('เจ้าของโครงการ', 'Client', 'ເຈົ້າຂອງໂຄງການ'))}
          {field('location', tr('สถานที่ก่อสร้าง', 'Site', 'ສະຖານທີ່ກໍ່ສ້າງ'))}
        </div>
        <label htmlFor="book-notes">{tr('หมายเหตุของผู้ออกแบบ (พิมพ์ในบทเกณฑ์การออกแบบ)', "Designer's notes (printed under the design basis)", 'ໝາຍເຫດຂອງຜູ້ອອກແບບ (ພິມໃນບົດເກນການອອກແບບ)')}</label>
        <textarea id="book-notes" rows={3} maxLength={BOOK_TEXT_MAX.notes} value={text.notes ?? ''} onChange={(e) => setText({ ...text, notes: e.target.value })} onBlur={() => text.notes !== setup.notes && onChange({ ...setup, notes: text.notes })} />
      </fieldset>
    </div>
  );
}
