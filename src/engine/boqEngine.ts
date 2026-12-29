import type { RoofAnalysisResult, SteelSection, TrussAnalysisResult, TrussModel } from '../types/steel';
import type { RoofModel } from './roofGeometry';

/** Steel is sold in 6 m bars */
export const BAR_M = 6;

export interface CutPattern {
  /** Number of bars cut this way */
  count: number;
  /** Lengths cut from one bar (m), longest first */
  cuts: number[];
}

export interface BoqRow {
  sec: SteelSection;
  groups: string[];
  netLengthM: number;
  /** Pieces to cut, after members longer than one bar are divided */
  pieces: number;
  /** Joints inside a member that is longer than one bar, away from its supports */
  splices: number;
  bars6m: number;
  /** Length bought (m) */
  buyLengthM: number;
  /** Part of the length bought that is left over (%) */
  wastePct: number;
  netWeightKg: number;
  /** Weight bought (kg) */
  weightKg: number;
  estCostThb: number;
  plan: CutPattern[];
}

export interface BoqSummary {
  rows: BoqRow[];
  totalNetLengthM: number;
  totalBuyLengthM: number;
  totalPieces: number;
  totalBars6m: number;
  totalNetWeightKg: number;
  totalWeightKg: number;
  wastePct: number;
  totalCostThb: number;
}

interface Bar {
  n1: number;
  n2: number;
  L: number;
  group: string;
  sec: SteelSection;
}
interface Point {
  x: number;
  y: number;
  z: number;
}

/** A straight member as built: distances of its nodes from one end, and which of them can carry a joint */
interface Run {
  stations: number[];
  joints: boolean[];
}

/** Joins collinear elements of one group and section into the members that are really cut and lifted */
function straightRuns(bars: Bar[], pts: Point[], isJoint: (node: number, group: string) => boolean): Array<Run & { bar: Bar }> {
  const at: number[][] = pts.map(() => []);
  bars.forEach((b, i) => {
    at[b.n1].push(i);
    at[b.n2].push(i);
  });
  const unit = (a: number, b: number) => {
    const v = [pts[b].x - pts[a].x, pts[b].y - pts[a].y, pts[b].z - pts[a].z];
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return v.map((c) => c / l);
  };
  const used = new Uint8Array(bars.length);
  const walk = (i: number, from: number, to: number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    const d0 = unit(from, to);
    for (let node = to; ; ) {
      const next = at[node].find((j) => {
        const c = bars[j];
        if (used[j] || c.group !== bars[i].group || c.sec.id !== bars[i].sec.id) return false;
        const d = unit(node, c.n1 === node ? c.n2 : c.n1);
        return d[0] * d0[0] + d[1] * d0[1] + d[2] * d0[2] > 0.9998;
      });
      if (next === undefined) return out;
      used[next] = 1;
      node = bars[next].n1 === node ? bars[next].n2 : bars[next].n1;
      out.push([next, node]);
    }
  };
  return bars.flatMap((bar, i) => {
    if (used[i]) return [];
    used[i] = 1;
    const fwd = walk(i, bar.n1, bar.n2);
    const back = walk(i, bar.n2, bar.n1).reverse();
    const nodes = [...back.map(([, n]) => n), bar.n1, bar.n2, ...fwd.map(([, n]) => n)];
    const stations = [0];
    [...back.map(([j]) => j), i, ...fwd.map(([j]) => j)].forEach((j) => stations.push(stations[stations.length - 1] + bars[j].L));
    return [{ bar, stations, joints: nodes.map((n) => isJoint(n, bar.group)) }];
  });
}

/** Divides a member into pieces no longer than a bar, with joints on its supports where they are close enough */
export function splitRun({ stations, joints }: Run): { pieces: number[]; splices: number } {
  const end = stations[stations.length - 1];
  const pieces: number[] = [];
  let splices = 0;
  let from = 0;
  while (end - from > BAR_M + 1e-6) {
    const reach = stations.filter((s, i) => joints[i] && s > from + 1e-6 && s <= from + BAR_M + 1e-6);
    const to = reach.length ? reach[reach.length - 1] : from + BAR_M;
    if (!reach.length) splices++;
    pieces.push(to - from);
    from = to;
  }
  pieces.push(end - from);
  return { pieces, splices };
}

/** Cuts pieces from bars: longest piece first, into the first bar with room for it */
export function cutBars(pieces: number[]): CutPattern[] {
  const bars: Array<{ left: number; cuts: number[] }> = [];
  [...pieces].sort((a, b) => b - a).forEach((p) => {
    const bar = bars.find((b) => b.left >= p - 1e-6);
    if (bar) {
      bar.left -= p;
      bar.cuts.push(p);
    } else bars.push({ left: BAR_M - p, cuts: [p] });
  });
  const plans = new Map<string, CutPattern>();
  bars.forEach(({ cuts }) => {
    const key = cuts.map((c) => c.toFixed(3)).join('+');
    const old = plans.get(key);
    if (old) old.count++;
    else plans.set(key, { count: 1, cuts });
  });
  return [...plans.values()].sort((a, b) => b.count - a.count);
}

function summarize(runs: Array<Run & { bar: Bar }>, copies: number): BoqSummary {
  const bySec = new Map<string, { sec: SteelSection; groups: Set<string>; pieces: number[]; splices: number }>();
  runs.forEach((run) => {
    const { sec, group } = run.bar;
    const cur = bySec.get(sec.id) ?? { sec, groups: new Set<string>(), pieces: [], splices: 0 };
    const { pieces, splices } = splitRun(run);
    cur.groups.add(group);
    for (let k = 0; k < copies; k++) cur.pieces.push(...pieces);
    cur.splices += splices * copies;
    bySec.set(sec.id, cur);
  });
  const rows = [...bySec.values()]
    .map(({ sec, groups, pieces, splices }): BoqRow => {
      const plan = cutBars(pieces);
      const netLengthM = pieces.reduce((s, p) => s + p, 0);
      const bars6m = plan.reduce((s, p) => s + p.count, 0);
      const buyLengthM = bars6m * BAR_M;
      const weightKg = buyLengthM * sec.w;
      return {
        sec, groups: [...groups], netLengthM, pieces: pieces.length, splices, bars6m, buyLengthM,
        wastePct: (100 * (buyLengthM - netLengthM)) / buyLengthM,
        netWeightKg: netLengthM * sec.w, weightKg, estCostThb: weightKg * sec.priceKg, plan,
      };
    })
    .sort((a, b) => b.weightKg - a.weightKg);
  const sum = (f: (r: BoqRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const [net, buy] = [sum((r) => r.netLengthM), sum((r) => r.buyLengthM)];
  return {
    rows,
    totalNetLengthM: net,
    totalBuyLengthM: buy,
    totalPieces: sum((r) => r.pieces),
    totalBars6m: sum((r) => r.bars6m),
    totalNetWeightKg: sum((r) => r.netWeightKg),
    totalWeightKg: sum((r) => r.weightKg),
    wastePct: buy > 0 ? (100 * (buy - net)) / buy : 0,
    totalCostThb: sum((r) => r.estCostThb),
  };
}

export function computeRoofBOQ(model: RoofModel, result: RoofAnalysisResult): BoqSummary {
  const columns = new Set(model.supports.map((s) => s.nodeId));
  const kings = new Set(model.elems.filter((e) => e.group === 'king').flatMap((e) => [e.n1, e.n2]));
  // Eave beams are joined over columns, ridges over king posts, purlins over rafters
  const isJoint = (n: number, g: string) => (g === 'eave' ? columns.has(n) : g === 'ridge' ? kings.has(n) : g === 'purlin');
  return summarize(straightRuns(result.elemResults, model.nodes, isJoint), 1);
}

export function computeTrussBOQ(model: TrussModel, result: TrussAnalysisResult): BoqSummary {
  const pts = model.nodes.map((n) => ({ x: n.x, y: 0, z: n.z }));
  const isJoint = (_: number, g: string) => g === 'tc' || g === 'bc'; // chords are spliced at panel points
  return summarize(straightRuns(result.memberResults, pts, isJoint), model.inp.nBays);
}

export function buildBoqCSV(summary: BoqSummary): string {
  const cuts = (r: BoqRow) => r.plan.map((p) => `${p.count}x(${p.cuts.map((c) => c.toFixed(2)).join('+')})`).join('; ');
  let csv = '\uFEFFSection,Groups,Pieces,NetLength_m,Bars6m,BuyLength_m,Offcut_pct,NetWeight_kg,BuyWeight_kg,EstCost_THB,Splices,CuttingPlan_m\n';
  summary.rows.forEach((r) => {
    csv += `"${r.sec.name}","${r.groups.join('/')}",${r.pieces},${r.netLengthM.toFixed(2)},${r.bars6m},${r.buyLengthM.toFixed(2)},${r.wastePct.toFixed(1)},${r.netWeightKg.toFixed(1)},${r.weightKg.toFixed(1)},${Math.round(r.estCostThb)},${r.splices},"${cuts(r)}"\n`;
  });
  csv += `"TOTAL","",${summary.totalPieces},${summary.totalNetLengthM.toFixed(2)},${summary.totalBars6m},${summary.totalBuyLengthM.toFixed(2)},${summary.wastePct.toFixed(1)},${summary.totalNetWeightKg.toFixed(1)},${summary.totalWeightKg.toFixed(1)},${Math.round(summary.totalCostThb)},,\n`;
  return csv;
}
