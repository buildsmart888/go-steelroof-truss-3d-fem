import type { RoofAnalysisResult, RoofElementResult, SecondaryResult, SteelSection, SystemResult, TrussAnalysisResult, TrussMemberGroup, TrussMemberResult, TrussModel } from '../types/steel';
import type { RoofModel } from './roofGeometry';
import { subGroup } from './secondaryTruss';

/** One finite element of a member */
export interface Bar {
  id: string;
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

/** A straight member as built, joined from the finite elements it was cut into */
export interface Run<B extends Bar = Bar> {
  /** Element the member is named after */
  bar: B;
  bars: B[];
  nodes: number[];
  /** Distance of each node from one end (m), and whether the member can be joined there */
  stations: number[];
  joints: boolean[];
}

/** Joins collinear elements of one group and section into the members that are really cut and lifted */
function straightRuns<B extends Bar>(bars: B[], pts: Point[], isJoint: (node: number, group: string) => boolean): Run<B>[] {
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
    const list = [...back.map(([j]) => bars[j]), bar, ...fwd.map(([j]) => bars[j])];
    const stations = [0];
    list.forEach((b) => stations.push(stations[stations.length - 1] + b.L));
    return [{ bar, bars: list, nodes, stations, joints: nodes.map((n) => isJoint(n, bar.group)) }];
  });
}

export function roofRuns(model: RoofModel, result: RoofAnalysisResult): Run<RoofElementResult>[] {
  const columns = new Set(model.supports.map((s) => s.nodeId));
  const kings = new Set(model.elems.filter((e) => e.group === 'king').flatMap((e) => [e.n1, e.n2]));
  // Eave beams are joined over columns, ridges over king posts, purlins over rafters
  return straightRuns(result.elemResults, model.nodes, (n, g) => (g === 'eave' ? columns.has(n) : g === 'ridge' || g === 'bridge' ? kings.has(n) : g === 'purlin'));
}

/** Members of one truss; chords are spliced at panel points */
export function trussRuns(model: TrussModel, result: TrussAnalysisResult): Run<TrussMemberResult>[] {
  const pts = model.nodes.map((n) => ({ x: n.x, y: 0, z: n.z }));
  return straightRuns(result.memberResults, pts, (_, g) => g === 'tc' || g === 'bc');
}

/** Members of one secondary truss, in their own groups */
export function secondaryRuns({ model, lines }: SecondaryResult): Run[] {
  return trussRuns(model, lines[0].result).map((r) => {
    const own = <T extends Bar>(b: T) => ({ ...b, group: subGroup(b.group as TrussMemberGroup) });
    return { ...r, bar: own(r.bar), bars: r.bars.map(own) };
  });
}

/** Purlins and bracing: each length with the number of pieces; purlins are joined over the trusses they lie on */
export const systemRuns = ({ items }: SystemResult): Array<{ run: Run; copies: number }> =>
  items.flatMap(({ group, sec, parts }) => parts.map(({ L, count }) => {
    const bar: Bar = { id: group, n1: 0, n2: 1, L, group, sec };
    return { run: { bar, bars: [bar], nodes: [0, 1], stations: [0, L], joints: [true, true] }, copies: count };
  }));
