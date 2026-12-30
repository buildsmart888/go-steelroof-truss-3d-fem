import { SECTIONS } from '../engine/sections';
import { useI18n } from '../i18n/I18nContext';
import { sectionName } from '../i18n/text';
import type { SectionType, SteelSection } from '../types/steel';

const SHAPES: Array<[type: SectionType | 'G', th: string, en: string]> = [
  ['BOX', 'เหล็กกล่อง', 'Hollow box'], ['PIPE', 'ท่อกลมดำ', 'Round pipe'], ['C', 'เหล็กตัว C (Light Lip)', 'Lipped channel'], ['2C', 'ตัว C ประกบคู่', 'Double channel'],
  ['G', 'แปกัลวาไนซ์ C / Z (G450)', 'Galvanized C / Z (G450)'], ['Z', 'เหล็กตัว Z', 'Zed'], ['H', 'H-Beam / I-Beam', 'H-beam / I-beam'], ['L', 'เหล็กฉาก', 'Equal angle'], ['2L', 'เหล็กฉากคู่', 'Double angle'],
];
const shapeOf = (s: SteelSection) => (s.isColdFormed ? 'G' : s.type);

/** List of steel sections by shape, small to large */
export default function SectionSelect({ value, onChange, options = SECTIONS, label }: { value: string; onChange: (id: string) => void; options?: readonly SteelSection[]; label?: string }) {
  const { tr } = useI18n();
  const groups = SHAPES.map(([type, th, en]) => ({
    name: tr(th, en),
    list: options.filter((s) => shapeOf(s) === type).sort((a, b) => a.d - b.d || a.b - b.b || (a.tw ?? a.t) - (b.tw ?? b.t)),
  })).filter((g) => g.list.length);
  const items = (list: SteelSection[]) => list.map((s) => <option key={s.id} value={s.id}>{sectionName(tr, s)} ({s.w} kg/m)</option>);
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      {groups.length === 1 ? items(groups[0].list) : groups.map((g) => <optgroup key={g.name} label={g.name}>{items(g.list)}</optgroup>)}
    </select>
  );
}
