import type { RoofAnalysisResult, SteelSection, TrussAnalysisResult, TrussModel } from '../types/steel';
import type { RoofModel } from './roofGeometry';
import type { V3 } from './sectionOutline';
import { sectionMarks, type SteelGroup, type SteelPiece } from './steelPieces';

export interface MemberTag {
  group: SteelGroup;
  sec: SteelSection;
  /** Same mark as on the drawings */
  mark: string;
  count: number;
  /** Middle of the member that carries the tag */
  at: V3;
}

/** One tag for every kind of member and section, on members as far apart from each other as possible */
export function memberTags(pieces: SteelPiece[]): MemberTag[] {
  const marks = sectionMarks(pieces);
  const kinds = [...marks.entries()].map(([key, m]) => ({ m, list: pieces.filter((p) => `${p.group}|${p.sec.id}` === key) }));
  const mid = (p: SteelPiece): V3 => [0, 1, 2].map((k) => (p.from[k] + p.to[k]) / 2) as V3;
  const placed: V3[] = [];
  // The kinds with the fewest members choose first, since they have the least to choose from
  return kinds.sort((a, b) => a.list.length - b.list.length).map(({ m, list }) => {
    const spots = list.map(mid);
    const room = (s: V3) => Math.min(1e6, ...placed.map((q) => Math.hypot(q[0] - s[0], q[1] - s[1], q[2] - s[2])));
    // Between equally free ones take the nearest to the corner the camera looks from
    const at = spots.reduce((w, s) => {
      const d = room(s) - room(w);
      return d > 0.01 || (Math.abs(d) <= 0.01 && s[0] + s[1] > w[0] + w[1]) ? s : w;
    }, spots[0]);
    placed.push(at);
    return { group: m.group, sec: m.sec, mark: m.mark, count: list.length, at };
  });
}

export interface ColumnForce {
  name: string;
  /** Middle of the support */
  at: V3;
  /** Forces on the column (kgf): down is positive, X and Y in the directions of the plan */
  down: number;
  X: number;
  Y: number;
  /** The same truss repeats along the building, so only the first one carries the values */
  repeat: boolean;
}

export function roofColumnForces(model: RoofModel, result: RoofAnalysisResult, caseId: string): ColumnForce[] {
  const r = result.reactionsByCase[caseId];
  return r ? model.supports.map((s) => ({ name: s.label ?? s.id, at: [s.x, s.y, s.z], down: r[s.id].Rz, X: -r[s.id].Rx, Y: -r[s.id].Ry, repeat: false })) : [];
}

export function trussColumnForces(model: TrussModel, result: TrussAnalysisResult, caseId: string): ColumnForce[] {
  const r = result.reactByCase[caseId];
  if (!r) return [];
  return Array.from({ length: model.inp.nBays }, (_, k) => k).flatMap((k) => ([['left', model.supLeftId, 'L'], ['right', model.supRightId, 'R']] as const).map(([side, id, name]): ColumnForce => ({
    name: `${name}${k + 1}`, at: [model.nodes[id].x, k * model.inp.spacing, model.nodes[id].z], down: r[side].Rz, X: -r[side].Rx, Y: 0, repeat: k > 0,
  })));
}

export interface ForceArrow {
  at: V3;
  /** Unit vector the force acts in */
  dir: V3;
  value: number;
  kind: 'down' | 'up' | 'side';
  /** Share of the largest force shown, 0 to 1: the length of the arrow */
  size: number;
  name: string;
  repeat: boolean;
}

/** Arrows as long as their force. Horizontal forces under 1% of the largest one are left out. */
export function forceArrows(forces: ColumnForce[]): ForceArrow[] {
  const most = Math.max(1e-9, ...forces.flatMap((f) => [Math.abs(f.down), Math.hypot(f.X, f.Y)]));
  if (most < 0.5) return [];
  return forces.flatMap((f) => {
    const flat = Math.hypot(f.X, f.Y);
    const out: ForceArrow[] = [];
    const base = { at: f.at, name: f.name, repeat: f.repeat };
    if (Math.abs(f.down) > 0.001 * most) out.push({ ...base, dir: [0, 0, f.down > 0 ? -1 : 1], value: Math.abs(f.down), kind: f.down > 0 ? 'down' : 'up', size: Math.abs(f.down) / most });
    if (flat > 0.01 * most) out.push({ ...base, dir: [f.X / flat, f.Y / flat, 0], value: flat, kind: 'side', size: flat / most });
    return out;
  });
}
