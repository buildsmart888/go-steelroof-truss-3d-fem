import type { RoofModel } from './roofGeometry';

/**
 * Internal forces along every element for one load case, five numbers per element:
 * [N at start, axial load, V at start, transverse load, M at start] in kgf, kgf/m and kgf-m.
 * N is positive in tension, M positive when the member sags.
 */
export const LINE = 5;

export interface SectionForces {
  N: number;
  V: number;
  M: number;
}

export function forcesAt(line: ArrayLike<number>, elem: number, x: number): SectionForces {
  const o = elem * LINE;
  return {
    N: line[o] - line[o + 1] * x,
    V: line[o + 2] + line[o + 3] * x,
    M: line[o + 4] + line[o + 2] * x + 0.5 * line[o + 3] * x * x,
  };
}

/** Collinear elements of one group between real points of support, in order along the member */
export interface MemberChain {
  elems: number[];
  nodes: number[];
  /** Distance of each node from the first one (m) */
  stations: number[];
}

export interface DiagramPoint extends SectionForces {
  x: number;
}

/** Samples N, V and M along a whole member. Elements that run against the chain have their shear reversed. */
export function chainDiagram(chain: MemberChain, elems: Array<{ n1: number; L: number }>, line: ArrayLike<number>, perElem = 8): DiagramPoint[] {
  const out: DiagramPoint[] = [];
  chain.elems.forEach((i, k) => {
    const { n1, L } = elems[i];
    const forward = n1 === chain.nodes[k];
    for (let s = 0; s <= perElem; s++) {
      const d = (L * s) / perElem;
      const f = forcesAt(line, i, forward ? d : L - d);
      out.push({ x: chain.stations[k] + d, N: f.N, V: forward ? f.V : -f.V, M: f.M });
    }
  });
  return out;
}

/** Physical members of a roof, made of one or more finite elements */
export function memberChains({ nodes, elems, supports }: RoofModel): MemberChain[] {
  const byNode: number[][] = nodes.map(() => []);
  elems.forEach((e, i) => {
    byNode[e.n1].push(i);
    byNode[e.n2].push(i);
  });
  const isSupport = new Set(supports.map((s) => s.nodeId));
  const isBreak = (n: number, group: string) =>
    isSupport.has(n) || ((group === 'ridge' || group === 'bridge') && byNode[n].some((i) => elems[i].group === 'king')) ||
    // A rafter spans between the beams under it
    (group === 'rafter' && byNode[n].some((i) => elems[i].group === 'bridge'));
  const dir = (a: number, b: number): [number, number, number] => {
    const p = nodes[a];
    const q = nodes[b];
    const l = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    return [(q.x - p.x) / l, (q.y - p.y) / l, (q.z - p.z) / l];
  };
  const visited = new Uint8Array(elems.length);

  // Walk from element i through node `end`; returns ordered [element, next node] steps
  const walk = (i: number, start: number, end: number): Array<[number, number]> => {
    const steps: Array<[number, number]> = [];
    const d0 = dir(start, end);
    let node = end;
    while (!isBreak(node, elems[i].group)) {
      const next = byNode[node].find((j) => {
        const c = elems[j];
        if (visited[j] || c.group !== elems[i].group || Boolean(c.isOverhang) !== Boolean(elems[i].isOverhang)) return false;
        const d = dir(node, c.n1 === node ? c.n2 : c.n1);
        return d[0] * d0[0] + d[1] * d0[1] + d[2] * d0[2] > 0.995;
      });
      if (next === undefined) break;
      visited[next] = 1;
      node = elems[next].n1 === node ? elems[next].n2 : elems[next].n1;
      steps.push([next, node]);
    }
    return steps;
  };

  const chains: MemberChain[] = [];
  elems.forEach((e, i) => {
    if (visited[i]) return;
    visited[i] = 1;
    const isPurlin = e.group === 'purlin';
    const fwd = isPurlin ? [] : walk(i, e.n1, e.n2);
    const back = isPurlin ? [] : walk(i, e.n2, e.n1);
    const list = [...back.map(([j]) => j).reverse(), i, ...fwd.map(([j]) => j)];
    const stations = [0];
    list.forEach((j) => stations.push(stations[stations.length - 1] + elems[j].L));
    chains.push({ elems: list, nodes: [...back.map(([, n]) => n).reverse(), e.n1, e.n2, ...fwd.map(([, n]) => n)], stations });
  });
  return chains;
}
