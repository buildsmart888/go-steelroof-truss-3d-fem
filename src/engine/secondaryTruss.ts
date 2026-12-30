import type { SecondaryGroup, SecondaryResult, SecondaryTruss, TrussAnalysisResult, TrussInputs, TrussMemberGroup, TrussMemberResult, TrussModel } from '../types/steel';

/** Secondary trusses: which panel points carry them, what they look like, and how the roof load reaches them */

export const DEFAULT_SECONDARY: SecondaryTruss = {
  type: 'warren', depth: 0.5, panels: 4, every: 2, bcBraceM: 0,
  sections: { tc: 'BOX-50x50x2.3', bc: 'BOX-50x50x2.3', vt: 'BOX-38x38x2.3', dg: 'BOX-38x38x2.3' },
};

/** A single main truss has nothing for secondary trusses to span to */
export const hasSecondary = (inp: TrussInputs): inp is TrussInputs & { secondary: SecondaryTruss } => !!inp.secondary && inp.nBays > 1;

/** Panels of a truss are even in number */
export const evenPanels = (n: number) => Math.max(2, n % 2 === 0 ? n : n + 1);

/** Panel points that carry a line: the two supports, the middle, and every n-th point from the middle */
export function secondaryPanels(panels: number, every: number): number[] {
  const N = evenPanels(panels);
  const step = Math.max(1, Math.round(every));
  const at = new Set([0, N]);
  for (let k = 0; k < N / 2; k += step) [N / 2 - k, N / 2 + k].forEach((i) => at.add(i));
  return [...at].sort((a, b) => a - b);
}

/** Most panels of the main top chord between two lines */
export function widestGap(inp: TrussInputs & { secondary: SecondaryTruss }): number {
  const at = secondaryPanels(inp.panels, inp.secondary.every);
  return Math.max(...at.slice(1).map((v, i) => v - at[i]));
}

/** The secondary truss as an ordinary truss with level chords, spanning from one main truss to the next */
export function secondaryInputs(inp: TrussInputs & { secondary: SecondaryTruss }): TrussInputs {
  const s = inp.secondary;
  return {
    ...inp, type: s.type, modelMode: 'frame', support: 'pin-roller', span: inp.spacing, rise: 0, edgeH: s.depth, curveTop: 0, curveBot: 0,
    panels: s.panels, oh: 0, spacing: 1, nBays: 1, ptTop: 0, ptBot: 0, bcBraceM: s.bcBraceM, sections: s.sections, secondary: undefined, cantilever: undefined, base: undefined,
  };
}

/** Share of a load at `x` that each of the two nearest lines takes, as the reactions of a beam lying on them */
export function lineShares(xs: number[], x: number): Array<[line: number, share: number]> {
  let i = 0;
  while (i < xs.length - 2 && x > xs[i + 1]) i++;
  const r = (x - xs[i]) / (xs[i + 1] - xs[i]);
  return [[i, 1 - r], [i + 1, r]];
}

/** Lines whose panel point is lower than the secondary truss is deep, away from the columns */
export function tooDeep(model: TrussModel, depth: number): number[] {
  if (!hasSecondary(model.inp)) return [];
  const N = model.topIds.length - 1;
  return secondaryPanels(model.inp.panels, model.inp.secondary.every)
    .filter((i) => i > 0 && i < N && model.nodes[model.topIds[i]].z - model.nodes[model.botIds[i]].z < depth - 1e-6);
}

export type LineMember = TrussMemberResult & { line: number };

const worse = (a: TrussMemberResult, b: TrussMemberResult) => (a.pass !== b.pass ? !a.pass : a.dc > b.dc);

/** Every member in the line that is hardest on it */
export function worstMembers({ model, lines }: SecondaryResult): LineMember[] {
  return model.members.map((_, i) => lines.map((l, line) => ({ ...l.result.memberResults[i], line })).reduce((w, m) => (worse(m, w) ? m : w)));
}

export const subGroup = (g: TrussMemberGroup): SecondaryGroup => `s${g}`;

/** Name of the truss in a line and a bay, both counted from 0 */
export const secondaryName = (line: number, bay?: number) => `ST${line + 1}${bay === undefined ? '' : `.${bay + 1}`}`;

/** Main members followed by the worst of the secondary ones, as every list of results shows them */
export function allTrussMembers(result: TrussAnalysisResult): Array<Omit<TrussMemberResult, 'group'> & { group: TrussMemberGroup | SecondaryGroup; line?: number }> {
  return [...result.memberResults, ...(result.secondary ? worstMembers(result.secondary).map((m) => ({ ...m, group: subGroup(m.group) })) : [])];
}
