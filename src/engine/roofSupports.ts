import type { ModelIssue, RoofInputs, Support3D, SupportType } from '../types/steel';

/** An imported column closer than this to a beam line is taken as standing on it (m). */
export const COLUMN_SNAP = 0.15;

const cm = (v: number) => Math.round(v * 100) + 0; // + 0 turns −0 into 0

/** Column key that depends on position only, so changing the column spacing never moves a setting to another column. */
export const supportKey = (x: number, y: number): string => `C@${cm(x)},${cm(y)}`;

export interface PlacedColumn {
  label: string;
  /** Position on the beam line (m) */
  x: number;
  y: number;
  /** Real column position as imported (m) */
  srcX: number;
  srcY: number;
}

/**
 * Puts imported columns on the beam grid.
 * Every column is either placed or listed in `outside`; none is dropped or invented.
 */
export function placeImportedColumns(
  cols: NonNullable<RoofInputs['customSupports']>,
  xLines: number[],
  yLines: number[],
  inside: (x: number, y: number) => boolean
): { placed: PlacedColumn[]; outside: string[]; duplicated: string[] } {
  const placed: PlacedColumn[] = [];
  const outside: string[] = [];
  const duplicated: string[] = [];
  const nearest = (v: number, lines: number[]) => {
    const best = lines.reduce((b, l) => (Math.abs(l - v) < Math.abs(b - v) ? l : b), Infinity);
    return Math.abs(best - v) <= COLUMN_SNAP + 1e-6 ? best : v;
  };
  cols.forEach((c) => {
    const label = c.label || c.id;
    const nx = nearest(c.x, xLines);
    const ny = nearest(c.y, yLines);
    const spot = ([[nx, ny], [nx, c.y], [c.x, ny], [c.x, c.y]] as const).find(([x, y]) => inside(x, y));
    if (!spot) {
      outside.push(label);
      return;
    }
    if (placed.some((p) => Math.hypot(p.x - spot[0], p.y - spot[1]) < 0.05)) {
      duplicated.push(label);
      return;
    }
    placed.push({ label, x: spot[0], y: spot[1], srcX: c.x, srcY: c.y });
  });
  return { placed, outside, duplicated };
}

export function importedColumnIssues(
  total: number,
  placed: PlacedColumn[],
  outside: string[],
  duplicated: string[]
): ModelIssue[] {
  const issues: ModelIssue[] = [];
  const list = (names: string[]) => names.slice(0, 8).join(', ') + (names.length > 8 ? ` +${names.length - 8}` : '');
  if (outside.length) {
    issues.push({
      level: 'error',
      th: `เสานำเข้า ${outside.length} จาก ${total} ต้นอยู่นอกแนวหลังคา (${list(outside)}) จึงไม่ได้รับแรง กรุณาแก้ขนาด W, L หรือปีกให้ตรงกับผังเสา`,
      en: `${outside.length} of ${total} imported columns are outside the roof (${list(outside)}) and carry no load. Adjust W, L or the wing to match the column plan.`,
    });
  }
  if (duplicated.length) {
    issues.push({
      level: 'error',
      th: `เสานำเข้าอยู่ตำแหน่งเดียวกัน (${list(duplicated)}) กรุณาลบต้นที่ซ้ำในไฟล์`,
      en: `Imported columns share the same position (${list(duplicated)}). Remove the duplicates from the file.`,
    });
  }
  const shift = Math.max(0, ...placed.map((p) => Math.hypot(p.x - p.srcX, p.y - p.srcY)));
  if (shift > 0.02) {
    issues.push({
      level: 'info',
      th: `เลื่อนหัวเสาในแบบจำลองไม่เกิน ${(shift * 100).toFixed(0)} ซม. ให้ตรงแนวคาน ไฟล์แรงปฏิกิริยายังใช้พิกัดเสาจริง`,
      en: `Column heads were moved by up to ${(shift * 100).toFixed(0)} cm onto the beam lines. Exported reactions keep the real column positions.`,
    });
  }
  return issues;
}

/** Restraint of one column: its own setting first, then the setting for all columns. */
export function resolveSupportType(s: Support3D, inp: RoofInputs): SupportType {
  const own = inp.supportOverrides?.[s.key ?? ''];
  if (own) return own;
  if (inp.supportMode === 'spring') return 'spring';
  if (inp.supportMode === 'roller') return s.farRelease ?? 'pin';
  return 'pin';
}

/** Which horizontal directions a support holds rigidly. The vertical direction is always held. */
export const heldDirections = (t: SupportType | undefined): { x: boolean; y: boolean } => ({
  x: t !== 'rollerX' && t !== 'rollerXY' && t !== 'spring',
  y: t !== 'rollerY' && t !== 'rollerXY' && t !== 'spring',
});

export const DEFAULT_SUPPORT_K = 350;

export const SUPPORT_TYPE_LABEL: Record<SupportType, { th: string; en: string }> = {
  pin: { th: 'Pin ยึดแน่น', en: 'Pin' },
  rollerX: { th: 'Roller เลื่อนแกน X', en: 'Roller, free in X' },
  rollerY: { th: 'Roller เลื่อนแกน Y', en: 'Roller, free in Y' },
  rollerXY: { th: 'Roller เลื่อนทั้ง X, Y', en: 'Roller, free in X and Y' },
  spring: { th: 'Spring ตามความแข็งเสา', en: 'Spring (column stiffness)' },
};
