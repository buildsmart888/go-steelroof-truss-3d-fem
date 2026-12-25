import type { DesignMethod, LoadCode, LoadCombination } from '../types/steel';

/**
 * Load combinations aligned with:
 * - Thai Ministerial Regulation B.E. 2566 / EIT (วสท.):
 *   1.4D + 1.7Lr, 0.75(1.4D + 1.7Lr + 1.6W), 0.9D + 1.6W (and uplift -W)
 * - AISC 360 / ASCE 7 LRFD & ASD
 */
export function getLoadCombinations(method: DesignMethod, loadCode: LoadCode): LoadCombination[] {
  const thai: LoadCombination[] = [
    { id: 'U1', name: '1.4D + 1.7Lr', D: 1.4, Lr: 1.7, W: 0, isStrength: true },
    { id: 'U2', name: '0.75(1.4D + 1.7Lr + 1.6W+)', D: 1.05, Lr: 1.275, W: 1.2, isStrength: true },
    { id: 'U3', name: '0.75(1.4D + 1.7Lr + 1.6W−)', D: 1.05, Lr: 1.275, W: -1.2, isStrength: true },
    { id: 'U4', name: '0.9D + 1.6W+', D: 0.9, Lr: 0, W: 1.6, isStrength: true },
    { id: 'U5', name: '0.9D + 1.6W− (Uplift)', D: 0.9, Lr: 0, W: -1.6, isStrength: true },
  ];

  const aisc: LoadCombination[] = [
    { id: 'A1', name: '1.4D', D: 1.4, Lr: 0, W: 0, isStrength: true },
    { id: 'A2', name: '1.2D + 1.6Lr', D: 1.2, Lr: 1.6, W: 0, isStrength: true },
    { id: 'A3', name: '1.2D + 0.5Lr + 1.0W+', D: 1.2, Lr: 0.5, W: 1.0, isStrength: true },
    { id: 'A4', name: '1.2D + 0.5Lr + 1.0W−', D: 1.2, Lr: 0.5, W: -1.0, isStrength: true },
    { id: 'A5', name: '0.9D + 1.0W+', D: 0.9, Lr: 0, W: 1.0, isStrength: true },
    { id: 'A6', name: '0.9D + 1.0W− (Uplift)', D: 0.9, Lr: 0, W: -1.0, isStrength: true },
  ];

  const asd: LoadCombination[] = [
    { id: 'S1', name: 'D', D: 1.0, Lr: 0, W: 0, isStrength: true },
    { id: 'S2', name: 'D + Lr', D: 1.0, Lr: 1.0, W: 0, isStrength: true },
    { id: 'S3', name: 'D + 0.75Lr + 0.45W+', D: 1.0, Lr: 0.75, W: 0.45, isStrength: true },
    { id: 'S4', name: 'D + 0.75Lr + 0.45W−', D: 1.0, Lr: 0.75, W: -0.45, isStrength: true },
    { id: 'S5', name: 'D + 0.6W+', D: 1.0, Lr: 0, W: 0.6, isStrength: true },
    { id: 'S6', name: '0.6D + 0.6W− (Uplift)', D: 0.6, Lr: 0, W: -0.6, isStrength: true },
  ];

  const sls: LoadCombination = {
    id: 'SLS',
    name: '1.0D + 1.0Lr (ใช้งาน)',
    D: 1.0,
    Lr: 1.0,
    W: 0,
    isStrength: false,
  };

  if (method === 'ASD') return [...asd, sls];
  if (loadCode === 'thai2566') return [...thai, sls];
  if (loadCode === 'aisc') return [...aisc, sls];
  return [...thai, ...aisc, sls];
}

export function getDisplayCases(combos: LoadCombination[]): LoadCombination[] {
  return [
    { id: 'DL', name: 'Dead Load (น้ำหนักคงที่)', D: 1, Lr: 0, W: 0, isStrength: false },
    { id: 'Lr', name: 'Roof Live Load (น้ำหนักจร)', D: 0, Lr: 1, W: 0, isStrength: false },
    { id: 'Wp', name: 'Wind Pressure (+W กดลม)', D: 0, Lr: 0, W: 1, isStrength: false },
    { id: 'Wm', name: 'Wind Uplift (−W แรงยก)', D: 0, Lr: 0, W: -1, isStrength: false },
    ...combos,
  ];
}
