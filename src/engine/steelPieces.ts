import type { RoofAnalysisResult, RoofMemberGroup, SteelSection, TrussAnalysisResult, TrussMemberGroup, TrussModel } from '../types/steel';
import { GROUP_COLOR } from './figures';
import { roofRuns, trussRuns, type Run } from './memberRuns';
import type { RoofModel } from './roofGeometry';
import { barAxes, type V3 } from './sectionOutline';

/** Whole members as they are cut and lifted, placed in space: the common source of the IFC and SketchUp models. */

export type SteelGroup = RoofMemberGroup | TrussMemberGroup;

export const GROUP_INFO: Record<SteelGroup, { th: string; en: string; color: string; code: string }> = {
  eave: { th: 'อเส', en: 'Eave beam', color: GROUP_COLOR.eave, code: 'B' },
  ridge: { th: 'อกไก่', en: 'Ridge', color: GROUP_COLOR.ridge, code: 'RG' },
  bridge: { th: 'สะพานรับจันทัน', en: 'Rafter beam', color: GROUP_COLOR.bridge, code: 'RB' },
  rafter: { th: 'จันทัน', en: 'Rafter', color: GROUP_COLOR.rafter, code: 'R' },
  hip: { th: 'ตะเฆ้สัน', en: 'Hip rafter', color: GROUP_COLOR.hip, code: 'H' },
  valley: { th: 'ตะเฆ้ราง', en: 'Valley rafter', color: GROUP_COLOR.valley, code: 'V' },
  purlin: { th: 'แป', en: 'Purlin', color: GROUP_COLOR.purlin, code: 'P' },
  king: { th: 'ดั้ง', en: 'King post', color: GROUP_COLOR.king, code: 'K' },
  strut: { th: 'ค้ำยัน', en: 'Strut', color: GROUP_COLOR.strut, code: 'ST' },
  tc: { th: 'คอร์ดบน', en: 'Top chord', color: '#e11d48', code: 'TC' },
  bc: { th: 'คอร์ดล่าง', en: 'Bottom chord', color: '#2563eb', code: 'BC' },
  vt: { th: 'ท่อนตั้ง', en: 'Vertical', color: '#059669', code: 'VT' },
  dg: { th: 'ท่อนทแยง', en: 'Diagonal', color: '#d97706', code: 'DG' },
};
/** Order on drawings and in lists: what carries the roof first */
export const GROUP_ORDER: SteelGroup[] = ['eave', 'king', 'strut', 'ridge', 'bridge', 'hip', 'valley', 'rafter', 'purlin', 'bc', 'tc', 'vt', 'dg'];

export interface SteelPiece {
  /** Key that stays the same between exports, made from the position */
  key: string;
  /** Name of the piece, as in the calculation book */
  mark: string;
  group: SteelGroup;
  sec: SteelSection;
  from: V3;
  to: V3;
  L: number;
  /** Direction the depth faces and, for an open section, the side it opens to */
  up?: V3;
  open?: V3;
  /** Distance the piece stands off its line along `up` (m) */
  lift?: number;
  dc: number;
  pass: boolean;
  combo: string;
  /** Truss number from 1 */
  truss?: number;
}

function whole(run: Run, pt: (n: number) => V3) {
  const [from, to] = [pt(run.nodes[0]), pt(run.nodes[run.nodes.length - 1])];
  const key = `${run.bar.group}@${from.map((v, i) => Math.round(((v + to[i]) / 2) * 100)).join(',')}`;
  return { from, to, key, mark: run.bar.id, sec: run.bar.sec, L: Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) };
}

export function roofPieces(model: RoofModel, result: RoofAnalysisResult): SteelPiece[] {
  const { nodes } = model;
  const rafterD = (result.elemResults.find((e) => e.group === 'rafter')?.sec.d ?? 0) / 1000;
  return roofRuns(model, result)
    .map((run): SteelPiece => {
      const worst = run.bars.reduce((a, b) => (b.dc > a.dc ? b : a));
      const n = run.bar.group === 'purlin' ? run.bar.roofNormal : undefined;
      return {
        ...whole(run, (i) => [nodes[i].x, nodes[i].y, nodes[i].z]), group: run.bar.group,
        dc: worst.dc, combo: worst.govCombo.name, pass: run.bars.every((b) => b.pass),
        // Purlins lie on the rafters and open up the slope
        ...(n && { up: n, open: [-n[0], -n[1], 0] as V3, lift: (rafterD + run.bar.sec.d / 1000) / 2 }),
      };
    })
    .filter((p) => p.L >= 0.02);
}

export function trussPieces(model: TrussModel, result: TrussAnalysisResult): SteelPiece[] {
  const { nodes, inp } = model;
  const runs = trussRuns(model, result);
  return Array.from({ length: inp.nBays }, (_, bay) => bay).flatMap((bay) =>
    runs
      .map((run): SteelPiece => {
        const worst = run.bars.reduce((a, b) => (b.dc > a.dc ? b : a));
        const w = whole(run, (i) => [nodes[i].x, bay * inp.spacing, nodes[i].z]);
        return {
          ...w, key: `T${bay + 1}|${w.key}`, mark: `T${bay + 1}-${w.mark}`, group: run.bar.group, truss: bay + 1,
          dc: worst.dc, combo: worst.govCombo.name, pass: run.bars.every((b) => b.pass),
        };
      })
      .filter((p) => p.L >= 0.02)
  );
}

/** Axes of a piece in a z-up world and the point its section starts from */
export function placePiece(p: SteelPiece): { x: V3; y: V3; z: V3; start: V3 } {
  const { x, y, z, flip } = barAxes(p.from, p.to, p.up ?? [0, 0, 1], p.open);
  const start = (flip ? p.to : p.from).map((v, i) => v + y[i] * (p.lift ?? 0)) as V3;
  return { x, y, z, start };
}

/** Drawing mark of each section used in a group: R1 is the first rafter section, R2 the next */
export function sectionMarks(items: Array<{ group: SteelGroup; sec: SteelSection }>): Map<string, { mark: string; group: SteelGroup; sec: SteelSection; count: number }> {
  const out = new Map<string, { mark: string; group: SteelGroup; sec: SteelSection; count: number }>();
  GROUP_ORDER.forEach((group) => {
    let n = 0;
    items.filter((i) => i.group === group).forEach(({ sec }) => {
      const key = `${group}|${sec.id}`;
      const old = out.get(key);
      if (old) old.count++;
      else out.set(key, { mark: `${GROUP_INFO[group].code}${++n}`, group, sec, count: 1 });
    });
  });
  return out;
}
