import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoqSummary } from '../engine/boqEngine';
import { buildDrawingSheets, SHEET_W, type DrawingInput, type SheetLang } from '../engine/drawingSheets';
import { buildSheetsDXF } from '../engine/sheetsDxf';
import { useI18n } from '../i18n/I18nContext';
import { IconDrawing, IconFit, IconPrint, IconSheets, IconZoomIn, IconZoomOut } from './icons';

interface DrawingSheetsProps extends Omit<DrawingInput, 'lang' | 'date' | 'boq'> {
  boq: BoqSummary;
  onPrint: () => void;
  onSaveSheet: (name: string, svg: string) => void;
  onSaveDxf: (dxf: string) => void;
}

/** Construction drawings, shown sheet by sheet before they are printed or saved as PDF */
export default function DrawingSheets({ onPrint, onSaveSheet, onSaveDxf, mode, roofModel, roofResult, trussModel, trussResult, boq }: DrawingSheetsProps) {
  const { tr, locale } = useI18n();
  const [lang, setLang] = useState<SheetLang>(locale === 'en' ? 'en' : 'th');
  const [zoom, setZoom] = useState(1);
  const [fitW, setFitW] = useState(900);
  const stage = useRef<HTMLDivElement>(null);
  const sheets = useMemo(
    () => buildDrawingSheets({ mode, roofModel, roofResult, trussModel, trussResult, boq, lang }),
    [mode, roofModel, roofResult, trussModel, trussResult, boq, lang]
  );
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setFitW(Math.max(280, Math.min(SHEET_W, el.clientWidth - 24)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const go = (no: string) => stage.current?.querySelector(`[data-sheet="${no}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });

  return (
    <div className="a4-stage sheet-stage" ref={stage}>
      {/* The drawings print on A3; every other view prints on A4 */}
      <style>{'@media print { @page { size: A3 landscape; margin: 0 } }'}</style>
      <div className="sheet-bar no-print">
        <span className="with-icon" style={{ fontWeight: 700 }}>
          <IconSheets /> {tr(`แบบก่อสร้าง ${sheets.length} แผ่น (A3)`, `${sheets.length} drawings (A3)`, `ແບບກໍ່ສ້າງ ${sheets.length} ແຜ່ນ (A3)`)}
        </span>
        <select aria-label={tr('ไปที่แผ่น', 'Go to sheet', 'ໄປທີ່ແຜ່ນ')} value="" onChange={(e) => go(e.target.value)}>
          <option value="">{tr('ไปที่แผ่น…', 'Go to sheet…', 'ໄປທີ່ແຜ່ນ…')}</option>
          {sheets.map((s) => <option key={s.no} value={s.no}>{s.no} {s.title}</option>)}
        </select>
        <select aria-label={tr('ภาษาของแบบ', 'Language of the drawings', 'ພາສາຂອງແບບ')} value={lang} onChange={(e) => setLang(e.target.value as SheetLang)}>
          <option value="th">ไทย</option>
          <option value="en">English</option>
        </select>
        <span className="sheet-zoom">
          <button type="button" className="btn btn-sm btn-icon" aria-label={tr('ย่อ', 'Zoom out', 'ຫຍໍ້')} disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}><IconZoomOut /></button>
          <button type="button" className="btn btn-sm btn-icon" aria-label={tr('พอดีจอ', 'Fit width', 'ພໍດີຈໍ')} onClick={() => setZoom(1)}><IconFit /></button>
          <button type="button" className="btn btn-sm btn-icon" aria-label={tr('ขยาย', 'Zoom in', 'ຂະຫຍາຍ')} disabled={zoom >= 5} onClick={() => setZoom((z) => Math.min(5, z * 1.25))}><IconZoomIn /></button>
        </span>
        <button type="button" className="btn btn-sm" title={tr('ทุกแผ่นในไฟล์เดียว หน่วย มม. บนกระดาษ A3', 'All sheets in one file, in mm on A3 paper', 'ທຸກແຜ່ນໃນໄຟລ໌ດຽວ ໜ່ວຍ ມມ. ເທິງເຈ້ຍ A3')} onClick={() => onSaveDxf(buildSheetsDXF(sheets, mode))}>
          <IconDrawing /> DXF
        </button>
        <button type="button" className="btn btn-sm btn-primary" onClick={onPrint}>
          <IconPrint /> {tr('พิมพ์ / บันทึก PDF', 'Print / save PDF', 'ພິມ / ບັນທຶກ PDF')}
        </button>
      </div>
      {sheets.map((s) => (
        <figure key={s.no} className="draw-sheet" data-sheet={s.no} style={{ width: fitW * zoom }}>
          <figcaption className="no-print">
            <span><strong>{s.no}</strong> {s.title}{s.scale && ` · ${s.scale}`}</span>
            <button type="button" className="btn btn-sm" onClick={() => onSaveSheet(s.no, s.svg)}><IconDrawing /> SVG</button>
          </figcaption>
          <div dangerouslySetInnerHTML={{ __html: s.svg }} />
        </figure>
      ))}
    </div>
  );
}
