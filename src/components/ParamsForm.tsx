import { createElement } from 'react';
import type { RoofRun, TrussRun } from '../engine/analysis';
import { getLoadWarnings } from '../engine/loadLimits';
import { ROOF_LIMITS, TRUSS_LIMITS } from '../engine/projectSchema';
import { DEFAULT_RAFTER_MAX, longestRafter } from '../engine/roofBridge';
import { gridLines } from '../engine/roofGrid';
import { canBeGable, cleanOutline } from '../engine/roofPlanes';
import { edgeLength, reshapeRoof, setEdge, withOutline } from '../engine/roofSketch';
import type { StepId } from '../engine/workflow';
import { useI18n } from '../i18n/I18nContext';
import type { RoofEdge, RoofInputs, TrussInputs } from '../types/steel';
import BasePanel from './BasePanel';
import {
  IconBolts, IconDimension, IconImport, IconLoads, IconLock, IconMaterial, IconSection, IconSketch, IconSupport, IconRoof, IconTruss, IconUnlock,
  ROOF_SHAPE_ICON, TRUSS_TYPE_ICON, type IconComponent,
} from './icons';
import { NumberInput } from './NumberInput';
import SectionSelect from './SectionSelect';
import SupportPanel from './SupportPanel';
import { TrussCantileverFields, TrussSystemFields, TrussSystemSections } from './TrussSystemFields';

type Update<T> = (patch: Partial<T> | ((prev: T) => T)) => void;
type Choice<K extends string> = [value: K, th: string, en: string];
const ROOF_SHAPES: Choice<RoofInputs['roofType']>[] = [
  ['hip', 'ปั้นหยา', 'Hip'], ['gable', 'จั่ว', 'Gable'], ['leanto', 'เพิงหมาแหงน', 'Lean-to'],
  ['manila', 'มะนิลา', 'Manila'], ['L', 'รูปตัว L', 'L-shape'], ['T', 'รูปตัว T', 'T-shape'],
  ['free', 'ผสม / วาดเอง', 'Mixed / own outline'],
];
const TRUSS_TYPES: Choice<TrussInputs['type']>[] = [
  ['pratt', 'Pratt', 'Pratt'], ['howe', 'Howe', 'Howe'], ['warren', 'Warren', 'Warren'], ['fink', 'Fink', 'Fink'],
  ['flat-pratt', 'Flat Pratt', 'Flat Pratt'], ['mono', 'Mono-slope', 'Mono-slope'], ['arch', 'Arch', 'Arch'], ['scissors', 'Scissors', 'Scissors'],
];

/** Shapes to pick from, each with its picture */
function ChoiceGrid<K extends string>({ value, options, icons, onChange }: { value: K; options: Choice<K>[]; icons: Record<K, IconComponent>; onChange: (v: K) => void }) {
  const { tr } = useI18n();
  return (
    <div className="choice-grid" role="radiogroup">
      {options.map(([id, th, en]) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} className={id === value ? 'active' : ''} onClick={() => onChange(id)}>
          {createElement(icons[id], { size: 32 })}
          {tr(th, en)}
        </button>
      ))}
    </div>
  );
}

/** Column grid: columns inside the house and beams along every line, with bays typed as "4, 3.5, 4" */
function GridFields({ inp, onChange }: { inp: RoofInputs; onChange: (patch: Partial<RoofInputs>) => void }) {
  const { tr } = useI18n();
  const locked = !!inp.importedFromLabel;
  const lines = gridLines(inp);
  // New bays place the columns afresh
  const reset: Partial<RoofInputs> = locked ? {} : { customSupports: undefined, supportOverrides: {} };
  const field = (key: 'gridX' | 'gridY', name: string, at: number[]) => {
    const bays = at.slice(1).map((v, i) => Math.round((v - at[i]) * 100) / 100);
    const text = bays.join(', ');
    const read = (s: string) => {
      if (s.trim() === text) return;
      const typed = s.split(/[^\d.]+/).map(Number).filter((v) => v >= 0.5 && v <= 40);
      onChange({ [key]: typed.length ? typed : undefined, ...reset });
    };
    return (
      <div>
        <label>{name}</label>
        <input
          key={text} defaultValue={text} inputMode="decimal" aria-label={name}
          onBlur={(e) => read(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </div>
    );
  };
  return (
    <>
      <label className="check-row">
        <input type="checkbox" checked={!!inp.gridBeams} onChange={(e) => onChange({ gridBeams: e.target.checked })} />
        {tr('อเสเป็นตารางกริด พร้อมเสากลางบ้าน', 'Beams on a grid, with columns inside')}
      </label>
      {inp.gridBeams && !locked && !inp.customSupports?.length && (
        <div className="field-grid">
          {field('gridX', tr('ช่วงเสาแนวกว้าง (ม.)', 'Bays across (m)'), lines.xs)}
          {field('gridY', tr('ช่วงเสาแนวยาว (ม.)', 'Bays along (m)'), lines.ys)}
        </div>
      )}
      {inp.gridBeams && (
        <div className="support-note">
          {locked || inp.customSupports?.length
            ? tr('อเสวิ่งตามแนวเสาที่วางไว้ทั้งสองทาง', 'Beams run along every line of the columns as placed, both ways.')
            : tr('พิมพ์ช่วงคั่นด้วยจุลภาค เช่น 4, 3.5, 4 หรือลบให้ว่างเพื่อแบ่งเท่ากัน เสาที่ไม่ต้องการคลิกแล้วลบบนผังได้', 'Type bays separated by commas, e.g. 4, 3.5, 4, or clear the box for equal bays. Click a column on the plan to delete it.')}
        </div>
      )}
    </>
  );
}

/** Every side of a free outline: slope or gable, and its own angle */
function SideTable({ inp, onChange }: { inp: RoofInputs; onChange: (outline: RoofEdge[]) => void }) {
  const { tr } = useI18n();
  const edges = cleanOutline(inp.outline ?? []);
  return (
    <div className="side-table" role="table" aria-label={tr('ด้านของหลังคา', 'Sides of the roof')}>
      <div role="row" className="head">
        <span role="columnheader">{tr('ด้าน', 'Side')}</span><span role="columnheader">{tr('ยาว (ม.)', 'Length')}</span><span role="columnheader">{tr('ชนิด', 'Kind')}</span><span role="columnheader">{tr('ชัน (°)', 'Slope')}</span>
      </div>
      {edges.map((e, i) => (
        <div role="row" key={i}>
          <span role="cell">{i + 1}</span>
          <span role="cell">{edgeLength(edges, i).toFixed(2)}</span>
          <span role="cell">
            <select aria-label={tr(`ชนิดของด้าน ${i + 1}`, `Kind of side ${i + 1}`)} value={e.gable ? 'gable' : 'slope'} onChange={(ev) => onChange(setEdge(edges, i, { gable: ev.target.value === 'gable' }))}>
              <option value="slope">{tr('ลาด', 'Slope')}</option>
              <option value="gable" disabled={!canBeGable(edges, i)}>{tr('จั่ว', 'Gable')}</option>
            </select>
          </span>
          <span role="cell">
            {e.gable ? '–' : <NumberInput value={e.slopeDeg ?? inp.slopeDeg} limits={ROOF_LIMITS.slopeDeg} onCommit={(v) => onChange(setEdge(edges, i, { slopeDeg: v === inp.slopeDeg ? undefined : v }))} />}
          </span>
        </div>
      ))}
    </div>
  );
}

interface ParamsFormProps {
  module: 'roof' | 'truss';
  /** Only the settings of this step, or every setting when null */
  step: StepId | null;
  roofInp: RoofInputs;
  trussInp: TrussInputs;
  roofRun: RoofRun;
  trussRun: TrussRun;
  updateRoof: Update<RoofInputs>;
  updateTruss: Update<TrussInputs>;
  onImportRcColumns: (file: File) => void;
}

/** Every setting of the model, in the order of the work steps */
export default function ParamsForm({ module, step, roofInp, trussInp, roofRun, trussRun, updateRoof, updateTruss, onImportRcColumns }: ParamsFormProps) {
  const { tr } = useI18n();
  const guided = step !== null;
  const show = (s: StepId) => !guided || s === step;
  const reshape = (patch: Parameters<typeof reshapeRoof>[1]) => updateRoof((prev) => reshapeRoof(prev, patch));
  const rafterLen = longestRafter(roofInp);
  const overrideCount = Object.keys(roofInp.memberOverrides || {}).length;
  const names = <ProjectFields inp={module === 'roof' ? roofInp : trussInp} onChange={module === 'roof' ? updateRoof : updateTruss} />;

  if (module === 'roof') {
    return (
      <>
        {show('outline') && !guided && names}
        {show('outline') && (
          <section>
        <div className="sec-heading"><IconSketch /> {tr('ขอบเขตหลังคา', 'Roof outline')}</div>
        <div style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <label className="btn" style={{ width: '100%' }}>
            <IconImport /> {tr('นำเข้าผังเสา RC-FloorFEM (.json)', 'Import RC Columns (.json)')}
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onImportRcColumns(f);
              }}
            />
          </label>
          {roofInp.importedFromLabel && (
            <div className="list-row" style={{ padding: '5px 8px' }}>
              <span className="with-icon" style={{ fontSize: 10.5, color: 'var(--pass-fg)', fontWeight: 700 }}>
                <IconLock />
                {tr('ล็อกพิกัด', 'Locked')}: {tr(roofInp.importedFromLabel, roofInp.importedFromLabel.replace(/ต้น$/, 'columns'), roofInp.importedFromLabel.replace(/ต้น$/, 'ຕົ້ນ'))}
              </span>
              <button
                type="button"
                className="btn-sm"
                onClick={() =>
                  updateRoof({
                    planOrigin: undefined,
                    customSupports: undefined,
                    importedFromLabel: undefined,
                  })
                }
              >
                <IconUnlock /> {tr('ปลดล็อก', 'Unlock')}
              </button>
            </div>
          )}
        </div>
        <div className="field-grid">
          <div>
            <label>{tr('กว้าง W (ม.)', 'Width W (m)')}</label>
            <NumberInput step="0.5" value={roofInp.W} limits={ROOF_LIMITS.W} onCommit={(v) => reshape({ W: v })} />
          </div>
          <div>
            <label>{tr('ยาว L (ม.)', 'Length L (m)')}</label>
            <NumberInput step="0.5" value={roofInp.L} limits={ROOF_LIMITS.L} onCommit={(v) => reshape({ L: v })} />
          </div>
          {(roofInp.roofType === 'L' || roofInp.roofType === 'T') && (
            <>
              <div>
                <label>{tr('ปีกกว้าง Wing W (ม.)', 'Wing W (m)')}</label>
                <NumberInput step="0.5" value={roofInp.wingW ?? 4} limits={ROOF_LIMITS.wingW} onCommit={(v) => reshape({ wingW: v })} />
              </div>
              <div>
                <label>{tr('ปีกยาว Wing L (ม.)', 'Wing L (m)')}</label>
                <NumberInput step="0.5" value={roofInp.wingL ?? 5} limits={ROOF_LIMITS.wingL} onCommit={(v) => reshape({ wingL: v })} />
              </div>
            </>
          )}
        </div>
        <div className="support-note">
          {tr('ขนาดวัดถึงแนวศูนย์กลางเสา จะลากบนผังแทนการพิมพ์ก็ได้', 'Sizes are to column centrelines. You can also drag them on the plan.')}
        </div>
        <GridFields inp={roofInp} onChange={updateRoof} />
          </section>
        )}
        {show('shape') && (
          <section>
        <div className="sec-heading"><IconRoof /> {tr('รูปแบบหลังคา', 'Roof shape')}</div>
        <ChoiceGrid value={roofInp.roofType} options={ROOF_SHAPES} icons={ROOF_SHAPE_ICON} onChange={(roofType) => reshape({ roofType })} />
        {roofInp.roofType === 'free' && <SideTable inp={roofInp} onChange={(outline) => updateRoof((r) => withOutline(r, outline))} />}
        <div className="field-grid">
          {roofInp.roofType === 'manila' && (
            <div style={{ gridColumn: '1 / -1' }}>
              <label>{tr('สัดส่วนจั่วมะนิลา (%)', 'Manila Gable Ratio (%)')}</label>
              <NumberInput step="5" value={roofInp.manilaRatio ?? 60} limits={ROOF_LIMITS.manilaRatio} onCommit={(v) => updateRoof({ manilaRatio: v })} />
            </div>
          )}
          <div>
            <label>{roofInp.roofType === 'free' ? tr('ความชันทั่วไป (°)', 'General slope (°)') : tr('ความชัน (°)', 'Slope (°)')}</label>
            <NumberInput value={roofInp.slopeDeg} limits={ROOF_LIMITS.slopeDeg} onCommit={(v) => updateRoof({ slopeDeg: v })} />
          </div>
          <div>
            <label>{tr('ชายคา OH (ม.)', 'Overhang (m)')}</label>
            <NumberInput step="0.1" value={roofInp.oh} limits={ROOF_LIMITS.oh} onCommit={(v) => updateRoof({ oh: v })} />
          </div>
          <div>
            <label>{tr('แอดจันทัน (ม.)', 'Rafter Sp (m)')}</label>
            <NumberInput step="0.1" value={roofInp.rafSp} limits={ROOF_LIMITS.rafSp} onCommit={(v) => updateRoof({ rafSp: v })} />
          </div>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={roofInp.enablePurlin}
            onChange={(e) => updateRoof({ enablePurlin: e.target.checked })}
          />
          {tr('แสดงและคำนวณแป 3D (Purlins)', 'Include 3D Purlins')}
        </label>
        {roofInp.enablePurlin && (
          <div className="field-grid">
            <div style={{ gridColumn: '1 / -1' }}>
              <label>{tr('ระยะแอดแป (ม.)', 'Purlin Spacing (m)')}</label>
              <NumberInput step="0.1" value={roofInp.purSp} limits={ROOF_LIMITS.purSp} onCommit={(v) => updateRoof({ purSp: v })} />
            </div>
            <div>
              <label>{tr('Sag rod แปต่อช่วง', 'Purlin sag rods per span')}</label>
              <select value={roofInp.sagRods ?? 0} onChange={(e) => updateRoof({ sagRods: Number(e.target.value) })}>
                <option value={0}>{tr('ไม่มี', 'None')}</option>
                <option value={1}>{tr('1 แถว (กลางช่วง)', '1 row (midspan)')}</option>
                <option value={2}>{tr('2 แถว (ทุก 1/3 ช่วง)', '2 rows (third points)')}</option>
              </select>
            </div>
            <div>
              <label>{tr('ตรวจแปรับลมยก', 'Purlin uplift check')}</label>
              <select
                value={roofInp.purlinUplift ?? 'lb'}
                onChange={(e) => updateRoof({ purlinUplift: e.target.value as 'lb' | 'R' })}
              >
                <option value="lb">{tr('LTB ปีกล่าง (ปลอดภัยกว่า)', 'Bottom flange LTB (safer)')}</option>
                <option value="R">{tr('R-factor (แผ่นยึดสกรู)', 'R-factor (screwed sheeting)')}</option>
              </select>
            </div>
            {((roofInp.sagRods ?? 0) > 0 || roofInp.purlinUplift === 'R') && (
              <div className="support-note" style={{ gridColumn: '1 / -1' }}>
                {roofInp.purlinUplift === 'R'
                  ? tr(
                      'R-factor ใช้ได้เมื่อแผ่นหลังคายิงสกรูทะลุยึดปีกบนของแปตามเงื่อนไข AISI S100 I6.2.1 ห้ามใช้กับแผ่นคลิปล็อกหรือกระเบื้อง',
                      'The R-factor needs through-fastened sheeting that meets AISI S100 I6.2.1. Do not use it for standing-seam sheets or tiles.'
                    )
                  : tr(
                      'หน้างานต้องยึด sag rod ให้ปีกล่างของแปไม่เคลื่อนด้านข้าง ไม่ใช่ยึดเฉพาะปีกบน',
                      'On site the sag rods must hold the bottom flange of the purlin sideways, not only the top flange.'
                    )}
              </div>
            )}
          </div>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={roofInp.diagStrut}
            onChange={(e) => updateRoof({ diagStrut: e.target.checked })}
          />
          {tr('เพิ่มค้ำยันทแยงเสาดั้ง (Diagonal Struts)', 'Add Diagonal Struts')}
        </label>
        <label className="check-row">
          <input type="checkbox" checked={!!roofInp.rafterBeam} onChange={(e) => updateRoof({ rafterBeam: e.target.checked })} />
          {tr('ใส่สะพานรับจันทันเมื่อจันทันยาว', 'Add beams under long rafters')}
        </label>
        {roofInp.rafterBeam && (
          <div>
            <label>{tr('ช่วงจันทันไม่เกิน (ม. วัดตามลาด)', 'Longest rafter span (m, along the slope)')}</label>
            <NumberInput step="0.25" value={roofInp.rafterMax ?? DEFAULT_RAFTER_MAX} limits={ROOF_LIMITS.rafterMax} onCommit={(v) => updateRoof({ rafterMax: v })} />
          </div>
        )}
        <div className="support-note">
          {roofInp.rafterBeam
            ? tr(`จันทันยาวสุดเดิม ${rafterLen.toFixed(2)} ม. โปรแกรมแบ่งช่วงให้ไม่เกินค่านี้ พร้อมดั้งรับสะพานลงขื่อ`, `The longest rafter is ${rafterLen.toFixed(2)} m. It is split to this span, with posts down to the tie beams.`)
            : rafterLen > 4
              ? tr(`จันทันยาวสุด ${rafterLen.toFixed(2)} ม. ค่อนข้างยาว แนะนำให้ใส่สะพานรับจันทัน`, `The longest rafter is ${rafterLen.toFixed(2)} m. That is long; a beam under it is recommended.`)
              : tr(`จันทันยาวสุด ${rafterLen.toFixed(2)} ม.`, `The longest rafter is ${rafterLen.toFixed(2)} m.`)}
        </div>
          </section>
        )}
        {show('material') && (
          <section>
        <div className="sec-heading"><IconMaterial /> {tr('วัสดุและวิธีออกแบบ', 'Material and method')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('เกรดเหล็ก', 'Steel Grade')}</label>
            <select
              value={roofInp.steelGrade}
              onChange={(e) => updateRoof({ steelGrade: e.target.value as RoofInputs['steelGrade'] })}
            >
              <option value="SS400">SS400 (Fy 2400)</option>
              <option value="A36">ASTM A36 (Fy 2530)</option>
              <option value="SS490">SS490 (Fy 2800)</option>
              <option value="SM490">SM490 (Fy 3200)</option>
            </select>
          </div>
          <div>
            <label>{tr('วิธีออกแบบ', 'Design Method')}</label>
            <select
              value={roofInp.method}
              onChange={(e) => updateRoof({ method: e.target.value as RoofInputs['method'] })}
            >
              <option value="LRFD">LRFD (AISC 360)</option>
              <option value="ASD">ASD (AISC 360)</option>
            </select>
          </div>
        </div>
          </section>
        )}
        {show('support') && (
          <section>
        <div className="sec-heading"><IconSupport /> {tr('จุดรองรับหัวเสา', 'Column supports')}</div>
        {!roofInp.customSupports?.length && (
        <div className="field-grid">
          <div>
            <label>{tr('แอดเสา (ม.)', 'Col Sp (m)')}</label>
            <NumberInput step="0.5" value={roofInp.colSp} limits={ROOF_LIMITS.colSp} onCommit={(v) => updateRoof({ colSp: v })} />
          </div>
        </div>
        )}
        {guided && <GridFields inp={roofInp} onChange={updateRoof} />}
        <SupportPanel
          inp={roofInp}
          model={roofRun.model}
          result={roofRun.result}
          exchange={roofRun.exchange}
          onChange={updateRoof}
        />
        <div className="sec-heading"><IconBolts /> {tr('แผ่นเหล็กหัวเสา & โบลต์สมอ', 'Column-Head Plate & Anchor Rods')}</div>
        <BasePanel roof={roofRun} base={roofInp.base} onChange={(base) => updateRoof({ base })} />
          </section>
        )}
        {show('section') && (
          <section>
        <div className="sec-heading"><IconSection /> {tr('หน้าตัดเหล็กรูปพรรณ', 'Steel sections')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(
            [
              ['eave', tr('อเส / คานรับหลังคา (Eave)', 'Eave Beam')],
              ['rafter', tr('จันทัน (Rafter)', 'Rafter')],
              ['ridge', tr('อกไก่ (Ridge)', 'Ridge')],
              ...(roofInp.rafterBeam ? ([['bridge', tr('สะพานรับจันทัน', 'Rafter beam')]] as const) : []),
              ['king', tr('เสาดั้ง (King Post)', 'King Post')],
              ['hip', tr('ตะเฆ้สัน (Hip)', 'Hip Rafter')],
              ['valley', tr('ตะเฆ้ราง (Valley)', 'Valley Rafter')],
              ['purlin', tr('แปหลังคา (Purlin)', 'Purlin')],
            ] as const
          ).map(([grp, lbl]) => (
            <div key={grp}>
              <label>{lbl}</label>
              <SectionSelect value={roofInp.sections[grp]} onChange={(id) => updateRoof((prev) => ({ ...prev, sections: { ...prev.sections, [grp]: id } }))} />
            </div>
          ))}
        </div>

        {overrideCount > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 8, width: '100%' }}
            onClick={() => updateRoof({ memberOverrides: {} })}
          >
            {tr(`ล้างการเปลี่ยนหน้าตัดรายชิ้น (${overrideCount})`, `Clear ${overrideCount} member overrides`)}
          </button>
        )}
          </section>
        )}
        {show('load') && (
          <section>
        <div className="sec-heading"><IconLoads /> {tr('แรงกระทำ', 'Loads')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('รหัสโหลด', 'Load Code')}</label>
            <select
              value={roofInp.loadCode}
              onChange={(e) => updateRoof({ loadCode: e.target.value as RoofInputs['loadCode'] })}
            >
              <option value="thai2566">{tr('กฎกระทรวง 2566', 'Thai regulation 2566')}</option>
              <option value="aisc">ASCE 7 / AISC</option>
              <option value="both">{tr('ทั้งสองมาตรฐาน', 'Both')}</option>
            </select>
          </div>
          <div>
            <label>{tr('DL มุง (kg/m²)', 'DL roofing (kg/m²)')}</label>
            <NumberInput value={roofInp.dlRoof} limits={ROOF_LIMITS.dlRoof} onCommit={(v) => updateRoof({ dlRoof: v })} />
          </div>
          <div>
            <label>{tr('DL ฝ้า (kg/m²)', 'DL ceiling (kg/m²)')}</label>
            <NumberInput value={roofInp.dlCeil} limits={ROOF_LIMITS.dlCeil} onCommit={(v) => updateRoof({ dlCeil: v })} />
          </div>
          <div>
            <label>{tr('Lr จร (kg/m²)', 'Live Lr (kg/m²)')}</label>
            <NumberInput value={roofInp.ll} limits={ROOF_LIMITS.ll} onCommit={(v) => updateRoof({ ll: v })} />
          </div>
          <div>
            <label>{tr('WL ลม (kg/m²)', 'Wind WL (kg/m²)')}</label>
            <NumberInput value={roofInp.wl} limits={ROOF_LIMITS.wl} onCommit={(v) => updateRoof({ wl: v })} />
          </div>
          <div>
            <label>{tr('ความสูงชายคาจากพื้น (ม.)', 'Eave height above ground (m)')}</label>
            <NumberInput step="0.5" value={roofInp.eaveH ?? 4} limits={ROOF_LIMITS.eaveH} onCommit={(v) => updateRoof({ eaveH: v })} />
          </div>
          <div>
            <label>{tr('สภาพพื้นที่รับลม', 'Wind terrain')}</label>
            <select value={roofInp.terrain ?? 'urban'} onChange={(e) => updateRoof({ terrain: e.target.value as 'urban' | 'open' })}>
              <option value="urban">{tr('ในเมือง', 'Urban')}</option>
              <option value="open">{tr('ที่โล่ง / ชายทะเล', 'Open terrain / coast')}</option>
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('การกระจายแรงลม', 'Wind distribution')}</label>
            <select
              value={roofInp.windByFace === false ? 'uniform' : 'face'}
              onChange={(e) => updateRoof({ windByFace: e.target.value === 'face' })}
            >
              <option value="face">{tr('แยกผืนตามทิศลม + ลมเท่ากันทุกผืน', 'By slope and direction + uniform')}</option>
              <option value="uniform">{tr('ลมเท่ากันทุกผืนอย่างเดียว', 'Uniform only')}</option>
            </select>
          </div>
        </div>

        {getLoadWarnings(roofInp).map((w) => (
          <div key={w.field} className="warn-box" role="alert" style={{ marginBottom: 6, fontSize: 11 }}>
            {tr(w.th, w.en)}{' '}
            <button type="button" className="btn btn-sm" onClick={() => updateRoof({ [w.field]: w.min })}>
              {tr(`ใช้ ${w.min}`, `Use ${w.min}`)}
            </button>
          </div>
        ))}
        {roofInp.loadCode !== 'thai2566' && (
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 6 }}>
            {roofInp.loadCode === 'aisc'
              ? tr('WL ใช้เป็นแรงลมระดับกำลัง (strength-level) ตาม ASCE 7', 'WL is taken as strength-level wind per ASCE 7')
              : tr('WL ใช้เป็นแรงลมระดับใช้งานตามกฎกระทรวง ชุด ASCE 7 คูณ 1.6 ให้แล้ว', 'WL is taken as service-level wind; the ASCE 7 set applies 1.6 automatically')}
          </div>
        )}
          </section>
        )}
      </>
    );
  }
  return (
      <>
        {show('outline') && !guided && names}
        {show('outline') && (
          <section>
        <div className="sec-heading"><IconDimension /> {tr('ขอบเขตโครงถัก', 'Truss outline')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('ช่วงพาด (ม.)', 'Span (m)')}</label>
            <NumberInput step="1" value={trussInp.span} limits={TRUSS_LIMITS.span} onCommit={(v) => updateTruss({ span: v })} />
          </div>
          <div>
            <label>{tr('ความสูงโครง (ม.)', 'Rise (m)')}</label>
            <NumberInput step="0.2" value={trussInp.rise} limits={TRUSS_LIMITS.rise} onCommit={(v) => updateTruss({ rise: v })} />
          </div>
          <div>
            <label>{tr('ลึกที่จุดรองรับ (ม.)', 'Depth at the support (m)', 'ເລິກຢູ່ຈຸດຮອງຮັບ (ມ.)')}</label>
            <NumberInput step="0.1" value={trussInp.edgeH} limits={TRUSS_LIMITS.edgeH} onCommit={(v) => updateTruss({ edgeH: v })} />
          </div>
          <div>
            <label>{tr('จำนวนช่อง Panels', 'Panels')}</label>
            <NumberInput step="2" value={trussInp.panels} limits={TRUSS_LIMITS.panels} onCommit={(v) => updateTruss({ panels: v })} />
          </div>
          <div>
            <label>{tr('ชายคา OH (ม.)', 'Overhang (m)')}</label>
            <NumberInput step="0.1" value={trussInp.oh} limits={TRUSS_LIMITS.oh} onCommit={(v) => updateTruss({ oh: v })} />
          </div>
          <div>
            <label>{tr('ระยะห่างช่วง (ม.)', 'Bay Spacing (m)')}</label>
            <NumberInput step="0.5" value={trussInp.spacing} limits={TRUSS_LIMITS.spacing} onCommit={(v) => updateTruss({ spacing: v })} />
          </div>
          <div>
            <label>{tr('จำนวนโครง (Bays)', 'No. of Trusses')}</label>
            <NumberInput value={trussInp.nBays} limits={TRUSS_LIMITS.nBays} onCommit={(v) => updateTruss({ nBays: v })} />
          </div>
        </div>
          </section>
        )}
        {show('shape') && (
          <section>
        <div className="sec-heading"><IconTruss /> {tr('รูปแบบโครงถัก', 'Truss type')}</div>
        <ChoiceGrid value={trussInp.type} options={TRUSS_TYPES} icons={TRUSS_TYPE_ICON} onChange={(type) => updateTruss({ type })} />
        <div className="field-grid">
          <div>
            <label>{tr('โหมดวิเคราะห์', 'Analysis Mode')}</label>
            <select
              value={trussInp.modelMode}
              onChange={(e) => updateTruss({ modelMode: e.target.value as TrussInputs['modelMode'] })}
            >
              <option value="frame">{tr('Frame (มีโมเมนต์คอร์ด)', 'Frame (chords in bending)')}</option>
              <option value="truss">Pin-Jointed Truss</option>
            </select>
          </div>
        </div>
          </section>
        )}
        {show('shape') && <TrussCantileverFields inp={trussInp} model={trussRun.model} onChange={updateTruss} />}
        {show('shape') && <TrussSystemFields inp={trussInp} model={trussRun.model} onChange={updateTruss} />}
        {show('material') && (
          <section>
        <div className="sec-heading"><IconMaterial /> {tr('วัสดุและวิธีออกแบบ', 'Material and method')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('เกรดเหล็ก', 'Steel Grade')}</label>
            <select
              value={trussInp.steelGrade}
              onChange={(e) => updateTruss({ steelGrade: e.target.value as TrussInputs['steelGrade'] })}
            >
              <option value="SS400">SS400</option>
              <option value="A36">ASTM A36</option>
              <option value="SS490">SS490</option>
              <option value="SM490">SM490</option>
            </select>
          </div>
          <div>
            <label>{tr('วิธีออกแบบ', 'Method')}</label>
            <select
              value={trussInp.method}
              onChange={(e) => updateTruss({ method: e.target.value as TrussInputs['method'] })}
            >
              <option value="LRFD">LRFD</option>
              <option value="ASD">ASD</option>
            </select>
          </div>
        </div>
          </section>
        )}
        {show('support') && (
          <section>
        <div className="sec-heading"><IconSupport /> {tr('จุดรองรับหัวเสา', 'Supports')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('จุดรองรับ', 'Support')}</label>
            <select
              value={trussInp.support}
              onChange={(e) => updateTruss({ support: e.target.value as TrussInputs['support'] })}
            >
              <option value="pin-roller">Pin - Roller</option>
              <option value="pin-pin">Pin - Pin</option>
            </select>
          </div>
        </div>
        <div className="sec-heading"><IconBolts /> {tr('แผ่นเหล็กหัวเสา & โบลต์สมอ', 'Column-Head Plate & Anchor Rods')}</div>
        <BasePanel truss={trussRun} base={trussInp.base} onChange={(base) => updateTruss({ base })} />
          </section>
        )}
        {show('section') && (
          <section>
        <div className="sec-heading"><IconSection /> {tr('หน้าตัดเหล็กรูปพรรณ', 'Steel sections')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(
            [
              ['tc', tr('คอร์ดบน (Top Chord)', 'Top Chord')],
              ['bc', tr('คอร์ดล่าง (Bottom Chord)', 'Bottom Chord')],
              ['vt', tr('แนวดิ่ง (Vertical)', 'Vertical')],
              ['dg', tr('แนวทแยง (Diagonal)', 'Diagonal')],
            ] as const
          ).map(([grp, lbl]) => (
            <div key={grp}>
              <label>{lbl}</label>
              <SectionSelect value={trussInp.sections[grp]} onChange={(id) => updateTruss((prev) => ({ ...prev, sections: { ...prev.sections, [grp]: id } }))} />
            </div>
          ))}
        </div>
          </section>
        )}
        {show('section') && <TrussSystemSections inp={trussInp} onChange={updateTruss} />}
        {show('load') && (
          <section>
        <div className="sec-heading"><IconLoads /> {tr('แรงกระทำ', 'Loads')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('DL มุง (kg/m²)', 'DL roofing (kg/m²)')}</label>
            <NumberInput value={trussInp.dlRoof} limits={TRUSS_LIMITS.dlRoof} onCommit={(v) => updateTruss({ dlRoof: v })} />
          </div>
          <div>
            <label>{tr('DL ฝ้า (kg/m²)', 'DL ceiling (kg/m²)')}</label>
            <NumberInput value={trussInp.dlCeil} limits={TRUSS_LIMITS.dlCeil} onCommit={(v) => updateTruss({ dlCeil: v })} />
          </div>
          <div>
            <label>{tr('Lr จร (kg/m²)', 'Live Lr (kg/m²)')}</label>
            <NumberInput value={trussInp.ll} limits={TRUSS_LIMITS.ll} onCommit={(v) => updateTruss({ ll: v })} />
          </div>
          <div>
            <label>{tr('WL ลม (kg/m²)', 'Wind WL (kg/m²)')}</label>
            <NumberInput value={trussInp.wl} limits={TRUSS_LIMITS.wl} onCommit={(v) => updateTruss({ wl: v })} />
          </div>
          <div>
            <label>{tr('ความสูงชายคาจากพื้น (ม.)', 'Eave height above ground (m)')}</label>
            <NumberInput step="0.5" value={trussInp.eaveH ?? 4} limits={TRUSS_LIMITS.eaveH} onCommit={(v) => updateTruss({ eaveH: v })} />
          </div>
          <div>
            <label>{tr('สภาพพื้นที่รับลม', 'Wind terrain')}</label>
            <select value={trussInp.terrain ?? 'urban'} onChange={(e) => updateTruss({ terrain: e.target.value as 'urban' | 'open' })}>
              <option value="urban">{tr('ในเมือง', 'Urban')}</option>
              <option value="open">{tr('ที่โล่ง / ชายทะเล', 'Open terrain / coast')}</option>
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('การกระจายแรงลม', 'Wind distribution')}</label>
            <select
              value={trussInp.windByFace === false ? 'uniform' : 'face'}
              onChange={(e) => updateTruss({ windByFace: e.target.value === 'face' })}
            >
              <option value="face">{tr('แยกผืนตามทิศลม + ลมเท่ากันทุกผืน', 'By slope and direction + uniform')}</option>
              <option value="uniform">{tr('ลมเท่ากันทุกผืนอย่างเดียว', 'Uniform only')}</option>
            </select>
          </div>
          <div>
            <label>{tr('Point ล่าง (kg)', 'Bottom Pt (kg)')}</label>
            <NumberInput value={trussInp.ptBot} limits={TRUSS_LIMITS.ptBot} onCommit={(v) => updateTruss({ ptBot: v })} />
          </div>
        </div>
        <div style={{ marginBottom: 6 }}>
          <label>{tr('ระยะค้ำข้างคอร์ดล่าง (ม., 0 = ไม่มีค้ำ)', 'Bottom chord brace spacing (m, 0 = none)')}</label>
          <NumberInput step="0.5" value={trussInp.bcBraceM ?? 0} limits={TRUSS_LIMITS.bcBraceM} onCommit={(v) => updateTruss({ bcBraceM: v })} />
          <div className="support-note">
            {tr(
              'ลมยกทำให้คอร์ดล่างรับแรงอัด หน้างานต้องมีค้ำข้างไม่ห่างกว่าค่านี้',
              'Wind uplift puts the bottom chord in compression. Lateral braces on site must not be further apart than this.'
            )}
          </div>
        </div>

        {getLoadWarnings(trussInp).map((w) => (
          <div key={w.field} className="warn-box" role="alert" style={{ marginBottom: 6, fontSize: 11 }}>
            {tr(w.th, w.en)}{' '}
            <button type="button" className="btn btn-sm" onClick={() => updateTruss({ [w.field]: w.min })}>
              {tr(`ใช้ ${w.min}`, `Use ${w.min}`)}
            </button>
          </div>
        ))}
          </section>
        )}
      </>
  );
}

/** Who and what the report and drawings are for. Not part of the calculation. */
export function ProjectFields({ inp, onChange }: { inp: RoofInputs | TrussInputs; onChange: (patch: Pick<RoofInputs, 'projectName' | 'engineer' | 'licenseNo'>) => void }) {
  const { tr } = useI18n();
  const field = (key: 'projectName' | 'engineer' | 'licenseNo', name: string, wide = false) => (
    <div style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <label htmlFor={`prj-${key}`}>{name}</label>
      <input id={`prj-${key}`} value={inp[key] || ''} onChange={(e) => onChange({ [key]: e.target.value })} />
    </div>
  );
  return (
    <div className="field-grid">
      {field('projectName', tr('ชื่อโครงการ', 'Project name'), true)}
      {field('engineer', tr('วิศวกรผู้ออกแบบ', 'Engineer'))}
      {field('licenseNo', tr('เลขทะเบียน กว.', 'Licence no.'))}
    </div>
  );
}
