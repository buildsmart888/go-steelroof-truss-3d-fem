import type { AiscCheckResult, RoofAnalysisResult, RoofMemberGroup, SecondaryGroup, SteelSection, SystemGroup, TieCheck, TrussAnalysisResult, TrussGroupRecommendation, TrussMemberGroup, TrussMemberResult, TrussModel } from '../types/steel';
import { GROUP_COLOR } from './figures';
import { roofRuns, trussRuns, type Run } from './memberRuns';
import type { RoofModel } from './roofGeometry';
import { allTrussMembers, secondaryName, subGroup } from './secondaryTruss';
import { barAxes, type V3 } from './sectionOutline';
import { systemBars } from './trussSystem';

/** Whole members as they are cut and lifted, placed in space: the common source of the IFC and SketchUp models. */

export type SteelGroup = RoofMemberGroup | TrussMemberGroup | SecondaryGroup | SystemGroup;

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
  stc: { th: 'คอร์ดบนโครงรอง', en: 'Secondary top chord', color: '#9333ea', code: 'STC' },
  sbc: { th: 'คอร์ดล่างโครงรอง', en: 'Secondary bottom chord', color: '#0891b2', code: 'SBC' },
  svt: { th: 'ท่อนตั้งโครงรอง', en: 'Secondary vertical', color: '#65a30d', code: 'SVT' },
  sdg: { th: 'ท่อนทแยงโครงรอง', en: 'Secondary diagonal', color: '#a16207', code: 'SDG' },
  sag: { th: 'Sag rod', en: 'Sag rod', color: '#475569', code: 'SR' },
  xb: { th: 'ค้ำยัน X ระนาบหลังคา', en: 'Roof X-bracing', color: '#ea580c', code: 'X' },
  xv: { th: 'ค้ำยัน X แนวดิ่ง', en: 'Upright X-bracing', color: '#be185d', code: 'XV' },
  bst: { th: 'ท่อนค้ำช่วงค้ำยัน', en: 'Bracing strut', color: '#0f766e', code: 'BS' },
  btie: { th: 'เหล็กยึดคอร์ดล่าง', en: 'Bottom chord tie', color: '#4f46e5', code: 'BT' },
};
/** One member of a truss project as every list on screen shows it: main, secondary and what stands between the trusses */
export interface TrussPart {
  id: string;
  /** What people see: the member's number, or the mark of the kind */
  label: string;
  group: SteelGroup;
  secId: string;
  dc: number;
  pass: boolean;
  P: number;
  M: number;
  chk?: AiscCheckResult;
  tie?: TieCheck;
  reason: string;
  reasonEn: string;
}
/** Group that a recommended section is for, as GROUP_INFO names it */
export const recGroup = (r: Pick<TrussGroupRecommendation, 'group' | 'secondary'>): SteelGroup => (r.secondary ? subGroup(r.group as TrussMemberGroup) : r.group);

export function trussParts(result: TrussAnalysisResult): TrussPart[] {
  return [
    ...allTrussMembers(result).map(({ id, group, secId, dc, pass, P, M, chk }) => ({ id, label: id, group, secId, dc, pass, P, M, chk, reason: chk.reason, reasonEn: chk.reasonEn })),
    ...(result.system?.items ?? []).map(({ group, sec, dc, pass, forces, chk, tie }) => ({
      id: `SYS-${group}`, label: GROUP_INFO[group].code, group, secId: sec.id, dc, pass, P: forces.Pu, M: forces.Mux, chk, tie,
      reason: chk?.reason ?? (pass ? 'รับแรงดึงผ่าน' : dc > 1 ? 'แรงดึงหรือสติฟเนสไม่พอ' : 'ชะลูดเกิน'),
      reasonEn: chk?.reasonEn ?? (pass ? 'Tension passes' : dc > 1 ? 'Not enough tension strength or stiffness' : 'Too slender'),
    })),
  ];
}

/** Order on drawings and in lists: what carries the roof first */
export const GROUP_ORDER: SteelGroup[] = ['eave', 'king', 'strut', 'ridge', 'bridge', 'hip', 'valley', 'rafter', 'purlin', 'bc', 'tc', 'vt', 'dg', 'sbc', 'stc', 'svt', 'sdg', 'bst', 'btie', 'xb', 'xv', 'sag'];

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
  /** Number of the main truss from 1, or name of the secondary one, that the piece belongs to */
  truss?: number;
  secondary?: string;
}

function whole(run: Run, pt: (n: number) => V3) {
  const [from, to] = [pt(run.nodes[0]), pt(run.nodes[run.nodes.length - 1])];
  const key = `${run.bar.group}@${from.map((v, i) => Math.round(((v + to[i]) / 2) * 100)).join(',')}`;
  return { from, to, key, mark: run.bar.id, sec: run.bar.sec, L: Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) };
}

/** Two pieces of a group can cross at their middles, such as hips over a cross-shaped house: their direction tells them apart */
function distinctKeys(pieces: SteelPiece[]): SteelPiece[] {
  const seen = new Map<string, number>();
  pieces.forEach((p) => seen.set(p.key, (seen.get(p.key) ?? 0) + 1));
  return pieces.map((p) => {
    if (seen.get(p.key) === 1) return p;
    const [a, b] = [p.from, p.to].map((v) => v.map((c) => Math.round(c * 100)).join(',')).sort();
    return { ...p, key: `${p.key}/${a}/${b}` };
  });
}

export function roofPieces(model: RoofModel, result: RoofAnalysisResult): SteelPiece[] {
  const { nodes } = model;
  const rafterD = (result.elemResults.find((e) => e.group === 'rafter')?.sec.d ?? 0) / 1000;
  return distinctKeys(roofRuns(model, result)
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
    .filter((p) => p.L >= 0.02));
}

export function trussPieces(model: TrussModel, result: TrussAnalysisResult): SteelPiece[] {
  const { nodes, inp } = model;
  const piece = (run: Run<TrussMemberResult>, name: string, pt: (n: number) => V3) => {
    const worst = run.bars.reduce((a, b) => (b.dc > a.dc ? b : a));
    const w = whole(run, pt);
    return { ...w, key: `${name}|${w.key}`, mark: `${name}-${w.mark.replace(/^S-/, '')}`, dc: worst.dc, combo: worst.govCombo.name, pass: run.bars.every((b) => b.pass) };
  };
  const bays = (n: number) => Array.from({ length: n }, (_, bay) => bay);
  const runs = trussRuns(model, result);
  const main = bays(inp.nBays).flatMap((bay) =>
    runs.map((run): SteelPiece => ({ ...piece(run, `T${bay + 1}`, (i) => [nodes[i].x, bay * inp.spacing, nodes[i].z]), group: run.bar.group, truss: bay + 1 })));
  const sub = result.secondary;
  const between = (sub?.lines ?? []).flatMap((line, k) => {
    const own = trussRuns(sub!.model, line.result);
    const drop = line.z - Math.max(...sub!.model.nodes.map((n) => n.z));
    return bays(inp.nBays - 1).flatMap((bay) => own.map((run): SteelPiece => ({
      ...piece(run, secondaryName(k, bay), (i) => [line.x, bay * inp.spacing + sub!.model.nodes[i].x, drop + sub!.model.nodes[i].z]),
      group: subGroup(run.bar.group), secondary: secondaryName(k, bay),
    })));
  });
  const items = new Map(result.system?.items.map((i) => [i.group, i]));
  const system = items.size ? systemBars(model).map((b): SteelPiece => {
    const it = items.get(b.group)!;
    const L = Math.hypot(...b.to.map((v, i) => v - b.from[i]));
    const at = [...b.from, ...b.to].map((v) => Math.round(v * 100)).join(',');
    return { ...b, key: `${b.group}@${at}`, sec: it.sec, L, dc: it.dc, pass: it.pass, combo: it.gov.name };
  }) : [];
  return [...main, ...between, ...system].filter((p) => p.L >= 0.02);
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
