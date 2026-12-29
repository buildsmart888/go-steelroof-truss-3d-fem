import type { DesignMethod, LoadCode, LoadCombination } from '../types/steel';
import type { WindCase } from './wind';

/**
 * Load combinations:
 * - Thai Ministerial Regulation B.E. 2566, clause 7 (strength): 1.4D+1.7L, 0.75(1.4D+1.7L)+1.6W, 0.9D+1.6W
 * - Thai Ministerial Regulation B.E. 2566, clause 6 (working stress): D+L, D+0.75(L+W), 0.6D+W
 * - ASCE 7 LRFD & ASD
 *
 * Wind level: the regulation's minimum pressures are service-level, and ASCE 7 combinations expect strength-level wind.
 * With loadCode 'aisc' the user's `wl` is taken as strength-level (1.0W / 0.6W). With 'both' a single service-level `wl`
 * feeds both codes, so the ASCE set uses its equivalent W_ult = 1.6W.
 */
const pair = (
  id: number,
  prefix: string,
  name: string,
  D: number,
  Lr: number,
  W: number
): LoadCombination[] => [
  { id: `${prefix}${id}`, name: `${name}+`, D, Lr, W, isStrength: true },
  { id: `${prefix}${id + 1}`, name: `${name}−${Lr === 0 ? ' (Uplift)' : ''}`, D, Lr, W: -W, isStrength: true },
];

/** Repeats every wind combination for each directional wind case, whose own coefficients carry the sign */
function withWindCases(combos: LoadCombination[], cases: WindCase[]): LoadCombination[] {
  const extra: LoadCombination[] = [];
  const done = new Set<string>();
  combos.forEach((c) => {
    if (c.W === 0) return;
    const key = `${c.id[0]}|${c.D}|${c.Lr}|${Math.abs(c.W)}`;
    if (done.has(key)) return;
    done.add(key);
    const base = c.name.replace(/[+−]( \(Uplift\))?$/, '');
    cases.forEach((w) =>
      extra.push({ ...c, id: `${c.id}·${w.id}`, name: `${base} · ${w.th}`, W: Math.abs(c.W), wind: w.id })
    );
  });
  return [...combos, ...extra];
}

export function getLoadCombinations(
  method: DesignMethod,
  loadCode: LoadCode,
  windCases: WindCase[] = []
): LoadCombination[] {
  return [...withWindCases(strengthCombinations(method, loadCode), windCases), SLS];
}

const SLS: LoadCombination = { id: 'SLS', name: '1.0D + 1.0Lr (ใช้งาน)', D: 1.0, Lr: 1.0, W: 0, isStrength: false };

function strengthCombinations(method: DesignMethod, loadCode: LoadCode): LoadCombination[] {
  const thai: LoadCombination[] = [
    { id: 'U1', name: '1.4D + 1.7Lr', D: 1.4, Lr: 1.7, W: 0, isStrength: true },
    ...pair(2, 'U', '0.75(1.4D + 1.7Lr) + 1.6W', 1.05, 1.275, 1.6),
    ...pair(4, 'U', '0.9D + 1.6W', 0.9, 0, 1.6),
  ];

  const thaiAsd: LoadCombination[] = [
    { id: 'T1', name: 'D + Lr', D: 1.0, Lr: 1.0, W: 0, isStrength: true },
    ...pair(2, 'T', 'D + 0.75(Lr + W)', 1.0, 0.75, 0.75),
    ...pair(4, 'T', '0.6D + W', 0.6, 0, 1.0),
  ];

  const isBoth = loadCode === 'both';
  const kW = isBoth ? 1.6 : 1.0;
  const f = (x: number) => Number((x * kW).toFixed(3));

  const aisc: LoadCombination[] = [
    { id: 'A1', name: '1.4D', D: 1.4, Lr: 0, W: 0, isStrength: true },
    { id: 'A2', name: '1.2D + 1.6Lr', D: 1.2, Lr: 1.6, W: 0, isStrength: true },
    ...pair(3, 'A', `1.2D + 0.5Lr + ${kW.toFixed(1)}W`, 1.2, 0.5, f(1.0)),
    ...pair(5, 'A', `0.9D + ${kW.toFixed(1)}W`, 0.9, 0, f(1.0)),
  ];

  const asd: LoadCombination[] = [
    { id: 'S1', name: 'D', D: 1.0, Lr: 0, W: 0, isStrength: true },
    { id: 'S2', name: 'D + Lr', D: 1.0, Lr: 1.0, W: 0, isStrength: true },
    ...pair(3, 'S', `D + 0.75Lr + ${f(0.45)}W`, 1.0, 0.75, f(0.45)),
    { id: 'S5', name: `D + ${f(0.6)}W+`, D: 1.0, Lr: 0, W: f(0.6), isStrength: true },
    { id: 'S6', name: `0.6D + ${f(0.6)}W− (Uplift)`, D: 0.6, Lr: 0, W: -f(0.6), isStrength: true },
  ];

  if (method === 'ASD') {
    if (loadCode === 'thai2566') return [...thaiAsd];
    if (loadCode === 'aisc') return [...asd];
    return [...thaiAsd, ...asd];
  }
  if (loadCode === 'thai2566') return [...thai];
  if (loadCode === 'aisc') return [...aisc];
  return [...thai, ...aisc];
}

export function getDisplayCases(combos: LoadCombination[], windCases: WindCase[] = []): LoadCombination[] {
  return [
    { id: 'DL', name: 'Dead Load (น้ำหนักคงที่)', D: 1, Lr: 0, W: 0, isStrength: false },
    { id: 'Lr', name: 'Roof Live Load (น้ำหนักจร)', D: 0, Lr: 1, W: 0, isStrength: false },
    { id: 'Wp', name: 'Wind Pressure (+W กดลม)', D: 0, Lr: 0, W: 1, isStrength: false },
    { id: 'Wm', name: 'Wind Uplift (−W แรงยก)', D: 0, Lr: 0, W: -1, isStrength: false },
    ...windCases.map((w) => ({ id: w.id, name: w.th, D: 0, Lr: 0, W: 1, isStrength: false, wind: w.id })),
    ...combos,
  ];
}
