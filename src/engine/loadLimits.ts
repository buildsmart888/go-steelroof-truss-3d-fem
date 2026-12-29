import type { LoadCode } from '../types/steel';

/**
 * Minimum design loads from Ministerial Regulation B.E. 2566 (Thailand):
 * - clause 11: roof live load ≥ 50 kg/m²
 * - clause 17: wind pressure ≥ 60 kg/m² (urban, height ≤ 10 m), 80 (10–20 m), 120 (20–40 m); 100/120/160 in open terrain
 * https://www.bsa.or.th/LAW1/MO-STRUCTURE-2566.html
 */
export const THAI_MIN_ROOF_LL = 50;
export const THAI_MIN_WIND = 60;

export interface LoadWarning {
  field: 'll' | 'wl';
  th: string;
  en: string;
}

export function getLoadWarnings(inp: { ll: number; wl: number; loadCode: LoadCode }): LoadWarning[] {
  if (inp.loadCode === 'aisc') return [];
  const out: LoadWarning[] = [];
  if (inp.ll < THAI_MIN_ROOF_LL) {
    out.push({
      field: 'll',
      th: `Lr ${inp.ll} kg/m² ต่ำกว่าค่าขั้นต่ำ ${THAI_MIN_ROOF_LL} kg/m² ตามกฎกระทรวง พ.ศ. 2566 ข้อ 11`,
      en: `Lr ${inp.ll} kg/m² is below the ${THAI_MIN_ROOF_LL} kg/m² minimum (Ministerial Regulation B.E. 2566, cl. 11)`,
    });
  }
  if (inp.wl < THAI_MIN_WIND) {
    out.push({
      field: 'wl',
      th: `ลม ${inp.wl} kg/m² ต่ำกว่าค่าขั้นต่ำ ${THAI_MIN_WIND} kg/m² ตามกฎกระทรวง พ.ศ. 2566 ข้อ 17 (ในเมือง สูงไม่เกิน 10 ม.)`,
      en: `Wind ${inp.wl} kg/m² is below the ${THAI_MIN_WIND} kg/m² minimum (Ministerial Regulation B.E. 2566, cl. 17, urban, up to 10 m)`,
    });
  }
  return out;
}
