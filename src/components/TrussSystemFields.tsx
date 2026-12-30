import { BRACING_LIMITS, CANTILEVER_LIMITS, DEFAULT_CANTILEVER, PURLIN_LIMITS, SECONDARY_LIMITS } from '../engine/projectSchema';
import { DEFAULT_SECONDARY, hasSecondary, secondaryPanels, tooDeep } from '../engine/secondaryTruss';
import { isRod, RODS_ROUND } from '../engine/sections';
import { BRACE_SECTIONS, DEFAULT_BRACING, DEFAULT_PURLINS, PURLIN_SECTIONS, purlinRows, RAFTER_SECTIONS, STRUT_SECTIONS } from '../engine/trussSystem';
import { MIN_END_DEPTH } from '../engine/truss2dSolver';
import { useI18n } from '../i18n/I18nContext';
import type { SecondaryTruss, TrussBracing, TrussCantilever, TrussInputs, TrussModel, TrussPurlins } from '../types/steel';
import { IconBracing, IconPurlin, IconTruss } from './icons';
import { NumberInput } from './NumberInput';
import SectionSelect from './SectionSelect';

interface Props {
  inp: TrussInputs;
  onChange: (patch: Partial<TrussInputs>) => void;
}

function useParts({ inp, onChange }: Props) {
  return {
    sub: inp.secondary, pur: inp.purlins, bra: inp.bracing,
    setSub: (p: Partial<SecondaryTruss>) => onChange({ secondary: { ...DEFAULT_SECONDARY, ...inp.secondary, ...p } }),
    setPur: (p: Partial<TrussPurlins>) => onChange({ purlins: { ...DEFAULT_PURLINS, ...inp.purlins, ...p } }),
    setBra: (p: Partial<TrussBracing>) => onChange({ bracing: { ...DEFAULT_BRACING, ...inp.bracing, ...p } }),
  };
}

/** Panels with webs past the supports, chosen for each side */
export function TrussCantileverFields({ inp, model, onChange }: Props & { model: TrussModel }) {
  const { tr } = useI18n();
  const c = inp.cantilever;
  const set = (p: Partial<TrussCantilever>) => {
    const next = { ...DEFAULT_CANTILEVER, left: 0, right: 0, ...c, ...p };
    // Webs need some depth over the support to start from
    onChange({ cantilever: next.left || next.right ? next : undefined, ...(next.left + next.right > 0 && inp.edgeH < MIN_END_DEPTH && inp.type !== 'flat-pratt' && { edgeH: 0.5 }) });
  };
  const blocked = hasSecondary(inp);
  const side = (key: 'left' | 'right', th: string, en: string, lo: string) => (
    <div>
      <label className="check-row" style={{ margin: 0 }}>
        <input type="checkbox" disabled={blocked} checked={!!c?.[key]} onChange={(e) => set({ [key]: e.target.checked ? 1 : 0 })} />
        {tr(th, en, lo)}
      </label>
      <NumberInput value={c?.[key] ?? 0} disabled={blocked || !c?.[key]} aria-label={tr(`จำนวนช่อง ${th}`, `Panels, ${en.toLowerCase()}`, `ຈຳນວນຊ່ອງ ${lo}`)} limits={CANTILEVER_LIMITS[key]} onCommit={(v) => set({ [key]: v })} />
    </div>
  );
  const missing = c && !blocked && (['left', 'right'] as const).some((k) => c[k] > 0 && model.inp.cantilever?.[k] === c[k] && model.out[k].top.length === 0);
  return (
    <section>
      <div className="sec-heading"><IconTruss /> {tr('ช่องลายยื่นพ้นจุดรองรับ', 'Panels past the supports', 'ຊ່ອງລາຍຢື່ນພົ້ນຈຸດຮອງຮັບ')}</div>
      <div className="field-grid">
        {side('left', 'ด้านซ้าย (ช่อง)', 'Left side (panels)', 'ດ້ານຊ້າຍ (ຊ່ອງ)')}
        {side('right', 'ด้านขวา (ช่อง)', 'Right side (panels)', 'ດ້ານຂວາ (ຊ່ອງ)')}
        <div>
          <label>{tr('กว้างช่องละ (ม.)', 'Panel length (m)', 'ກວ້າງຊ່ອງລະ (ມ.)')}</label>
          <NumberInput step="0.1" value={c?.width ?? DEFAULT_CANTILEVER.width} disabled={blocked || !c} limits={CANTILEVER_LIMITS.width} onCommit={(width) => set({ width })} />
        </div>
      </div>
      <div className="support-note">
        {blocked
          ? tr('ใช้พร้อมโครงถักรองไม่ได้ เอาโครงถักรองออกก่อน', 'Not together with secondary trusses. Remove those first.', 'ໃຊ້ພ້ອມໂຄງຖັກຮອງບໍ່ໄດ້')
          : tr('นับจากจุดรองรับออกไปด้านนอก คอร์ดบนลาดต่อเนื่อง ความลึกสอบเหลือครึ่งหนึ่งที่ปลาย ส่วนชายคา OH ต่อจากช่องสุดท้าย', 'Counted from the support outwards. The top chord keeps its slope and the depth halves at the tip. The plain overhang starts after the last panel.', 'ນັບຈາກຈຸດຮອງຮັບອອກໄປດ້ານນອກ ຄວາມເລິກສອບເຫຼືອເຄິ່ງໜຶ່ງທີ່ປາຍ')}
      </div>
      {c && !blocked && <div className="support-note">{tr('คอร์ดล่างช่วงยื่นรับแรงอัด ต้องมีท่อนยึดปลายยื่นตามยาวอาคาร', 'The bottom chord of these panels is in compression: tie the tips together along the building.', 'ຄໍດລຸ່ມຊ່ວງຢື່ນຮັບແຮງອັດ ຕ້ອງມີທ່ອນຢຶດປາຍຕາມຍາວອາຄານ')}</div>}
      {missing && <div className="warn-box" role="alert">{tr(`โครงตื้นกว่า ${MIN_END_DEPTH} ม. ที่จุดรองรับ จึงใส่ช่องลายไม่ได้ เพิ่มค่า "ลึกที่จุดรองรับ" ในขั้นขอบเขต`, `The truss is shallower than ${MIN_END_DEPTH} m over the support. Raise "Depth at the support" in the Outline step.`, `ໂຄງຕື້ນກວ່າ ${MIN_END_DEPTH} ມ. ທີ່ຈຸດຮອງຮັບ ເພີ່ມຄວາມເລິກກ່ອນ`)}</div>}
    </section>
  );
}

/** What stands between the main trusses: secondary trusses, purlins with sag rods, and X-bracing */
export function TrussSystemFields({ inp, model, onChange }: Props & { model: TrussModel }) {
  const { tr } = useI18n();
  const { sub, pur, bra, setSub, setPur, setBra } = useParts({ inp, onChange });
  if (inp.nBays < 2) {
    return (
      <section>
        <div className="sec-heading"><IconPurlin /> {tr('ระหว่างโครงถัก', 'Between the trusses')}</div>
        <div className="support-note">{tr('ตั้งจำนวนโครงตั้งแต่ 2 โครงขึ้นไปในขั้นขอบเขต เพื่อใส่โครงถักรอง แป sag rod และค้ำยัน X', 'Set two or more trusses in the Outline step to add secondary trusses, purlins, sag rods and X-bracing.')}</div>
      </section>
    );
  }
  const deep = sub ? tooDeep(model, sub.depth) : [];
  const rows = purlinRows(model);
  return (
    <>
      <section>
        <div className="sec-heading"><IconTruss /> {tr('โครงถักรอง', 'Secondary trusses')}</div>
        <label className="check-row">
          <input type="checkbox" checked={!!sub} onChange={(e) => onChange({ secondary: e.target.checked ? DEFAULT_SECONDARY : undefined })} />
          {tr('ใส่โครงถักรองพาดระหว่างโครงหลัก', 'Add trusses between the main trusses')}
        </label>
        {sub && (
          <>
            <div className="field-grid">
              <div>
                <label>{tr('รูปแบบ', 'Type')}</label>
                <select value={sub.type} onChange={(e) => setSub({ type: e.target.value as SecondaryTruss['type'] })}>
                  <option value="warren">Warren</option>
                  <option value="pratt">Pratt</option>
                  <option value="howe">Howe</option>
                  <option value="fink">Fink</option>
                </select>
              </div>
              <div>
                <label>{tr('ความลึก (ม.)', 'Depth (m)')}</label>
                <NumberInput step="0.05" value={sub.depth} limits={SECONDARY_LIMITS.depth} onCommit={(depth) => setSub({ depth })} />
              </div>
              <div>
                <label>{tr('จำนวนช่อง', 'Panels')}</label>
                <NumberInput step="2" value={sub.panels} limits={SECONDARY_LIMITS.panels} onCommit={(panels) => setSub({ panels })} />
              </div>
              <div>
                <label>{tr('วางทุกกี่ช่องของโครงหลัก', 'One every n main panels')}</label>
                <NumberInput value={sub.every} limits={SECONDARY_LIMITS.every} onCommit={(every) => setSub({ every })} />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label>{tr('ระยะค้ำข้างคอร์ดล่าง (ม., 0 = ไม่มีค้ำ)', 'Bottom chord brace spacing (m, 0 = none)')}</label>
                <NumberInput step="0.5" value={sub.bcBraceM} limits={SECONDARY_LIMITS.bcBraceM} onCommit={(bcBraceM) => setSub({ bcBraceM })} />
              </div>
            </div>
            <div className="support-note">
              {tr(`${secondaryPanels(inp.panels, sub.every).length} แนว ช่วงพาด ${inp.spacing.toFixed(2)} ม. รับหลังคาแล้วถ่ายลงโครงหลักที่จุดต่อ`, `${secondaryPanels(inp.panels, sub.every).length} lines spanning ${inp.spacing.toFixed(2)} m. They carry the roof and pass it to the main trusses at the joints.`)}
            </div>
            {deep.length > 0 && (
              <div className="warn-box" role="alert">
                {tr(`โครงหลักตื้นกว่าโครงรองที่ ${deep.length} จุดต่อ คอร์ดล่างของโครงรองจะต่ำกว่าโครงหลัก ลดความลึกหรือเพิ่มความสูงโครงหลัก`, `The main truss is shallower than the secondary one at ${deep.length} joints. Reduce the depth or raise the main truss.`)}
              </div>
            )}
          </>
        )}
      </section>
      <section>
        <div className="sec-heading"><IconPurlin /> {tr('แปและ sag rod', 'Purlins and sag rods')}</div>
        <label className="check-row">
          <input type="checkbox" checked={!!pur} onChange={(e) => onChange({ purlins: e.target.checked ? DEFAULT_PURLINS : undefined })} />
          {tr('ใส่และคำนวณแป', 'Add and design purlins')}
        </label>
        {pur && (
          <>
            <div className="field-grid">
              <div>
                <label>{tr('ระยะแปสูงสุด (ม.)', 'Purlin spacing, max (m)')}</label>
                <NumberInput step="0.1" value={pur.spacing} limits={PURLIN_LIMITS.spacing} onCommit={(spacing) => setPur({ spacing })} />
              </div>
              <div>
                <label>Sag rod</label>
                <select value={pur.sagRods} onChange={(e) => setPur({ sagRods: Number(e.target.value) })}>
                  <option value={0}>{tr('ไม่ใส่', 'None')}</option>
                  <option value={1}>{tr('1 แถวต่อช่วง', '1 row per span')}</option>
                  <option value={2}>{tr('2 แถวต่อช่วง', '2 rows per span')}</option>
                </select>
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label>{tr('แปเมื่อลมยก', 'Purlins under uplift')}</label>
                <select value={pur.uplift} onChange={(e) => setPur({ uplift: e.target.value as TrussPurlins['uplift'] })}>
                  <option value="lb">{tr('ค้ำข้างที่ sag rod (LTB)', 'Braced at the sag rods (LTB)')}</option>
                  <option value="R">{tr('ยึดแผ่นด้วยสกรูตลอด (R factor)', 'Screwed to the sheeting (R factor)')}</option>
                </select>
              </div>
            </div>
            <div className="support-note">
              {tr(`${rows.length} แนว มีแปที่จุดต่อโครงถักทุกจุดเสมอ`, `${rows.length} rows, always one at every joint of the truss.`)}
              {sub && ` ${tr('มีจันทันพาดบนโครงถักรองเพื่อรับแป', 'Rafters lie on the secondary trusses to carry them.')}`}
            </div>
          </>
        )}
      </section>
      <section>
        <div className="sec-heading"><IconBracing /> {tr('ค้ำยัน X (X-bracing)', 'X-bracing')}</div>
        <label className="check-row">
          <input type="checkbox" checked={!!bra} onChange={(e) => onChange({ bracing: e.target.checked ? DEFAULT_BRACING : undefined })} />
          {tr('ใส่และคำนวณค้ำยัน X ในระนาบหลังคา', 'Add and design X-bracing in the roof plane')}
        </label>
        {bra && (
          <>
            <div className="field-grid">
              <div>
                <label>{tr('จำนวนช่วงที่ค้ำยัน', 'Braced bays')}</label>
                <NumberInput value={bra.bays} limits={BRACING_LIMITS.bays} onCommit={(bays) => setBra({ bays })} />
              </div>
              <div>
                <label>{tr('X หนึ่งตัวต่อกี่ช่อง', 'Panels per X')}</label>
                <NumberInput value={bra.every} limits={BRACING_LIMITS.every} onCommit={(every) => setBra({ every })} />
              </div>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={bra.vertical} onChange={(e) => setBra({ vertical: e.target.checked })} />
              {tr('เพิ่ม X แนวดิ่งและเหล็กยึดคอร์ดล่าง', 'Add upright X and bottom chord ties')}
            </label>
            {bra.vertical && (
              <div className="field-grid">
                <div>
                  <label>{tr('ทุกกี่ช่องของโครงหลัก', 'One every n panels')}</label>
                  <NumberInput value={bra.vertEvery} limits={BRACING_LIMITS.vertEvery} onCommit={(vertEvery) => setBra({ vertEvery })} />
                </div>
              </div>
            )}
            <div className="support-note">
              {tr('รับลมหน้าจั่วและกันคอร์ดบนโก่งข้าง แรงที่หัวเสาต้องมีค้ำยันเสาหรือโครงรับต่อ', 'Takes the wind on the gables and holds the top chords. The columns below need bracing or frames for the force at the eaves.')}
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** Sections of those parts */
export function TrussSystemSections({ inp, onChange }: Props) {
  const { tr } = useI18n();
  const { sub, pur, bra, setSub, setPur, setBra } = useParts({ inp, onChange });
  if (inp.nBays < 2 || (!sub && !pur && !bra)) return null;
  const row = (name: string, field: React.ReactNode) => <div key={name}><label>{name}</label>{field}</div>;
  return (
    <>
      {sub && (
        <section>
          <div className="sec-heading"><IconTruss /> {tr('หน้าตัดโครงถักรอง', 'Secondary truss sections')}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {([['tc', 'คอร์ดบน', 'Top chord'], ['bc', 'คอร์ดล่าง', 'Bottom chord'], ['vt', 'แนวดิ่ง', 'Vertical'], ['dg', 'แนวทแยง', 'Diagonal']] as const).map(([g, th, en]) =>
              row(tr(th, en), <SectionSelect value={sub.sections[g]} onChange={(id) => setSub({ sections: { ...sub.sections, [g]: id } })} />))}
          </div>
        </section>
      )}
      {(pur || bra) && (
        <section>
          <div className="sec-heading"><IconPurlin /> {tr('หน้าตัดแปและค้ำยัน', 'Purlin and bracing sections')}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {pur && row(tr('แป', 'Purlin'), <SectionSelect value={pur.sec} options={PURLIN_SECTIONS} onChange={(sec) => setPur({ sec })} />)}
            {pur && pur.sagRods > 0 && row('Sag rod', <SectionSelect value={pur.rod} options={RODS_ROUND} onChange={(rod) => setPur({ rod })} />)}
            {pur && sub && row(tr('จันทันบนโครงถักรอง', 'Rafter on the secondary trusses'), <SectionSelect value={pur.rafterSec} options={RAFTER_SECTIONS} onChange={(rafterSec) => setPur({ rafterSec })} />)}
            {bra && row(tr('ชนิดค้ำยัน X', 'X-bracing bar'), (
              <select value={isRod(bra.dg) ? 'rod' : 'angle'} onChange={(e) => setBra({ dg: e.target.value === 'rod' ? DEFAULT_BRACING.dg : 'L-50x50x4' })}>
                <option value="rod">{tr('เหล็กกลม + เกลียวเร่ง', 'Round bar + turnbuckle')}</option>
                <option value="angle">{tr('เหล็กฉาก', 'Angle')}</option>
              </select>
            ))}
            {bra && row(tr('ขนาดค้ำยัน X', 'X-bracing size'), <SectionSelect value={bra.dg} options={isRod(bra.dg) ? RODS_ROUND : BRACE_SECTIONS} onChange={(dg) => setBra({ dg })} />)}
            {bra && row(tr('ท่อนค้ำระหว่างโครง', 'Strut between trusses'), <SectionSelect value={bra.strut} options={STRUT_SECTIONS} onChange={(strut) => setBra({ strut })} />)}
          </div>
        </section>
      )}
    </>
  );
}
