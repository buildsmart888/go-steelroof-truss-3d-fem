import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RoofModel } from '../engine/fem3dSolver';
import { BOOK_CSS, measureBlocks } from '../engine/bookLayout';
import { buildBook, buildStandaloneReportDocument, renderBook, type BookLang } from '../engine/steelReportGenerator';
import { useI18n } from '../i18n/I18nContext';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type { RoofAnalysisResult, TrussAnalysisResult, TrussModel } from '../types/steel';
import { IconCode, IconGuide, IconPrint, IconReport, IconSummary } from './icons';

interface ReportA4Props {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  exchange: RoofReactionsV1;
}

/** Width of an A4 page with its border, in CSS pixels */
const PAGE_PX = 796;

export default function ReportA4({ mode, roofModel, roofResult, trussModel, trussResult, exchange }: ReportA4Props) {
  const { tr, locale } = useI18n();
  const [detailed, setDetailed] = useState(true);
  const [lang, setLang] = useState<BookLang>(locale === 'en' ? 'en' : 'th');
  useEffect(() => setLang(locale === 'en' ? 'en' : 'th'), [locale]);

  const stage = useRef<HTMLDivElement>(null);
  const [fonts, setFonts] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pages, setPages] = useState({ html: '', pages: 0 });

  const book = useMemo(
    () => buildBook({ mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed, lang }),
    [mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed, lang]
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

  const handleExportHtml = () => {
    const doc = buildStandaloneReportDocument(pages.html, exchange.projectName, lang);
    const url = URL.createObjectURL(new Blob([doc], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exchange.projectName.replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_')}_CalcBook.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
          <button type="button" className="btn btn-sm" onClick={handleExportHtml}>
            <IconCode /> HTML
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => window.print()}>
            <IconPrint /> {tr('พิมพ์ / PDF (A4)', 'Print / PDF')}
          </button>
        </div>
      </div>

      <div className="a4-pages" style={{ zoom }} dangerouslySetInnerHTML={{ __html: pages.html }} />
    </div>
  );
}
