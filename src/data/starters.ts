import { INITIAL_ROOF, INITIAL_TRUSS } from '../engine/projectSchema';
import { DEFAULT_BRACING, DEFAULT_PURLINS } from '../engine/trussSystem';
import { reshapeRoof } from '../engine/roofSketch';
import type { RoofInputs, TrussInputs } from '../types/steel';

type Text3 = [th: string, en: string, lo: string];
export type Starter = { id: string; name: Text3; detail: Text3 } & ({ module: 'roof'; make: () => RoofInputs } | { module: 'truss'; make: () => TrussInputs });

// The project name stays empty: a sample's name would end up on the drawings of the real job
const roof = (roofType: RoofInputs['roofType'], patch: Partial<RoofInputs>) => () =>
  reshapeRoof({ ...INITIAL_ROOF, projectName: '', ...patch, sections: { ...INITIAL_ROOF.sections, ...patch.sections } }, { roofType });
const truss = (patch: Partial<TrussInputs>) => (): TrussInputs =>
  ({ ...INITIAL_TRUSS, projectName: '', ...patch, sections: { ...INITIAL_TRUSS.sections, ...patch.sections } });

/** Finished samples to open and change. Each one is stable and passes every check as it stands. */
export const STARTERS: Starter[] = [
  {
    id: 'hip', module: 'roof',
    name: ['บ้านหลังคาปั้นหยา', 'Hip roof house', 'ເຮືອນຫຼັງຄາປັ້ນຫຍາ'],
    detail: ['8 × 12 ม. ลาด 25°', '8 × 12 m, 25° slope', '8 × 12 ມ. ລາດ 25°'],
    make: roof('hip', { sections: { ...INITIAL_ROOF.sections, eave: 'BOX-150x100x4.5', rafter: '2C-100x50x2.3' } }),
  },
  {
    id: 'gable', module: 'roof',
    name: ['บ้านหลังคาจั่ว', 'Gable roof house', 'ເຮືອນຫຼັງຄາຈົ່ວ'],
    detail: ['6 × 9 ม. ลาด 25°', '6 × 9 m, 25° slope', '6 × 9 ມ. ລາດ 25°'],
    make: roof('gable', { W: 6, L: 9, colSp: 3 }),
  },
  {
    id: 'L', module: 'roof',
    name: ['บ้านรูปตัว L', 'L-shaped house', 'ເຮືອນຮູບຕົວ L'],
    detail: ['6 × 12 ม. ปีก 5 × 5 ม.', '6 × 12 m, 5 × 5 m wing', '6 × 12 ມ. ປີກ 5 × 5 ມ.'],
    make: roof('L', { W: 6, L: 12, wingW: 5, wingL: 5 }),
  },
  {
    id: 'leanto', module: 'roof',
    name: ['โรงจอดรถเพิงหมาแหงน', 'Lean-to carport', 'ບ່ອນຈອດລົດຫຼັງຄາລາດດຽວ'],
    detail: ['5 × 6 ม. ลาด 10° ไม่มีฝ้า', '5 × 6 m, 10° slope, no ceiling', '5 × 6 ມ. ລາດ 10° ບໍ່ມີຝ້າ'],
    make: roof('leanto', { W: 5, L: 6, colSp: 3, slopeDeg: 10, dlCeil: 0 }),
  },
  {
    id: 'pratt', module: 'truss',
    name: ['โครงถักช่วง 12 ม.', '12 m truss', 'ໂຄງຖັກຊ່ວງ 12 ມ.'],
    detail: ['Pratt สูง 2 ม. ห่างกัน 4 ม.', 'Pratt, 2 m high, 4 m apart', 'Pratt ສູງ 2 ມ. ຫ່າງກັນ 4 ມ.'],
    make: truss({}),
  },
  {
    id: 'warehouse', module: 'truss',
    name: ['โกดังพร้อมแปและค้ำยัน', 'Warehouse with purlins and bracing', 'ສາງພ້ອມແປ ແລະ ຄ້ຳຍັນ'],
    detail: ['ช่วง 15 ม. ยาว 25 ม. มี sag rod และ X', '15 m span, 25 m long, sag rods and X', 'ຊ່ວງ 15 ມ. ຍາວ 25 ມ. ມີ sag rod ແລະ X'],
    make: truss({
      span: 15, rise: 2, edgeH: 0.8, panels: 10, spacing: 5, nBays: 5, dlCeil: 0,
      sections: { tc: 'BOX-90x90x2.3', bc: 'BOX-75x75x1.6', vt: 'BOX-75x38x1.6', dg: 'BOX-50x50x2.3' },
      purlins: { ...DEFAULT_PURLINS, sec: 'C-125x50x20x2.3' },
      bracing: { ...DEFAULT_BRACING, strut: 'PIPE-76.3x2.8' },
    }),
  },
];
