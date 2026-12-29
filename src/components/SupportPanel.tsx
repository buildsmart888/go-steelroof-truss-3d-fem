import { ROOF_LIMITS } from '../engine/projectSchema';
import { DEFAULT_SUPPORT_K, resolveSupportType, SUPPORT_TYPE_LABEL } from '../engine/roofSupports';
import type { RoofModel } from '../engine/fem3dSolver';
import { useI18n } from '../i18n/I18nContext';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type { RoofAnalysisResult, RoofInputs, Support3D, SupportMode, SupportType } from '../types/steel';
import { NumberInput } from './NumberInput';

interface SupportPanelProps {
  inp: RoofInputs;
  model: RoofModel;
  result: RoofAnalysisResult;
  exchange: RoofReactionsV1;
  onChange: (patch: Partial<RoofInputs>) => void;
}

const TYPES = Object.keys(SUPPORT_TYPE_LABEL) as SupportType[];

/** Column-head restraint: one setting for all columns, single-column exceptions, and the thrust each column receives. */
export default function SupportPanel({ inp, model, result, exchange, onChange }: SupportPanelProps) {
  const { tr } = useI18n();
  const overrides = inp.supportOverrides ?? {};
  const mode = inp.supportMode ?? 'pin';
  const hasSpring = model.supports.some((s) => s.type === 'spring');
  const u = result.dispByCase.SLS;
  const rows = model.supports.map((s, i) => ({
    s,
    h: exchange.supports[i]?.envelope.maxHorizontalKgf ?? 0,
    move: u ? Math.hypot(u[s.nodeId * 6], u[s.nodeId * 6 + 1]) * 1000 : 0,
  }));
  const worst = rows.reduce((a, b) => (b.h > a.h ? b : a), rows[0]);
  const maxMove = Math.max(0, ...rows.map((r) => r.move));
  const common = (s: Support3D) => SUPPORT_TYPE_LABEL[resolveSupportType(s, { ...inp, supportOverrides: {} })];
  const fmt = (v: number) => Math.round(v).toLocaleString();

  const setOne = (key: string, value: string) => {
    const next = { ...overrides };
    if (value === '') delete next[key];
    else next[key] = value as SupportType;
    onChange({ supportOverrides: next });
  };

  return (
    <div className="support-panel">
      <label htmlFor="support-mode">{tr('หัวเสาทุกต้น', 'All column heads')}</label>
      <select id="support-mode" value={mode} onChange={(e) => onChange({ supportMode: e.target.value as SupportMode })}>
        <option value="pin">{tr('Pin ทุกต้น (เสารับแรงถีบ)', 'Pin all (columns take the thrust)')}</option>
        <option value="roller">{tr('Pin ฝั่งหนึ่ง, Roller ฝั่งตรงข้าม (คานรัดรับแรงถีบ)', 'Pin one side, roller on the other (ties take the thrust)')}</option>
        <option value="spring">{tr('Spring ตามความแข็งของเสา', 'Spring, column stiffness')}</option>
      </select>
      {hasSpring && (
        <div style={{ marginTop: 6 }}>
          <label>{tr('ความแข็งแนวราบ k ต่อต้น (kgf/ซม.)', 'Horizontal stiffness k per column (kgf/cm)')}</label>
          <NumberInput step="50" value={inp.supportK ?? DEFAULT_SUPPORT_K} limits={ROOF_LIMITS.supportK} onCommit={(v) => onChange({ supportK: v })} />
          <div className="support-note">
            {tr(
              'k = 3EI/h³ เมื่อหัวเสาหมุนได้ เช่น เสา คสล. 20×20 ซม. สูง 3 ม. (f’c 240) ได้ประมาณ 350',
              'k = 3EI/h³ for a free column head, e.g. about 350 for a 20×20 cm RC column 3 m high (f’c 240)'
            )}
          </div>
        </div>
      )}

      {(model.issues ?? []).map((i) => (
        <div key={i.th} className={i.level === 'error' ? 'warn-box' : 'support-note'} role={i.level === 'error' ? 'alert' : undefined} style={{ marginTop: 6 }}>
          {tr(i.th, i.en)}
        </div>
      ))}

      {worst && (
        <div className="support-summary">
          {tr('แรงถีบออกแบบสูงสุด', 'Max factored thrust')}: <strong>{fmt(worst.h)} kgf</strong> ({worst.s.label})
          {maxMove > 0.005 && <> · {tr('หัวเสาเลื่อน', 'head movement')} {maxMove.toFixed(2)} {tr('มม.', 'mm')}</>}
        </div>
      )}

      <div className="support-list">
        <table>
          <thead>
            <tr>
              <th>{tr('เสา', 'Column')}</th>
              <th>{tr('การยึดแนวราบ', 'Horizontal restraint')}</th>
              <th className="num">{tr('แรงถีบ (kgf)', 'Thrust (kgf)')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, h }) => (
              <tr key={s.id}>
                <td title={`x ${s.x.toFixed(2)}, y ${s.y.toFixed(2)} m`}><strong>{s.label}</strong></td>
                <td>
                  <select
                    aria-label={tr(`การยึดหัวเสา ${s.label}`, `Restraint of column ${s.label}`)}
                    value={overrides[s.key ?? ''] ?? ''}
                    onChange={(e) => setOne(s.key ?? '', e.target.value)}
                  >
                    <option value="">
                      {tr(common(s).th, common(s).en)} {tr('(ค่ารวม)', '(as all)')}
                    </option>
                    {TYPES.map((t) => (
                      <option key={t} value={t}>{tr(SUPPORT_TYPE_LABEL[t].th, SUPPORT_TYPE_LABEL[t].en)}</option>
                    ))}
                  </select>
                </td>
                <td className="num">{fmt(h)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {Object.keys(overrides).length > 0 && (
        <button type="button" className="btn btn-sm" style={{ marginTop: 6, width: '100%' }} onClick={() => onChange({ supportOverrides: {} })}>
          {tr(`ใช้ค่ารวมกับทุกต้น (ล้าง ${Object.keys(overrides).length} รายการ)`, `Use the common setting for every column (clear ${Object.keys(overrides).length})`)}
        </button>
      )}
    </div>
  );
}
