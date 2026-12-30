import type {
  AiscCheckResult, LoadCombination, MemberForces, RoofAnalysisResult, SteelSection, TieCheck, TrussAnalysisResult, TrussModel,
} from '../types/steel';
import { chainDiagram, memberChains, type DiagramPoint, type SectionForces } from './memberLines';
import type { RoofModel } from './roofGeometry';
import { secondaryName, worstMembers } from './secondaryTruss';
import { GROUP_INFO, type SteelGroup } from './steelPieces';

/** Everything the member window prints about one member, whichever module it comes from */
export interface MemberSheet {
  id: string;
  group: SteelGroup;
  sec: SteelSection;
  /** Length of the whole piece between its real supports (m) */
  L: number;
  gov: LoadCombination;
  forces: Pick<MemberForces, 'Pu' | 'Mux' | 'Muy' | 'Vu'>;
  chk?: AiscCheckResult;
  tie?: TieCheck;
  dc: number;
  pass: boolean;
  /** Forces along the whole piece under the governing combination */
  diagram: DiagramPoint[];
  /** Largest force of each kind along the piece, per load case and combination */
  cases: Array<{ id: string; name: string; strength: boolean; gov: boolean } & SectionForces>;
  /** Where the forces of the governing combination peak and what each load case adds there */
  sum?: { x: number; parts: Array<{ id: string; factor: number } & SectionForces>; total: SectionForces };
  /** Name of the secondary truss the member is taken from */
  line?: string;
}

const peak = (pts: DiagramPoint[], k: keyof SectionForces) => pts.reduce((a, p) => (Math.abs(p[k]) > Math.abs(a) ? p[k] : a), 0);

/** Load cases that a combination adds up, with their factors */
export const comboParts = (c: LoadCombination): Array<{ id: string; factor: number }> =>
  [{ id: 'DL', factor: c.D }, { id: 'Lr', factor: c.Lr }, c.wind ? { id: c.wind, factor: c.W } : { id: 'Wp', factor: c.W }].filter((p) => p.factor !== 0);

function withLines(
  base: Omit<MemberSheet, 'diagram' | 'cases' | 'sum'>,
  along: (id: string) => DiagramPoint[],
  all: LoadCombination[]
): MemberSheet {
  const diagram = along(base.gov.id);
  const cases = all.map((c) => {
    const pts = along(c.id);
    return { id: c.id, name: c.name, strength: c.isStrength, gov: c.id === base.gov.id, N: peak(pts, 'N'), V: peak(pts, 'V'), M: peak(pts, 'M') };
  });
  if (!diagram.length) return { ...base, diagram, cases };
  const key = base.chk && Math.abs(base.chk.rP) > Math.abs(base.chk.rMx) ? 'N' : 'M';
  const at = diagram.reduce((w, p, i) => (Math.abs(p[key]) > Math.abs(diagram[w][key]) + 1e-9 ? i : w), 0);
  const parts = comboParts(base.gov).map((p) => ({ ...p, ...pickForces(along(p.id)[at]) }));
  return { ...base, diagram, cases, sum: { x: diagram[at].x, parts, total: pickForces(diagram[at]) } };
}
const pickForces = (p?: DiagramPoint): SectionForces => ({ N: p?.N ?? 0, V: p?.V ?? 0, M: p?.M ?? 0 });

export function roofMemberSheet(model: RoofModel, result: RoofAnalysisResult, id: string): MemberSheet | undefined {
  const i = result.elemResults.findIndex((e) => e.id === id);
  if (i < 0) return undefined;
  const e = result.elemResults[i];
  const chain = memberChains(model).find((c) => c.elems.includes(i)) ?? { elems: [i], nodes: [e.n1, e.n2], stations: [0, e.L] };
  return withLines(
    { id, group: e.group, sec: e.sec, L: chain.stations[chain.stations.length - 1], gov: e.govCombo, forces: e.forces, chk: e.chk, dc: e.dc, pass: e.pass },
    (c) => (result.lineByCase[c] ? chainDiagram(chain, model.elems, result.lineByCase[c]) : []),
    result.displayCases
  );
}

export function trussMemberSheet(model: TrussModel, result: TrussAnalysisResult, id: string): MemberSheet | undefined {
  const item = result.system?.items.find((i) => `SYS-${i.group}` === id);
  if (item) {
    return { id: GROUP_INFO[item.group].code, group: item.group, sec: item.sec, L: item.L, gov: item.gov, forces: item.forces, chk: item.chk, tie: item.tie, dc: item.dc, pass: item.pass, diagram: [], cases: [] };
  }
  let i = result.memberResults.findIndex((m) => m.id === id);
  let [from, res, line] = [model, result, undefined as number | undefined];
  if (i < 0 && result.secondary) {
    const worst = worstMembers(result.secondary);
    i = worst.findIndex((m) => m.id === id);
    if (i >= 0) [from, line, res] = [result.secondary.model, worst[i].line, result.secondary.lines[worst[i].line].result];
  }
  if (i < 0) return undefined;
  const m = res.memberResults[i];
  const chain = { elems: [i], nodes: [m.n1, m.n2], stations: [0, m.L] };
  return withLines(
    {
      id, group: line === undefined ? m.group : (`s${m.group}` as SteelGroup), sec: m.sec, L: m.L, gov: m.govCombo, forces: { Pu: m.P, Mux: m.M, Muy: 0, Vu: m.V },
      chk: m.chk, dc: m.dc, pass: m.pass, ...(line !== undefined && { line: secondaryName(line) }),
    },
    (c) => (res.lineByCase[c] ? chainDiagram(chain, from.members, res.lineByCase[c]) : []),
    res.displayCases
  );
}
