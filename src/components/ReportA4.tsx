import { useMemo, useState } from 'react';
import type { RoofModel } from '../engine/fem3dSolver';
import {
  buildStandaloneReportDocument,
  buildSteelFullCalcReportHTML,
} from '../engine/steelReportGenerator';
import { useI18n } from '../i18n/I18nContext';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type {
  RoofAnalysisResult,
  TrussAnalysisResult,
  TrussModel,
} from '../types/steel';
import { IconCode, IconGuide, IconPrint, IconReport, IconSummary } from './icons';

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
  const { tr } = useI18n();
  const [detailed, setDetailed] = useState(true);

  const reportHtml = useMemo(
    () =>
      buildSteelFullCalcReportHTML({
        mode,
        roofModel,
        roofResult,
        trussModel,
        trussResult,
        exchange,
        detailed,
      }),
    [mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed]
  );

  const handleExportHtml = () => {
    const doc = buildStandaloneReportDocument(reportHtml, exchange.projectName);
    const blob = new Blob([doc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exchange.projectName.replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_')}_CalcBook.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="a4-stage">
      <div className="a4-bar no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5 }}>
          <IconGuide />
          <span>{tr('รายการคำนวณโครงสร้างเหล็ก (Full Calculation Book)', 'Full Structural Calculation Book')}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn-sm ${detailed ? 'active' : ''}`}
            onClick={() => setDetailed(true)}
          >
            <IconReport /> {tr('เต็มเล่ม (แทนค่าสมการ)', 'Full Math')}
          </button>
          <button
            type="button"
            className={`btn-sm ${!detailed ? 'active' : ''}`}
            onClick={() => setDetailed(false)}
          >
            <IconSummary /> {tr('สรุปย่อ', 'Summary')}
          </button>
          <button type="button" className="btn btn-sm" onClick={handleExportHtml}>
            <IconCode /> HTML
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => window.print()}>
            <IconPrint /> {tr('พิมพ์ / PDF (A4)', 'Print / PDF')}
          </button>
        </div>
      </div>

      <div dangerouslySetInnerHTML={{ __html: reportHtml }} />
    </div>
  );
}
