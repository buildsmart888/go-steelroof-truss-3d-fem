import type {
  RoofAnalysisResult,
  SteelSection,
  TrussAnalysisResult,
  TrussModel,
} from '../types/steel';

export interface BoqRow {
  sec: SteelSection;
  groups: string[];
  netLengthM: number;
  withWasteM: number;
  bars6m: number;
  weightKg: number;
  estCostThb: number;
}

export interface BoqSummary {
  rows: BoqRow[];
  totalNetLengthM: number;
  totalWithWasteM: number;
  totalBars6m: number;
  totalWeightKg: number;
  totalCostThb: number;
}

const WASTE_FACTOR = 1.07; // 7% cutting waste allowance

export function computeRoofBOQ(result: RoofAnalysisResult): BoqSummary {
  const map = new Map<string, { sec: SteelSection; groups: Set<string>; len: number }>();
  result.elemResults.forEach((e) => {
    const cur = map.get(e.sec.id) || { sec: e.sec, groups: new Set<string>(), len: 0 };
    cur.groups.add(e.group);
    cur.len += e.L;
    map.set(e.sec.id, cur);
  });

  const rows: BoqRow[] = Array.from(map.values())
    .map(({ sec, groups, len }) => {
      const withWasteM = len * WASTE_FACTOR;
      const bars6m = Math.ceil(withWasteM / 6.0);
      const weightKg = withWasteM * sec.w;
      const estCostThb = weightKg * sec.priceKg;
      return {
        sec,
        groups: Array.from(groups),
        netLengthM: len,
        withWasteM,
        bars6m,
        weightKg,
        estCostThb,
      };
    })
    .sort((a, b) => b.weightKg - a.weightKg);

  return summarize(rows);
}

export function computeTrussBOQ(model: TrussModel, result: TrussAnalysisResult): BoqSummary {
  const nBays = model.inp.nBays;
  const map = new Map<string, { sec: SteelSection; groups: Set<string>; len: number }>();
  result.memberResults.forEach((m) => {
    const cur = map.get(m.sec.id) || { sec: m.sec, groups: new Set<string>(), len: 0 };
    cur.groups.add(m.group);
    cur.len += m.L * nBays;
    map.set(m.sec.id, cur);
  });

  const rows: BoqRow[] = Array.from(map.values())
    .map(({ sec, groups, len }) => {
      const withWasteM = len * WASTE_FACTOR;
      const bars6m = Math.ceil(withWasteM / 6.0);
      const weightKg = withWasteM * sec.w;
      const estCostThb = weightKg * sec.priceKg;
      return {
        sec,
        groups: Array.from(groups),
        netLengthM: len,
        withWasteM,
        bars6m,
        weightKg,
        estCostThb,
      };
    })
    .sort((a, b) => b.weightKg - a.weightKg);

  return summarize(rows);
}

function summarize(rows: BoqRow[]): BoqSummary {
  return {
    rows,
    totalNetLengthM: rows.reduce((s, r) => s + r.netLengthM, 0),
    totalWithWasteM: rows.reduce((s, r) => s + r.withWasteM, 0),
    totalBars6m: rows.reduce((s, r) => s + r.bars6m, 0),
    totalWeightKg: rows.reduce((s, r) => s + r.weightKg, 0),
    totalCostThb: rows.reduce((s, r) => s + r.estCostThb, 0),
  };
}

export function buildBoqCSV(summary: BoqSummary): string {
  let csv = '\uFEFFSection,Groups,NetLength_m,WithWaste7pct_m,Bars6m,Weight_kg,EstCost_THB\n';
  summary.rows.forEach((r) => {
    csv += `"${r.sec.name}","${r.groups.join('/')}",${r.netLengthM.toFixed(2)},${r.withWasteM.toFixed(2)},${r.bars6m},${r.weightKg.toFixed(1)},${Math.round(r.estCostThb)}\n`;
  });
  csv += `"TOTAL","",${summary.totalNetLengthM.toFixed(2)},${summary.totalWithWasteM.toFixed(2)},${summary.totalBars6m},${summary.totalWeightKg.toFixed(1)},${Math.round(summary.totalCostThb)}\n`;
  return csv;
}
