import { useMemo, useState } from 'react';
import { BASE_LIMITS, designRoofBase, designTrussBase, refitRoofBase, refitTrussBase } from '../engine/baseConnection';
import { SEC_MAP } from '../engine/sections';
import { PAD_MM, trussSupportDetails } from '../engine/supportDetail';
import { supportWords, trussSupportFigure } from '../engine/supportFigure';
import type { RoofRun, TrussRun } from '../engine/analysis';
import { useI18n } from '../i18n/I18nContext';
import type { BaseInputs } from '../types/steel';
import { IconAuto } from './icons';
import { NumberInput } from './NumberInput';

interface BasePanelProps {
  roof?: RoofRun;
  truss?: TrussRun;
  /** Detail as typed, ahead of the finished run */
  base?: BaseInputs;
  onChange: (base: BaseInputs) => void;
}

/** Column-head plate and anchor rods: one detail for every support, checked against all reactions */
export default function BasePanel({ roof, truss, base, onChange }: BasePanelProps) {
  const { tr } = useI18n();
  const [noFit, setNoFit] = useState(false);
  const design = useMemo(
    () => (roof ? designRoofBase(roof.model, roof.result, base) : designTrussBase(truss!.model, truss!.result, base)),
    [roof, truss, base]
  );
  const ends = useMemo(() => (truss ? trussSupportDetails(truss.model, truss.result, base) : []), [truss, base]);
  const g = design.inp;
  const set = (patch: Partial<BaseInputs>) => {
    setNoFit(false);
    onChange({ ...g, ...patch });
  };
  const auto = () => {
    const fit = roof ? refitRoofBase(roof.model, roof.result, g) : refitTrussBase(truss!.model, truss!.result, g);
    setNoFit(!fit);
    if (fit) onChange(fit);
  };
  const worst = design.checks.reduce((a, c) => (c.ratio > a.ratio ? c : a), design.checks[0]);
  const num = (key: keyof typeof BASE_LIMITS, name: string, step = '1') => (
    <div>
      <label>{name}</label>
      <NumberInput step={step} value={g[key]} limits={BASE_LIMITS[key]} onCommit={(v) => set({ [key]: v })} />
    </div>
  );

  return (
    <div className="support-panel">
      <div className="field-grid">
        {num('colB', tr('หัวเสากว้าง B (ซม.)', 'Column head B (cm)'))}
        {num('colN', tr('หัวเสายาว N (ซม.)', 'Column head N (cm)'))}
        {num('fc', tr("คอนกรีต f'c (ksc)", "Concrete f'c (ksc)"), '10')}
        {num('hef', tr('ระยะฝังโบลต์ (ซม.)', 'Embedment (cm)'))}
        {num('plateB', tr('แผ่นเหล็กกว้าง B (ซม.)', 'Plate B (cm)'))}
        {num('plateN', tr('แผ่นเหล็กยาว N (ซม.)', 'Plate N (cm)'))}
        {num('plateT', tr('แผ่นเหล็กหนา (มม.)', 'Plate thickness (mm)'))}
        {num('boltEdge', tr('โบลต์ถึงขอบแผ่น (ซม.)', 'Rod to plate edge (cm)'), '0.5')}
        <div>
          <label>{tr('โบลต์', 'Rods')}</label>
          <select value={`${g.nBolts}x${g.boltD}`} onChange={(e) => {
            const [n, d] = e.target.value.split('x').map(Number);
            set({ nBolts: n as BaseInputs['nBolts'], boltD: d as BaseInputs['boltD'] });
          }}>
            {[2, 4].flatMap((n) => [12, 16, 20, 24, 30].map((d) => <option key={`${n}x${d}`} value={`${n}x${d}`}>{n}-M{d}</option>))}
          </select>
        </div>
        <div>
          <label>{tr('เกรดโบลต์', 'Rod grade')}</label>
          <select value={g.boltGrade} onChange={(e) => set({ boltGrade: e.target.value as BaseInputs['boltGrade'] })}>
            <option value="SS400">SS400 / F1554 Gr.36</option>
            <option value="8.8">Grade 8.8</option>
          </select>
        </div>
        {num('weldLeg', tr('ขาเชื่อม (มม.)', 'Weld leg (mm)'))}
      </div>
      <label className="check-row">
        <input type="checkbox" checked={g.anchorReinf} onChange={(e) => set({ anchorReinf: e.target.checked })} />
        {tr('ให้เหล็กยืนและปลอกหัวเสารับแรงแทนคอนกรีต (ACI 318 ข้อ 17.5.2.1)', 'Column bars and ties carry the breakout force (ACI 318 17.5.2.1)')}
      </label>
      {design.reinf && (
        <div className="support-note">
          {tr('ต้องมีเหล็กผ่านระนาบแตก: รับแรงดึง', 'Bars needed across the breakout surface: tension')} {design.reinf.tension.toFixed(2)} {tr('ซม.², รับแรงเฉือน', 'cm², shear')} {design.reinf.shear.toFixed(2)} {tr('ซม.² (SD40)', 'cm² (SD40)')}
        </div>
      )}
      <div className="support-summary">
        <span className={design.pass ? 'badge-pass' : 'badge-fail'}>{design.pass ? 'PASS' : 'FAIL'}</span>{' '}
        D/C {design.dc.toFixed(2)} · {tr(worst.th, worst.en)}
      </div>
      {design.isDefault && (
        <div className="support-note">
          {tr('ขนาดนี้โปรแกรมเสนอให้บนเสา 25×25 ซม. กรุณาแก้ขนาดหัวเสาและคอนกรีตให้ตรงกับงานจริง', 'Proposed by the program for a 25×25 cm column. Enter the real column head and concrete.')}
        </div>
      )}
      {design.issues.map((i) => (
        <div key={i.th} className={i.fatal ? 'warn-box' : 'support-note'} role={i.fatal ? 'alert' : undefined} style={{ marginTop: 4 }}>{tr(i.th, i.en)}</div>
      ))}
      {ends.map((d) => {
        const words = supportWords(d, tr);
        const post = truss!.model.inp.edgeH > 0.1 ? SEC_MAP[truss!.model.inp.sections.vt] : undefined;
        const n = (v: number) => Math.round(v).toLocaleString('en-US');
        return (
          <details key={d.side} className="support-detail" open>
            <summary>{words.title} <span className={d.design.pass && d.fits ? 'badge-pass' : 'badge-fail'}>D/C {d.design.dc.toFixed(2)}</span></summary>
            <div className="support-figure" dangerouslySetInnerHTML={{ __html: trussSupportFigure(d, post, words, 'side') + trussSupportFigure(d, post, words, 'plan') }} />
            <div className="support-note">
              {tr('แผ่น', 'Plate', 'ແຜ່ນ')} {d.inp.plateB}×{d.plateN} {tr('ซม.', 'cm')} t {d.inp.plateT} {tr('มม.', 'mm')} · {d.slides ? `SLOT ${d.hole.w}×${d.hole.l}` : `Ø${d.hole.w}`} {tr('มม.', 'mm')} · {d.inp.nBolts}-M{d.inp.boltD} · {tr('เชื่อม', 'weld', 'ເຊື່ອມ')} {d.inp.weldLeg} {tr('มม.', 'mm')}
              <br />P {n(d.design.maxN.value)} · T {n(d.design.maxT.value)} · V {n(d.design.maxV.value)} kgf
              {d.slides && <><br />{tr(`เผื่อเลื่อนข้างละ ${d.move} มม. รองแผ่นลื่น PTFE ${PAD_MM} มม. จึงไม่ถีบหัวเสา`, `Travel ${d.move} mm each way on a ${PAD_MM} mm PTFE sheet, so it does not push the column`, `ເຜື່ອເລື່ອນຂ້າງລະ ${d.move} ມມ. ຮອງແຜ່ນລື່ນ PTFE ${PAD_MM} ມມ.`)}</>}
            </div>
            {!d.fits && <div className="warn-box" role="alert">{tr('แผ่นยาวกว่าหัวเสา ต้องขยายหัวเสาตามแนวช่วงพาด', 'The plate is longer than the column head. Enlarge the column along the span.', 'ແຜ່ນຍາວກວ່າຫົວເສົາ ຕ້ອງຂະຫຍາຍຫົວເສົາ')}</div>}
          </details>
        );
      })}
      {noFit && (
        <div className="warn-box" role="alert" style={{ marginTop: 4 }}>
          {tr('หาขนาดที่ผ่านบนหัวเสานี้ไม่ได้ กรุณาขยายหัวเสา หรือลดแรงถีบด้วยการเปลี่ยนการยึดหัวเสา', 'No detail passes on this column head. Enlarge the column, or reduce the thrust by changing the supports.')}
        </div>
      )}
      <button type="button" className="btn btn-sm" style={{ marginTop: 6, width: '100%' }} onClick={auto}>
        <IconAuto /> {tr('หาขนาดแผ่นเหล็กและโบลต์ให้ผ่าน', 'Size the plate and rods')}
      </button>
    </div>
  );
}
