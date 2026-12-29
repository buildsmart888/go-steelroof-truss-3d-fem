import { useMemo, useState } from 'react';
import {
  autoSizeBase, BASE_LIMITS, designRoofBase, designTrussBase, roofSupportForces, trussSupportForces,
} from '../engine/baseConnection';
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
  const g = design.inp;
  const set = (patch: Partial<BaseInputs>) => {
    setNoFit(false);
    onChange({ ...g, ...patch });
  };
  const auto = () => {
    const loads = roof ? roofSupportForces(roof.model, roof.result) : trussSupportForces(truss!.result);
    const method = (roof ?? truss)!.inp.method;
    // Start from plain concrete again, so column bars are only relied on when they are needed
    const fit = autoSizeBase({ ...g, anchorReinf: false }, design.foot, method, loads);
    setNoFit(!fit);
    if (fit) onChange(fit);
  };
  const worst = design.checks.reduce((a, c) => (c.ratio > a.ratio ? c : a), design.checks[0]);
  const num = (key: keyof typeof BASE_LIMITS, th: string, en: string, step = '1') => (
    <div>
      <label>{tr(th, en)}</label>
      <NumberInput step={step} value={g[key]} limits={BASE_LIMITS[key]} onCommit={(v) => set({ [key]: v })} />
    </div>
  );

  return (
    <div className="support-panel">
      <div className="field-grid">
        {num('colB', 'หัวเสากว้าง B (ซม.)', 'Column head B (cm)')}
        {num('colN', 'หัวเสายาว N (ซม.)', 'Column head N (cm)')}
        {num('fc', "คอนกรีต f'c (ksc)", "Concrete f'c (ksc)", '10')}
        {num('hef', 'ระยะฝังโบลต์ (ซม.)', 'Embedment (cm)')}
        {num('plateB', 'แผ่นเหล็กกว้าง B (ซม.)', 'Plate B (cm)')}
        {num('plateN', 'แผ่นเหล็กยาว N (ซม.)', 'Plate N (cm)')}
        {num('plateT', 'แผ่นเหล็กหนา (มม.)', 'Plate thickness (mm)')}
        {num('boltEdge', 'โบลต์ถึงขอบแผ่น (ซม.)', 'Rod to plate edge (cm)', '0.5')}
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
        {num('weldLeg', 'ขาเชื่อม (มม.)', 'Weld leg (mm)')}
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
