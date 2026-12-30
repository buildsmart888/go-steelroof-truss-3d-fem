import type { RoofInputs, TrussInputs } from '../types/steel';
import { roofPlan } from './roofPlanes';

/**
 * Minimum design loads from Ministerial Regulation B.E. 2566 (Thailand):
 * - clause 11: roof live load ≥ 50 kg/m²
 * - clause 17: wind pressure ≥ 60 kg/m² (urban, height ≤ 10 m), 80 (10–20 m), 120 (20–40 m); 100/120/160 in open terrain
 * https://www.bsa.or.th/LAW1/MO-STRUCTURE-2566.html
 */
export const THAI_MIN_ROOF_LL = 50;
export const THAI_MIN_WIND = 60;

/** Minimum wind pressure for the height of the building and its surroundings (clause 17) */
export function thaiMinWind(height: number, terrain: 'urban' | 'open' = 'urban'): number {
  const row = terrain === 'open' ? [100, 120, 160] : [60, 80, 120];
  return height <= 10 ? row[0] : height <= 20 ? row[1] : row[2];
}

/** Height of the ridge above ground (m) */
export function ridgeHeight(inp: RoofInputs | TrussInputs): number {
  const eave = inp.eaveH ?? 4;
  if ('span' in inp) return eave + inp.rise + inp.edgeH;
  if (inp.roofType === 'free') return eave + Math.max(0, ...roofPlan(inp).arcs.flatMap((a) => [a.a.z, a.b.z]));
  const run = inp.roofType === 'leanto' ? inp.W : (inp.roofType === 'gable' ? inp.W : Math.min(inp.W, inp.L)) / 2;
  return eave + run * Math.tan((inp.slopeDeg * Math.PI) / 180);
}

export interface LoadWarning {
  field: 'll' | 'wl';
  min: number;
  th: string;
  en: string;
}

export function getLoadWarnings(inp: RoofInputs | TrussInputs): LoadWarning[] {
  if (inp.loadCode === 'aisc') return [];
  const out: LoadWarning[] = [];
  if (inp.ll < THAI_MIN_ROOF_LL) {
    out.push({
      field: 'll',
      min: THAI_MIN_ROOF_LL,
      th: `Lr ${inp.ll} kg/m² ต่ำกว่าค่าขั้นต่ำ ${THAI_MIN_ROOF_LL} kg/m² ตามกฎกระทรวง พ.ศ. 2566 ข้อ 11`,
      en: `Lr ${inp.ll} kg/m² is below the ${THAI_MIN_ROOF_LL} kg/m² minimum (Ministerial Regulation B.E. 2566, cl. 11)`,
    });
  }
  const height = ridgeHeight(inp);
  const terrain = inp.terrain ?? 'urban';
  const min = thaiMinWind(height, terrain);
  if (inp.wl < min) {
    const where = terrain === 'open' ? ['ที่โล่ง', 'open terrain'] : ['ในเมือง', 'urban'];
    out.push({
      field: 'wl',
      min,
      th: `ลม ${inp.wl} kg/m² ต่ำกว่าค่าขั้นต่ำ ${min} kg/m² ตามกฎกระทรวง พ.ศ. 2566 ข้อ 17 (${where[0]} สูง ${height.toFixed(1)} ม.)`,
      en: `Wind ${inp.wl} kg/m² is below the ${min} kg/m² minimum (Ministerial Regulation B.E. 2566, cl. 17, ${where[1]}, ${height.toFixed(1)} m high)`,
    });
  }
  return out;
}
