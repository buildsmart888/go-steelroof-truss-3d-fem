import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BookSetup } from '../engine/bookSetup';
import type { RoofModel } from '../engine/fem3dSolver';
import { BOOK_CSS, measureBlocks } from '../engine/bookLayout';
import { buildBook, buildStandaloneReportDocument, renderBook, type BookLang } from '../engine/steelReportGenerator';
import { useI18n } from '../i18n/I18nContext';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type { RoofAnalysisResult, TrussAnalysisResult, TrussModel } from '../types/steel';
import BookSetupPanel from './BookSetupPanel';
import { downloadFile } from './download';
import { IconCode, IconGuide, IconPrint, IconReport, IconSettings, IconSummary, IconWord } from './icons';

interface ReportA4Props {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  exchange: RoofReactionsV1;
  setup?: BookSetup;
  onSetup: (next: BookSetup) => void;
  onNotify: (text: string, type?: 'info' | 'success' | 'error') => void;
}

/** Width of an A4 page with its border, in CSS pixels */
const PAGE_PX = 796;
const NO_SETUP: BookSetup = {};

export default function ReportA4({ mode, roofModel, roofResult, trussModel, trussResult, exchange, setup = NO_SETUP, onSetup, onNotify }: ReportA4Props) {
  const { tr, locale } = useI18n();
  const [detailed, setDetailed] = useState(true);
  const [lang, setLang] = useState<BookLang>(locale === 'en' ? 'en' : 'th');
  useEffect(() => setLang(locale === 'en' ? 'en' : 'th'), [locale]);

  const [arrange, setArrange] = useState(false);
  const [writing, setWriting] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [fonts, setFonts] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pages, setPages] = useState({ html: '', pages: 0 });

  const book = useMemo(
    () => buildBook({ mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed, lang, setup }),
    [mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed, lang, setup]
  );

  // Page breaks come from the real height of every line, so they are measured again once the fonts are in
  useLayoutEffect(() => {
    if (stage.current) setPages(renderBook(book, measureBlocks(book.blocks, stage.current)));
  }, [book, fonts]);
  useEffect(() => {
    let live = true;
    void Promise.all([
      document.fonts.load('400 12px Sarabun', 'กA'), document.fonts.load('700 12px Sarabun', 'กA'),
      ...['KaTeX_Main', 'KaTeX_Math', 'KaTeX_Size1', 'KaTeX_Size2', 'KaTeX_Size3'].map((f) => document.fonts.load(`12px ${f}`)),
    ]).catch(() => undefined).then(() => live && setFonts(true));
    return () => {
      live = false;
    };
  }, []);

  // A page keeps its real layout on a phone and is only shown smaller
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => {
      const s = getComputedStyle(el);
      setZoom(Math.min(1, (el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) / PAGE_PX));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fileName = (ext: string) => `${exchange.projectName.replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_')}_CalcBook.${ext}`;
  const handleExportHtml = () =>
    downloadFile(fileName('html'), buildStandaloneReportDocument(pages.html, exchange.projectName, lang), 'text/html;charset=utf-8');
  const handleExportWord = async () => {
    setWriting(true);
    try {
      const [{ bookPictures, buildBookDocx }, { svgToPng }] = await Promise.all([import('../engine/docx'), import('./svgPng')]);
      const images = [];
      for (const svg of bookPictures(book)) images.push({ png: await svgToPng(svg) });
      downloadFile(fileName('docx'), (await buildBookDocx(book, images)) as BlobPart, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      onNotify(tr('สร้างไฟล์ Word แล้ว เมื่อ Word ถามให้อัปเดตฟิลด์ ตอบ ใช่ เพื่อใส่เลขหน้าในสารบัญ', 'Word file ready. When Word offers to update fields, answer Yes to number the contents.', 'ສ້າງໄຟລ໌ Word ແລ້ວ ເມື່ອ Word ຖາມໃຫ້ອັບເດດຟິວ ຕອບ ແມ່ນ ເພື່ອໃສ່ເລກໜ້າໃນສາລະບານ'), 'success');
    } catch (e) {
      console.error(e);
      onNotify(tr('สร้างไฟล์ Word ไม่สำเร็จ กรุณาลองอีกครั้ง', 'The Word file could not be made. Please try again.', 'ສ້າງໄຟລ໌ Word ບໍ່ສຳເລັດ ກະລຸນາລອງອີກຄັ້ງ'), 'error');
    } finally {
      setWriting(false);
    }
  };

  return (
    <div className="a4-stage" ref={stage}>
      <style>{BOOK_CSS}</style>
      <div className="a4-bar no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5 }}>
          <IconGuide />
          <span>{tr(`รายการคำนวณ ${pages.pages} หน้า`, `Calculation book, ${pages.pages} pages`)}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`btn-sm ${detailed ? 'active' : ''}`} onClick={() => setDetailed(true)}>
            <IconReport /> {tr('เต็มเล่ม (แทนค่าสมการ)', 'Full Math')}
          </button>
          <button type="button" className={`btn-sm ${!detailed ? 'active' : ''}`} onClick={() => setDetailed(false)}>
            <IconSummary /> {tr('สรุปย่อ', 'Summary')}
          </button>
          <select aria-label={tr('ภาษาของเล่มคำนวณ', 'Language of the book')} value={lang} onChange={(e) => setLang(e.target.value as BookLang)} style={{ width: 'auto' }}>
            <option value="th">ไทย</option>
            <option value="en">English</option>
          </select>
          <button type="button" className={`btn btn-sm ${arrange ? 'active' : ''}`} aria-expanded={arrange} onClick={() => setArrange((v) => !v)}>
            <IconSettings /> {tr('จัดเล่ม', 'Arrange', 'ຈັດເຫຼັ້ມ')}
          </button>
          <button type="button" className="btn btn-sm" disabled={writing} onClick={handleExportWord}>
            <IconWord /> {writing ? tr('กำลังสร้าง…', 'Writing…', 'ກຳລັງສ້າງ…') : 'Word'}
          </button>
          <button type="button" className="btn btn-sm" onClick={handleExportHtml}>
            <IconCode /> HTML
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => window.print()}>
            <IconPrint /> {tr('พิมพ์ / PDF (A4)', 'Print / PDF')}
          </button>
        </div>
      </div>

      {arrange && <BookSetupPanel chapters={book.chapters} setup={setup} onChange={onSetup} />}

      <div className="a4-pages" style={{ zoom }} dangerouslySetInnerHTML={{ __html: pages.html }} />
    </div>
  );
}
