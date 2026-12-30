import { PAD_MM, trussSupportDetails } from './supportDetail';
import { supportWords, trussSupportFigure } from './supportFigure';
import { chordPoints } from './truss2dSolver';
import type { RoofAnalysisResult, SteelSection, TrussAnalysisResult, TrussModel } from '../types/steel';
import { APP_VERSION } from '../version';
import { designRoofBase, designTrussBase, roofMemberWelds, trussMemberWelds, type BaseDesign, type MemberWeld } from './baseConnection';
import { BAR_M, type BoqSummary } from './boqEngine';
import { baseFigure, bounds, dimChain, distinct, gridBubble, gridName, label, PAPER_INK, planGrid, seg, type Ink } from './figures';
import { esc } from './html';
import type { RoofModel } from './roofGeometry';
import { heldDirections } from './roofSupports';
import { secondaryName } from './secondaryTruss';
import { sectionOutline } from './sectionOutline';
import { slopeOf } from './roofPlanes';
import { isRod, SEC_MAP, STEEL_GRADES } from './sections';
import { GROUP_INFO, GROUP_ORDER, placePiece, roofPieces, sectionMarks, trussPieces, type SteelGroup, type SteelPiece } from './steelPieces';
import { hasBracing, hasPurlins } from './trussSystem';

/**
 * Construction drawings on A3 sheets, as SVG text. One drawing unit is 1/3.6 mm, so every plan, section and detail can
 * be drawn to a real scale and text comes out 2.5 mm high.
 */
export const U = 3.6;
export const SHEET_W = 420 * U;
export const SHEET_H = 297 * U;
const FRAME = { x0: 20 * U, y0: 10 * U, x1: SHEET_W - 10 * U, y1: SHEET_H - 10 * U };
const STRIP = 62 * U;
/** Room for drawings, left of the title strip */
const AREA: Area = { x: FRAME.x0, y: FRAME.y0, w: FRAME.x1 - FRAME.x0 - STRIP, h: FRAME.y1 - FRAME.y0 };
const TEXT = 9;
const INK: Ink = PAPER_INK;
const FAINT = '#cbd5e1';

export type SheetLang = 'th' | 'en';
export interface DrawingSheet {
  no: string;
  title: string;
  /** Such as "1:50", or empty when the sheet has no single scale */
  scale: string;
  svg: string;
}
export interface DrawingInput {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  boq: BoqSummary;
  lang?: SheetLang;
  date?: Date;
}

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SCALES = [1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];
/** Largest standard scale at which a size in metres fits the paper; `perM` is drawing units per metre */
export function drawingScale(wM: number, hM: number, w: number, h: number, coarsest = 1): { n: number; perM: number } {
  const n = SCALES.find((k) => k >= coarsest && (wM * 1000 * U) / k <= w && (hM * 1000 * U) / k <= h) ?? SCALES[SCALES.length - 1];
  return { n, perM: (1000 * U) / n };
}

/** Text length in characters that take up room: Thai vowels and tone marks above or below do not */
const wide = (s: string) => s.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
export function wrapText(s: string, max: number): string[] {
  const out: string[] = [];
  let line = '';
  s.split(/(\s+)/).forEach((word) => {
    if (wide(line + word) <= max) line += word;
    else {
      if (line.trim()) out.push(line.trim());
      line = word.trimStart();
      while (wide(line) > max) {
        // Never cut in front of a mark that sits on the letter before it
        let k = max;
        while (k < line.length && /[\u0E31\u0E33-\u0E3A\u0E47-\u0E4E]/.test(line[k])) k++;
        out.push(line.slice(0, k));
        line = line.slice(k);
      }
    }
  });
  if (line.trim()) out.push(line.trim());
  return out;
}

const box = (x: number, y: number, w: number, h: number, o: { fill?: string; stroke?: string; sw?: number } = {}) =>
  `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${o.fill ?? 'none'}" stroke="${o.stroke ?? INK.text}" stroke-width="${o.sw ?? 1}"/>`;
const heading = (x: number, y: number, s: string, sub = '') =>
  label(x, y, s, INK, 13, { anchor: 'start', bold: true }) + (sub ? label(x, y + 13, sub, INK, TEXT, { anchor: 'start', color: INK.line }) : '');

interface Col {
  title: string;
  w: number;
  right?: boolean;
}
const ROW = 17;
/** Table with its top left corner at (x, y) */
function table(x: number, y: number, cols: Col[], rows: string[][], boldLast = false): { svg: string; h: number } {
  const w = cols.reduce((s, c) => s + c.w, 0);
  const h = ROW * (rows.length + 1);
  let s = box(x, y, w, ROW, { fill: '#e2e8f0', stroke: 'none' });
  let cx = x;
  cols.forEach((c, i) => {
    s += label(cx + c.w / 2, y + 12, c.title, INK, TEXT, { bold: true });
    rows.forEach((r, k) => {
      const room = Math.floor((c.w - 6) / (TEXT * 0.5));
      const text = wide(r[i] ?? '') > room ? `${(r[i] ?? '').slice(0, room - 1)}…` : r[i] ?? '';
      s += label(c.right ? cx + c.w - 5 : cx + 5, y + ROW * (k + 1) + 12, text, INK, TEXT, { anchor: c.right ? 'end' : 'start', bold: boldLast && k === rows.length - 1 });
    });
    if (i) s += seg(cx, y, cx, y + h, INK.line, 0.5);
    cx += c.w;
  });
  rows.forEach((_, k) => (s += seg(x, y + ROW * (k + 1), x + w, y + ROW * (k + 1), INK.line, 0.5)));
  return { svg: s + box(x, y, w, h, { sw: 1.1 }), h };
}

/** Marks written along members, leaving out any that would cover one already written */
function markWriter() {
  const placed: Array<{ x: number; y: number }> = [];
  return (a: [number, number], b: [number, number], text: string, off = 3.5, size = TEXT) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < size * 2) return '';
    let turn = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    if (turn > 89.9) turn -= 180;
    if (turn <= -90.1) turn += 180;
    const rad = (turn * Math.PI) / 180;
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const [x, y] = [a[0] + (b[0] - a[0]) * t + Math.sin(rad) * off, a[1] + (b[1] - a[1]) * t - Math.cos(rad) * off];
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < size * 1.9)) continue;
      placed.push({ x, y });
      return label(x, y, text, INK, size, { turn, halo: true, bold: true });
    }
    return '';
  };
}

/** Builds the full drawing set of the roof or the trusses */
/** Groups of the secondary trusses */
const SUB: SteelGroup[] = ['stc', 'sbc', 'svt', 'sdg'];

export function buildDrawingSheets(input: DrawingInput): DrawingSheet[] {
  const { mode, roofModel, roofResult, trussModel, trussResult, boq, lang = 'th', date = new Date() } = input;
  const L = (th: string, en: string) => (lang === 'en' ? en : th);
  const roof = mode === 'roof' && roofModel && roofResult ? { model: roofModel, result: roofResult } : null;
  const truss = !roof && trussModel && trussResult ? { model: trussModel, result: trussResult } : null;
  if (!roof && !truss) return [];
  const inp = roof ? roof.model.inp : truss!.model.inp;
  const pieces = roof ? roofPieces(roof.model, roof.result) : trussPieces(truss!.model, truss!.result);
  const marks = sectionMarks(pieces);
  const markOf = (p: { group: SteelGroup; sec: SteelSection }) => marks.get(`${p.group}|${p.sec.id}`)?.mark ?? '';
  const base: BaseDesign = roof ? designRoofBase(roof.model, roof.result) : designTrussBase(truss!.model, truss!.result);
  const welds: MemberWeld[] = roof ? roofMemberWelds(roof.model, roof.result) : trussMemberWelds(truss!.model, truss!.result);
  const res = roof ? roof.result : truss!.result;
  const modelOk = !roof || !(roof.model.issues ?? []).some((i) => i.level === 'error');
  const passes = res.allPass && res.stability.isStable && modelOk && base.pass;
  const nameOf = (g: SteelGroup) => L(GROUP_INFO[g].th, GROUP_INFO[g].en);
  const draft: Array<{ title: string; scale: string; body: string }> = [];

  // ── Section schedule, used on several sheets ──
  const schedule = (x: number, y: number, only?: (g: SteelGroup) => boolean) => {
    const list = [...marks.values()].filter((m) => !only || only(m.group));
    return table(
      x, y,
      [{ title: L('รหัส', 'Mark'), w: 42 }, { title: L('ชิ้นส่วน', 'Member'), w: 82 }, { title: L('หน้าตัด', 'Section'), w: 200 }, { title: L('จำนวน', 'Qty'), w: 48, right: true }],
      list.map((m) => [m.mark, nameOf(m.group), m.sec.name, String(m.count)])
    );
  };

  // ── 1. Overview ──
  {
    const iso = ([x, y, z]: readonly number[]): [number, number] => [(x + y) * 0.866, z + (y - x) * 0.5];
    const flat = pieces.flatMap((p) => [iso(p.from), iso(p.to)]);
    const b = bounds(flat.map((p) => p[0]), flat.map((p) => p[1]));
    const view: Area = { x: AREA.x + 16, y: AREA.y + 48, w: AREA.w - 32, h: Math.min(640, AREA.h - 100 - ROW * (marks.size + 1)) };
    const k = Math.min(view.w / (b.x1 - b.x0), view.h / (b.y1 - b.y0)) * 0.94;
    const [X, Y] = [(v: number) => view.x + view.w / 2 + (v - (b.x0 + b.x1) / 2) * k, (v: number) => view.y + view.h / 2 - (v - (b.y0 + b.y1) / 2) * k];
    let s = heading(AREA.x + 16, AREA.y + 26, L('ภาพรวมโครงสร้าง', 'Structure overview'), L('ไม่เข้ามาตราส่วน สีตามประเภทชิ้นส่วน', 'Not to scale, coloured by member type'));
    [...pieces].sort((p, q) => q.from[1] + q.to[1] - q.from[0] - q.to[0] - (p.from[1] + p.to[1] - p.from[0] - p.to[0])).forEach((p) => {
      const [f, t] = [iso(p.from), iso(p.to)];
      s += seg(X(f[0]), Y(f[1]), X(t[0]), Y(t[1]), GROUP_INFO[p.group].color, p.group === 'purlin' ? 0.9 : Math.max(1.8, Math.min(5, (p.sec.d / 1000) * k)));
    });
    const y1 = view.y + view.h + 26;
    const sch = schedule(AREA.x + 16, y1 + 8);
    s += label(AREA.x + 16, y1, L('รายการหน้าตัด', 'Section schedule'), INK, 11, { anchor: 'start', bold: true }) + sch.svg;
    const grade = STEEL_GRADES[inp.steelGrade];
    const code = { thai2566: L('กฎกระทรวง พ.ศ. 2566', 'Ministerial Regulation B.E. 2566'), aisc: 'ASCE 7', both: L('กฎกระทรวง พ.ศ. 2566 และ ASCE 7', 'Ministerial Regulation B.E. 2566 and ASCE 7') }[inp.loadCode];
    const notes = [
      L(`ออกแบบตาม AISC 360-22 และ AISI S100 วิธี ${inp.method} น้ำหนักบรรทุกตาม${code}`, `Designed to AISC 360-22 and AISI S100, ${inp.method}; loads to ${code}`),
      L(`เหล็กรูปพรรณ ${grade.name} Fy = ${grade.Fy} กก./ซม.² แปกัลวาไนซ์ใช้ Fy ตามที่ระบุในหน้าตัด`, `Steel ${grade.name}, Fy = ${grade.Fy} kgf/cm²; galvanized purlins use the Fy named in their section`),
      L(`น้ำหนักวัสดุมุง ${inp.dlRoof} ฝ้าและงานระบบ ${inp.dlCeil} น้ำหนักจร ${inp.ll} แรงลม ${inp.wl} กก./ม.²`, `Roofing ${inp.dlRoof}, ceiling ${inp.dlCeil}, live load ${inp.ll}, wind ${inp.wl} kgf/m²`),
      L('ลวดเชื่อม E70XX เชื่อมรอบปลายชิ้นส่วนทุกจุดต่อ ขนาดตามแผ่นรายละเอียด', 'E70XX electrodes, welded all round at every joint, sizes on the detail sheet'),
      L('ขัดสนิมและทาสีรองพื้นกันสนิมก่อนติดตั้ง ซ่อมสีที่รอยเชื่อมทุกจุด', 'Clean and prime before erection; repair the paint at every weld'),
      L('ค้ำยันชั่วคราวจนกว่าจะติดตั้งจันทันและแปครบ', 'Brace temporarily until all rafters and purlins are in place'),
      L('ระยะเป็นเมตร วัดถึงแนวศูนย์กลางชิ้นส่วน ตรวจระยะหน้างานก่อนตัดเหล็ก', 'Dimensions in metres to member centrelines; check on site before cutting'),
      ...(roof?.model.inp.sagRods ? [L(`ติดตั้ง sag rod ${roof.model.inp.sagRods} แถวต่อช่วงแป ยึดปีกล่าง`, `${roof.model.inp.sagRods} rows of sag rods per purlin span, holding the bottom flange`)] : []),
      ...(truss && hasPurlins(truss.model.inp) && truss.model.inp.purlins.sagRods ? [L(`Sag rod ${truss.model.inp.purlins.rod} จำนวน ${truss.model.inp.purlins.sagRods} แถวต่อช่วงแป ขันนอตสองด้าน ที่สันหลังคาต่อถึงกันทั้งสองลาด`, `Sag rods ${truss.model.inp.purlins.rod}, ${truss.model.inp.purlins.sagRods} per purlin span, nuts on both faces, tied across the ridge`)] : []),
      ...(truss && hasBracing(truss.model.inp) ? [L('ค้ำยัน X รับแรงดึงเท่านั้น ขันเกลียวเร่งให้ตึงหลังตั้งโครงได้ดิ่ง และค้ำยันแนวเสาต่อลงถึงฐาน', 'X-bracing works in tension only: tighten it once the trusses are plumb, and carry the bracing down the columns')] : []),
      ...(truss && truss.model.inp.bcBraceM ? [L(`ค้ำข้างคอร์ดล่างห่างไม่เกิน ${truss.model.inp.bcBraceM} ม.`, `Bottom chord braces no further than ${truss.model.inp.bcBraceM} m apart`)] : []),
    ];
    const nx = AREA.x + 412;
    s += label(nx, y1, L('ข้อกำหนดทั่วไป', 'General notes'), INK, 11, { anchor: 'start', bold: true });
    let ny = y1 + 20;
    notes.forEach((n, i) => {
      s += label(nx, ny, `${i + 1}.`, INK, 9.5, { anchor: 'start' });
      wrapText(n, 105).forEach((line) => {
        s += label(nx + 18, ny, line, INK, 9.5, { anchor: 'start' });
        ny += 15;
      });
    });
    draft.push({ title: L('ภาพรวมและข้อกำหนด', 'Overview and notes'), scale: '', body: s });
  }

  // ── Plans of a roof ──
  /** A section line on a plan: at x = `at` when `across` is 0, at y = `at` when it is 1 */
  type Cut = { name: string; across: 0 | 1; at: number };
  const plan = (title: string, bold: SteelGroup[], o: { columns?: boolean; note?: string; cuts?: Cut[] } = {}) => {
    const model = roof!.model;
    const { nodes, supports } = model;
    const b = bounds(nodes.map((n) => n.x), nodes.map((n) => n.y));
    const pad = { l: 86, r: 52, t: 116, b: 66 };
    const main = pieces.filter((p) => bold.includes(p.group));
    const tbl = schedule(0, 0, (g) => bold.includes(g));
    const { n, perM } = drawingScale(b.x1 - b.x0, b.y1 - b.y0, AREA.w - pad.l - pad.r, AREA.h - pad.t - pad.b - 20, 20);
    const beside = AREA.w - pad.l - pad.r - (b.x1 - b.x0) * perM > 390;
    // The schedule goes beside a tall plan and below a wide one; when neither has room the plan gets a smaller scale
    const below = !beside;
    const fit = below ? drawingScale(b.x1 - b.x0, b.y1 - b.y0, AREA.w - pad.l - pad.r, AREA.h - pad.t - pad.b - tbl.h - 30, 20) : { n, perM };
    const x0 = AREA.x + pad.l + (below ? (AREA.w - pad.l - pad.r - (b.x1 - b.x0) * fit.perM) / 2 : 0);
    const y1 = AREA.y + pad.t + (b.y1 - b.y0) * fit.perM;
    const X = (v: number) => x0 + (v - b.x0) * fit.perM;
    const Y = (v: number) => y1 - (v - b.y0) * fit.perM;
    const P = (p: readonly number[]): [number, number] => [X(p[0]), Y(p[1])];
    const width = (sec: SteelSection, min: number) => Math.max(min, (sec.b / 1000) * fit.perM);
    let s = heading(AREA.x + 16, AREA.y + 26, title, `${L('มาตราส่วน', 'Scale')} 1:${fit.n}${o.note ? ` · ${o.note}` : ''}`);
    pieces.filter((p) => !bold.includes(p.group) && !['purlin', 'king', 'strut'].includes(p.group)).forEach((p) => (s += seg(...P(p.from), ...P(p.to), FAINT, 1)));
    main.filter((p) => p.group !== 'king').forEach((p) => {
      const open = p.group === 'purlin' ? 1 : 1.6;
      s += seg(...P(p.from), ...P(p.to), GROUP_INFO[p.group].color, Number(width(p.sec, open).toFixed(1)));
    });
    main.filter((p) => p.group === 'king').forEach((p) => {
      const [x, y] = P(p.from);
      s += box(x - 4, y - 4, 8, 8, { fill: '#ffffff', stroke: GROUP_INFO.king.color, sw: 1.6 });
    });
    s += planGrid(model, X, Y, INK, TEXT);
    supports.forEach((c) => {
      const half = Math.max(3.5, (base.inp.colB / 200) * fit.perM);
      s += box(X(c.x) - half, Y(c.y) - half, 2 * half, 2 * half, { fill: o.columns ? INK.text : FAINT, stroke: INK.text, sw: 0.6 });
    });
    const write = markWriter();
    main.filter((p) => p.group !== 'king').sort((p, q) => q.L - p.L).forEach((p) => (s += write(P(p.from), P(p.to), markOf(p), 3.5 + width(p.sec, 1.6) / 2)));
    main.filter((p) => p.group === 'king').forEach((p) => {
      const [x, y] = P(p.from);
      s += label(x + 7, y + 11, markOf(p), INK, TEXT, { anchor: 'start', halo: true, bold: true, color: GROUP_INFO.king.color });
    });
    if (o.columns) {
      supports.forEach((c) => {
        const held = heldDirections(c.type);
        const free = [!held.x && 'X', !held.y && 'Y'].filter(Boolean).join(',');
        s += label(X(c.x) + 9, Y(c.y) - 9, `${c.label ?? c.id}${free ? ` (${c.type === 'spring' ? 'spring' : L(`เลื่อน ${free}`, `free ${free}`)})` : ''}`, INK, 8.5, { anchor: 'start', halo: true, bold: true });
      });
    }
    (o.cuts ?? []).forEach((c) => {
      const ends: Array<[number, number]> = c.across === 0 ? [[X(c.at) + 7, Y(b.y1) - 8], [X(c.at) + 7, Y(b.y0) + 8]] : [[X(b.x0) - 8, Y(c.at) + 7], [X(b.x1) + 8, Y(c.at) + 7]];
      ends.forEach(([x, y], i) => {
        const out = i ? 1 : -1;
        const [dx, dy] = c.across === 0 ? [0, 14 * (i ? 1 : -1)] : [14 * out, 0];
        s += seg(x, y, x + dx, y + dy, '#be123c', 2.4) + label(x + dx * 1.3 + (dx ? 4 * out : 9), y + dy * 1.1 + (dx ? 4 : 3), c.name, INK, 11, { bold: true, color: '#be123c', halo: true });
      });
    });
    const [tx, ty] = below ? [AREA.x + 16, AREA.y + AREA.h - tbl.h - 14] : [AREA.x + AREA.w - 388, AREA.y + 60];
    s += schedule(tx, ty, (g) => bold.includes(g)).svg;
    draft.push({ title, scale: `1:${fit.n}`, body: s });
  };

  // ── Elevations and sections: `axis` is the horizontal direction on paper, `at` the cut across the other one ──
  const inPlane = (axis: 0 | 1, at: number) => {
    const other = axis === 0 ? 1 : 0;
    return pieces.filter((p) => p.group !== 'purlin' && Math.abs(p.from[other] - at) < 0.05 && Math.abs(p.to[other] - at) < 0.05);
  };
  const section = (name: string, axis: 0 | 1, at: number, area: Area, perM: number): string => {
    const { model } = roof!;
    const other = axis === 0 ? 1 : 0;
    const cut = inPlane(axis, at);
    const all = model.nodes.map((nd) => [nd.x, nd.y, nd.z]);
    const b = bounds(all.map((p) => p[axis]), all.map((p) => p[2]));
    const x0 = area.x + (area.w - (b.x1 - b.x0) * perM) / 2;
    const top = area.y + 44;
    const X = (v: number) => x0 + (v - b.x0) * perM;
    const Y = (v: number) => top + (b.y1 + 0.35 - v) * perM;
    const P = (p: readonly number[]): [number, number] => [X(p[axis]), Y(p[2])];
    let s = '';
    pieces.filter((p) => p.group !== 'purlin' && !cut.includes(p) && p.group !== 'rafter').forEach((p) => (s += seg(...P(p.from), ...P(p.to), FAINT, 1.2)));
    const cols = model.supports.filter((c) => Math.abs((axis === 0 ? c.y : c.x) - at) < 0.2);
    const at2 = distinct((cols.length ? cols : model.supports).map((c) => (axis === 0 ? c.x : c.y)));
    const foot = Y(0) + (base.foot.d / 2000) * perM;
    at2.forEach((v) => {
      const half = (base.inp.colB / 200) * perM;
      s += box(X(v) - half, foot, 2 * half, 34, { fill: '#e2e8f0', stroke: INK.text, sw: 0.9 });
      s += seg(X(v) - half - 5, foot + 34, X(v) + half + 5, foot + 34, INK.text, 1);
    });
    // Members in the plane at their real depth, outlined
    cut.forEach((p) => {
      const [a, c] = [P(p.from), P(p.to)];
      const w = Math.max(2.2, (p.sec.d / 1000) * perM);
      s += seg(...a, ...c, INK.text, Number((w + 1.4).toFixed(1))) + seg(...a, ...c, GROUP_INFO[p.group].color, Number(w.toFixed(1)));
    });
    pieces.filter((p) => p.group === 'purlin').forEach((p) => {
      const [f, t] = [p.from[other] - at, p.to[other] - at];
      if (Math.abs(f - t) < 0.05 || f * t > 1e-6) return;
      const k = f / (f - t);
      const { start, y } = placePiece(p);
      // `start` is one end lifted off the rafters; move along the piece to the cut
      const lift = start.map((v, i) => v - (Math.hypot(...start.map((q, j) => q - p.from[j])) < Math.hypot(...start.map((q, j) => q - p.to[j])) ? p.from[i] : p.to[i]));
      const c = P(p.from.map((v, i) => v + (p.to[i] - v) * k + lift[i]));
      const turn = (Math.atan2(y[axis], y[2]) * 180) / Math.PI;
      const [w, h] = [Math.max(2.4, (p.sec.b / 1000) * perM), Math.max(4, (p.sec.d / 1000) * perM)];
      s += `<rect x="${(c[0] - w / 2).toFixed(1)}" y="${(c[1] - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" transform="rotate(${turn.toFixed(1)} ${c[0].toFixed(1)} ${c[1].toFixed(1)})" fill="${INK.paper}" stroke="${INK.text}" stroke-width="0.9"/>`;
    });
    const write = markWriter();
    [...cut].sort((p, q) => q.L - p.L).forEach((p) => (s += write(P(p.from), P(p.to), markOf(p), 4 + (p.sec.d / 2000) * perM)));
    const yd = foot + 58;
    const grid = distinct(model.supports.map((c) => (axis === 0 ? c.x : c.y)));
    s += dimChain('x', distinct([b.x0, ...at2, b.x1]), X, yd, INK, TEXT) + dimChain('x', [b.x0, b.x1], X, yd + 20, INK, TEXT);
    at2.forEach((v) => {
      const i = grid.findIndex((g) => Math.abs(g - v) < 0.06);
      s += seg(X(v), yd + 4, X(v), yd + 34, INK.line, 0.6) + gridBubble(X(v), yd + 43, gridName(axis === 0 ? 'x' : 'y', Math.max(0, i)), INK, TEXT);
    });
    s += dimChain('y', [0, b.y1], Y, X(b.x0) - 20, INK, TEXT);
    s += seg(X(b.x1) + 8, Y(0), X(b.x1) + 60, Y(0), INK.line, 0.7) + label(X(b.x1) + 12, Y(0) - 4, `+${(inp.eaveH ?? 4).toFixed(2)}`, INK, TEXT, { anchor: 'start', bold: true });
    // Slope next to the steepest rafter of the frame
    const r = cut.filter((p) => p.group === 'rafter' && p.L > 1).sort((p, q) => q.L - p.L)[0];
    if (r) {
      const [f, t] = [P(r.from), P(r.to)];
      const right = f[0] + t[0] > X(b.x0) + X(b.x1);
      s += label((f[0] + t[0]) / 2 + (right ? 16 : -16), (f[1] + t[1]) / 2 - 20, `${slopeOf(r.to[axis] - r.from[axis], r.to[2] - r.from[2])}°`, INK, 10.5, { anchor: right ? 'start' : 'end', bold: true, halo: true });
    }
    return heading(area.x + 16, area.y + 20, name) + s;
  };

  // ── Details and bill, common to both ──
  const details = () => {
    let s = heading(AREA.x + 16, AREA.y + 26, L('รายละเอียดแผ่นเหล็กหัวเสา', 'Column-head plate detail'), L('ระยะเป็นเซนติเมตร ไม่เข้ามาตราส่วน', 'Dimensions in centimetres, not to scale'));
    const fig = baseFigure(base, 'base').replace(/<svg class="fig" viewBox="([^"]+)" width="\d+" height="\d+"/, `<svg viewBox="$1" x="${AREA.x + 20}" y="${AREA.y + 50}" width="${660 * 1.1}" height="${250 * 1.1}"`);
    s += fig;
    const g = base.inp;
    const rows = [
      [L('แผ่นเหล็ก', 'Plate'), `${g.plateB} × ${g.plateN} cm × ${g.plateT} mm`],
      [L('โบลต์สมอ', 'Anchor rods'), `${g.nBolts}-M${g.boltD} ${g.boltGrade}`],
      [L('ระยะฝัง', 'Embedment'), `${g.hef} cm`],
      [L('ระยะขอบแผ่น', 'Rod to plate edge'), `${g.boltEdge} cm`],
      [L('หัวเสา คสล.', 'RC column head'), `${g.colB} × ${g.colN} cm, f'c ${g.fc} ksc`],
      [L('รอยเชื่อม', 'Weld'), `${g.weldLeg} mm E70XX`],
      ['D/C', base.dc.toFixed(2)],
      ...(base.reinf ? [[L('เหล็กรับแรงสมอ', 'Anchor reinf.'), `${base.reinf.tension.toFixed(2)} cm²`]] : []),
    ];
    s += table(AREA.x + AREA.w - 370, AREA.y + 60, [{ title: L('รายการ', 'Item'), w: 130 }, { title: L('ขนาด', 'Size'), w: 220 }], rows).svg;
    if (base.isDefault) {
      s += label(AREA.x + AREA.w - 370, AREA.y + 60 + ROW * (rows.length + 1) + 18, L('ขนาดนี้โปรแกรมเสนอ ผู้ออกแบบยังไม่ยืนยัน', 'Proposed by the program, not yet confirmed'), INK, 9.5, { anchor: 'start', bold: true, color: '#be123c' });
    }
    // Section profiles at one common scale
    const secs = [...new Map([...marks.values()].map((m) => [m.sec.id, m.sec])).values()].filter((q) => !isRod(q.id)).slice(0, 8);
    const y0 = AREA.y + 370;
    const cw = (AREA.w - 32) / Math.max(4, Math.min(4, secs.length));
    const rowsN = Math.ceil(secs.length / 4);
    const big = Math.max(...secs.map((q) => Math.max(q.d, q.b))) / 1000;
    const { n, perM } = drawingScale(big, big, 130, rowsN > 1 ? 118 : 200);
    s += heading(AREA.x + 16, y0, L('หน้าตัดเหล็ก', 'Steel sections'), `${L('มาตราส่วน', 'Scale')} 1:${n} · ${L('มิลลิเมตร', 'millimetres')}`);
    secs.forEach((q, i) => {
      const [cx, cy] = [AREA.x + 16 + cw * ((i % 4) + 0.5), y0 + 100 + Math.floor(i / 4) * 178];
      const path = (pts: Array<[number, number]>) => `M${pts.map(([x, y]) => `${(cx + x * perM).toFixed(1)} ${(cy - y * perM).toFixed(1)}`).join('L')}Z`;
      s += `<path d="${sectionOutline(q).map((p) => path(p.outer) + (p.hole ? path(p.hole) : '')).join('')}" fill="#94a3b8" fill-rule="evenodd" stroke="${INK.text}" stroke-width="0.9"/>`;
      const [w, h] = [(q.b / 1000) * perM, (q.d / 1000) * perM];
      s += seg(cx - w / 2, cy + h / 2 + 12, cx + w / 2, cy + h / 2 + 12, INK.line, 0.8) + label(cx, cy + h / 2 + 23, String(q.b), INK, 8.5);
      s += seg(cx - w / 2 - 12, cy - h / 2, cx - w / 2 - 12, cy + h / 2, INK.line, 0.8) + label(cx - w / 2 - 16, cy + 3, String(q.d), INK, 8.5, { anchor: 'end' });
      const used = [...marks.values()].filter((m) => m.sec.id === q.id).map((m) => m.mark).join(', ');
      s += label(cx, cy + h / 2 + 38, `${used}: ${q.id}`, INK, TEXT, { bold: true }) + label(cx, cy + h / 2 + 50, `t = ${q.tw && q.tf ? `${q.tw}/${q.tf}` : q.t} mm · ${q.w} kg/m`, INK, 8.5);
    });
    const wt = table(
      AREA.x + 16, AREA.y + AREA.h - ROW * (Math.min(8, welds.length) + 1) - 14,
      [{ title: L('ปลายชิ้นส่วน', 'Member end'), w: 110 }, { title: L('หน้าตัด', 'Section'), w: 220 }, { title: L('รอยเชื่อมฟิลเล็ต (มม.)', 'Fillet leg (mm)'), w: 140, right: true }, { title: L('หมายเหตุ', 'Remark'), w: 220 }],
      [...welds].sort((a, c) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(c.group)).slice(0, 8).map((w) => [nameOf(w.group), w.sec.name, String(w.leg), w.cjp ? L('ใช้รอยเชื่อมซึมลึกเต็มแทน', 'Use a full-penetration weld') : L('เชื่อมรอบ', 'All round')])
    );
    draft.push({ title: L('รายละเอียดหัวเสา หน้าตัด และรอยเชื่อม', 'Column head, sections and welds'), scale: L('ตามระบุ', 'As noted'), body: s + wt.svg });
  };
  /** Both supports of the truss at a readable size, each with its own plate, rods, holes and weld */
  const trussSupports = () => {
    if (!truss) return;
    const both = trussSupportDetails(truss.model, truss.result);
    const post = truss.model.inp.edgeH > 0.1 ? SEC_MAP[truss.model.inp.sections.vt] : undefined;
    let s = heading(AREA.x + 16, AREA.y + 26, L('รายละเอียดจุดรองรับโครงถัก', 'Truss support details'), L('ระยะเป็นเซนติเมตร ไม่เข้ามาตราส่วน', 'Dimensions in centimetres, not to scale'));
    const [w, h] = [660 * 1.12, 300 * 1.12];
    both.forEach((d, i) => {
      const y = AREA.y + 40 + i * (h + 10);
      s += trussSupportFigure(d, post, supportWords(d, L)).replace(/<svg class="fig" viewBox="([^"]+)" width="\d+" height="\d+"/, `<svg viewBox="$1" x="${AREA.x + 12}" y="${y}" width="${w}" height="${h}"`);
      const g = d.inp;
      s += table(AREA.x + w + 30, y + 40, [{ title: L('รายการ', 'Item'), w: 105 }, { title: d.slides ? L('แบบเลื่อนได้', 'Sliding') : L('แบบยึดหมุน', 'Pinned'), w: Math.min(230, AREA.w - w - 150) }], [
        [L('แผ่นเหล็ก', 'Plate'), `${g.plateB} × ${d.plateN} cm × ${g.plateT} mm`],
        [L('โบลต์สมอ', 'Anchor rods'), `${g.nBolts}-M${g.boltD} ${g.boltGrade}, ${g.hef} cm`],
        [L('รูในแผ่น', 'Holes'), d.slides ? `SLOT ${d.hole.w} × ${d.hole.l} mm` : `Ø${d.hole.w} mm`],
        [L('แผ่นรอง', 'Under plate'), d.slides ? `PTFE ${PAD_MM} mm + grout` : 'Non-shrink grout'],
        [L('รอยเชื่อม', 'Weld'), `${g.weldLeg} mm E70XX`],
        [L('แรงกด', 'Down'), `${Math.round(d.design.maxN.value).toLocaleString('en-US')} kgf`],
        [L('แรงยก', 'Uplift'), `${Math.round(d.design.maxT.value).toLocaleString('en-US')} kgf`],
        [L('แรงราบ', 'Shear'), `${Math.round(d.design.maxV.value).toLocaleString('en-US')} kgf`],
        ['D/C', d.design.dc.toFixed(2)],
      ]).svg;
      if (!d.fits) s += label(AREA.x + w + 30, y + 40 + ROW * 10 + 18, L('แผ่นยาวกว่าหัวเสา ต้องขยายหัวเสา', 'Plate longer than the column head'), INK, 9.5, { anchor: 'start', bold: true, color: '#be123c' });
    });
    if (base.isDefault) s += label(AREA.x + 16, AREA.y + AREA.h - 10, L('ขนาดนี้โปรแกรมเสนอ ผู้ออกแบบยังไม่ยืนยัน', 'Proposed by the program, not yet confirmed'), INK, 9.5, { anchor: 'start', bold: true, color: '#be123c' });
    draft.push({ title: L('รายละเอียดจุดรองรับโครงถัก', 'Truss support details'), scale: L('ตามระบุ', 'As noted'), body: s });
  };
  const bill = () => {
    const num = (v: number, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    let s = heading(AREA.x + 16, AREA.y + 26, L('บัญชีเหล็กที่ต้องซื้อ', 'Steel to buy'), L(`คิดจากเหล็กเส้นละ ${BAR_M} ม. ไม่รวมแผ่นเหล็ก โบลต์ และลวดเชื่อม`, `From ${BAR_M} m bars, without plates, rods and welding`));
    const a = table(
      AREA.x + 16, AREA.y + 54,
      [
        { title: L('หน้าตัด', 'Section'), w: 230 }, { title: L('ใช้ทำ', 'Used for'), w: 160 }, { title: L('ท่อน', 'Pieces'), w: 60, right: true }, { title: L('ยาวสุทธิ (ม.)', 'Net (m)'), w: 90, right: true },
        { title: L('จำนวนเส้น', 'Bars'), w: 70, right: true }, { title: L('น้ำหนักซื้อ (กก.)', 'Weight (kg)'), w: 105, right: true }, { title: L('เศษ (%)', 'Offcut (%)'), w: 65, right: true },
      ],
      [
        ...boq.rows.map((r) => [r.sec.name, r.groups.map((g) => nameOf(g as SteelGroup)).join(', '), String(r.pieces), num(r.netLengthM, 2), String(r.bars6m), num(r.weightKg, 1), r.wastePct.toFixed(1)]),
        [L('รวม', 'Total'), '', String(boq.totalPieces), num(boq.totalNetLengthM, 2), String(boq.totalBars6m), num(boq.totalWeightKg, 1), boq.wastePct.toFixed(1)],
      ],
      true
    );
    s += a.svg;
    // Members of the same mark and length are one line; whatever does not fit is in the Excel file
    const lines = new Map<string, { p: SteelPiece; count: number }>();
    pieces.forEach((p) => {
      const key = `${markOf(p)}|${p.L.toFixed(2)}`;
      const old = lines.get(key);
      if (old) old.count++;
      else lines.set(key, { p, count: 1 });
    });
    const list = [...lines.values()].sort((x, y) => GROUP_ORDER.indexOf(x.p.group) - GROUP_ORDER.indexOf(y.p.group) || markOf(x.p).localeCompare(markOf(y.p)) || y.p.L - x.p.L);
    const y0 = AREA.y + 54 + a.h + 40;
    s += heading(AREA.x + 16, y0, L('รายการชิ้นส่วนตามความยาว', 'Members by length'));
    const per = Math.floor((AREA.y + AREA.h - y0 - 46) / ROW) - 1;
    const colW = (AREA.w - 32) / 3 - 8;
    const shown = list.slice(0, per * 3);
    for (let k = 0; k * per < shown.length; k++) {
      s += table(
        AREA.x + 16 + k * (colW + 12), y0 + 12,
        [{ title: L('รหัส', 'Mark'), w: 44 }, { title: L('ชิ้นส่วน', 'Member'), w: 80 }, { title: L('ยาว (ม.)', 'Length (m)'), w: 72, right: true }, { title: L('จำนวน', 'Qty'), w: 55, right: true }, { title: L('รวม (กก.)', 'Weight (kg)'), w: colW - 251, right: true }],
        shown.slice(k * per, (k + 1) * per).map(({ p, count }) => [markOf(p), nameOf(p.group), p.L.toFixed(2), String(count), num(count * p.L * p.sec.w, 1)])
      ).svg;
    }
    if (list.length > shown.length) s += label(AREA.x + 16, AREA.y + AREA.h - 12, L(`อีก ${list.length - shown.length} รายการอยู่ในไฟล์ Excel`, `${list.length - shown.length} more lines are in the Excel file`), INK, TEXT, { anchor: 'start', color: INK.line });
    draft.push({ title: L('บัญชีปริมาณเหล็ก', 'Bill of quantities'), scale: '', body: s });
  };

  if (roof) {
    const { model } = roof;
    // One section across the ridge through a king post, one along it
    const ridge = pieces.filter((p) => p.group === 'ridge').sort((p, q) => q.from[2] - p.from[2] || q.L - p.L)[0];
    const along: 0 | 1 = ridge && Math.abs(ridge.to[0] - ridge.from[0]) > Math.abs(ridge.to[1] - ridge.from[1]) ? 0 : 1;
    const across: 0 | 1 = along === 0 ? 1 : 0;
    const mid = ridge ? (ridge.from[along] + ridge.to[along]) / 2 : model.inp.L / 2;
    const closest = (v: number[]) => v.reduce((a, c) => (Math.abs(c - mid) < Math.abs(a - mid) ? c : a), v[0] ?? mid);
    const frames = distinct(pieces.filter((p) => p.group === 'rafter' && Math.abs(p.from[along] - p.to[along]) < 0.01).map((p) => p.from[along]));
    const kings = distinct(pieces.filter((p) => p.group === 'king').map((p) => p.from[along])).filter((v) => frames.some((f) => Math.abs(f - v) < 0.05));
    const atA = closest(kings.length ? kings : frames);
    const atB = ridge ? ridge.from[across] : model.inp.W / 2;
    const cuts: Cut[] = [{ name: 'A', across: along, at: atA }, { name: 'B', across, at: atB }];
    plan(L('ผังเสาและอเส', 'Column and eave beam plan'), ['eave', 'king'], { columns: true });
    plan(L('ผังจันทัน ตะเฆ้ และอกไก่', 'Rafter, hip and ridge plan'), ['rafter', 'hip', 'valley', 'ridge', 'bridge'], { cuts });
    if (model.inp.enablePurlin) plan(L('ผังแป', 'Purlin plan'), ['purlin'], { note: L(`ระยะแปไม่เกิน ${model.inp.purSp} ม. วัดตามลาด`, `purlins at ${model.inp.purSp} m or less on the slope`) });
    const size = (axis: 0 | 1) => {
      const v = model.nodes.map((n) => (axis === 0 ? n.x : n.y));
      return Math.max(...v) - Math.min(...v);
    };
    const zs = model.nodes.map((n) => n.z);
    const rise = Math.max(...zs) - Math.min(0, ...zs) + 0.5;
    const half = AREA.h / 2;
    const { n, perM } = drawingScale(Math.max(size(0), size(1)), rise, AREA.w - 170, half - 170, 20);
    draft.push({
      title: L('รูปตัด A-A และ B-B', 'Sections A-A and B-B'), scale: `1:${n}`,
      body: section(L('รูปตัด A-A ขวางอกไก่', 'Section A-A, across the ridge'), across, atA, { ...AREA, h: half }, perM) + seg(AREA.x, AREA.y + half, AREA.x + AREA.w, AREA.y + half, FAINT, 0.8) +
        section(L('รูปตัด B-B ตามแนวอกไก่', 'Section B-B, along the ridge'), along, atB, { ...AREA, y: AREA.y + half, h: half }, perM),
    });
  } else if (truss) {
    const { model } = truss;
    const { nodes, inp: t } = model;
    const one = pieces.filter((p) => p.truss === 1);
    const b = bounds(nodes.map((nd) => nd.x), nodes.map((nd) => nd.z));
    const ts = drawingScale(b.x1 - b.x0, b.y1 - b.y0, AREA.w - 130, 420, 10);
    const tx = AREA.x + 80 + (AREA.w - 130 - (b.x1 - b.x0) * ts.perM) / 2;
    const [X, Y] = [(v: number) => tx + (v - b.x0) * ts.perM, (v: number) => AREA.y + 70 + (b.y1 - v) * ts.perM];
    let s = heading(AREA.x + 16, AREA.y + 26, L('รูปด้านโครงถัก', 'Truss elevation'), `${L('มาตราส่วน', 'Scale')} 1:${ts.n} · ${t.nBays} ${L('ชุด', 'trusses')}`);
    one.forEach((p) => {
      const w = Math.max(2.2, (p.sec.d / 1000) * ts.perM);
      s += seg(X(p.from[0]), Y(p.from[2]), X(p.to[0]), Y(p.to[2]), INK.text, Number((w + 1.4).toFixed(1))) + seg(X(p.from[0]), Y(p.from[2]), X(p.to[0]), Y(p.to[2]), GROUP_INFO[p.group].color, Number(w.toFixed(1)));
    });
    // Purlins seen on end and the lines of secondary trusses
    pieces.filter((p) => p.group === 'purlin' && Math.abs(p.from[1]) < 1e-6).forEach((p) => {
      const [u, o, d, w] = [p.up ?? [0, 0, 1], p.lift ?? 0, (p.sec.d / 1000) * ts.perM, (p.sec.b / 1000) * ts.perM];
      const [cx, cy] = [X(p.from[0] + u[0] * o), Y(p.from[2] + u[2] * o)];
      s += `<g transform="rotate(${((Math.atan2(u[0], u[2]) * 180) / Math.PI).toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})">${box(cx - w / 2, cy - d / 2, w, d, { stroke: GROUP_INFO.purlin.color, sw: 1 })}</g>`;
    });
    const lines = truss.result.secondary?.lines ?? [];
    lines.forEach((l, k) => (s += seg(X(l.x), Y(l.z) - 26, X(l.x), Y(l.z) - 8, GROUP_INFO.stc.color, 1.4) + label(X(l.x), Y(l.z) - 30, secondaryName(k), INK, 9.5, { bold: true, color: GROUP_INFO.stc.color })));
    const write = markWriter();
    one.forEach((p) => (s += write([X(p.from[0]), Y(p.from[2])], [X(p.to[0]), Y(p.to[2])], markOf(p), 4 + (p.sec.d / 2000) * ts.perM)));
    const yd = Y(b.y0) + 46;
    [model.supLeftId, model.supRightId].forEach((id) => (s += box(X(nodes[id].x) - 9, Y(nodes[id].z) + 5, 18, 22, { fill: '#e2e8f0', sw: 0.9 })));
    s += dimChain('x', distinct([b.x0, ...chordPoints(model, 'bot').map((i) => nodes[i].x), b.x1]), X, yd, INK, TEXT) + dimChain('x', [0, t.span], X, yd + 20, INK, TEXT) + dimChain('y', [b.y0, b.y1], Y, X(b.x0) - 24, INK, TEXT);
    const main = (g: SteelGroup) => ['tc', 'bc', 'vt', 'dg'].includes(g);
    const inPlan = (g: SteelGroup) => !main(g) && !SUB.includes(g);
    const low = (only: (g: SteelGroup) => boolean) => AREA.y + AREA.h - ROW * ([...marks.values()].filter((m) => only(m.group)).length + 1) - 14;
    s += schedule(AREA.x + 16, low(main), main).svg;
    draft.push({ title: L('รูปด้านโครงถัก', 'Truss elevation'), scale: `1:${ts.n}`, body: s });

    if (truss.result.secondary) {
      const { model: own, lines: all } = truss.result.secondary;
      const first = pieces.filter((p) => p.secondary === secondaryName(0, 0));
      const c = bounds(first.flatMap((p) => [p.from[1], p.to[1]]), first.flatMap((p) => [p.from[2], p.to[2]]));
      const ss = drawingScale(c.x1 - c.x0, c.y1 - c.y0, AREA.w - 160, 420, 5);
      const sx = AREA.x + 90 + (AREA.w - 160 - (c.x1 - c.x0) * ss.perM) / 2;
      const [SX, SY] = [(v: number) => sx + (v - c.x0) * ss.perM, (v: number) => AREA.y + 90 + (c.y1 - v) * ss.perM];
      let e = heading(AREA.x + 16, AREA.y + 26, L('รูปด้านโครงถักรอง', 'Secondary truss elevation'), `${L('มาตราส่วน', 'Scale')} 1:${ss.n} · ${secondaryName(0)}–${secondaryName(all.length - 1)} · ${all.length * (t.nBays - 1)} ${L('ชุด', 'trusses')}`);
      first.forEach((p) => {
        const w = Math.max(2.2, (p.sec.d / 1000) * ss.perM);
        const at = [SX(p.from[1]), SY(p.from[2]), SX(p.to[1]), SY(p.to[2])] as const;
        e += seg(...at, INK.text, Number((w + 1.4).toFixed(1))) + seg(...at, GROUP_INFO[p.group].color, Number(w.toFixed(1)));
      });
      const name = markWriter();
      first.forEach((p) => (e += name([SX(p.from[1]), SY(p.from[2])], [SX(p.to[1]), SY(p.to[2])], markOf(p), 4 + (p.sec.d / 2000) * ss.perM)));
      const pts = distinct(own.botIds.map((i) => own.nodes[i].x));
      e += dimChain('x', pts, SX, SY(c.y0) + 40, INK, TEXT) + dimChain('x', [0, t.spacing], SX, SY(c.y0) + 60, INK, TEXT) + dimChain('y', [c.y0, c.y1], SY, SX(c.x0) - 24, INK, TEXT);
      [L('ต่อปลายคอร์ดบนเข้ากับจุดต่อของโครงหลัก คอร์ดล่างต่อให้เลื่อนตามแนวยาวได้', 'Fix the top chord to the joint of the main truss; let the bottom chord slide lengthwise'),
        L('ทุกแนวใช้หน้าตัดชุดเดียวกัน ระดับคอร์ดบนตรงกับจุดต่อของโครงหลักในแนวนั้น', 'Every line has the same sections; its top chord is level with the joint of the main truss it meets')]
        .forEach((n, i) => (e += label(AREA.x + 16, SY(c.y0) + 100 + i * 16, `${i + 1}. ${n}`, INK, 9.5, { anchor: 'start' })));
      e += schedule(AREA.x + 16, low((g) => SUB.includes(g)), (g) => SUB.includes(g)).svg;
      draft.push({ title: L('รูปด้านโครงถักรอง', 'Secondary truss elevation'), scale: `1:${ss.n}`, body: e });
    }

    const len = Math.max(0.1, (t.nBays - 1) * t.spacing);
    const listed = [...marks.values()].filter((m) => inPlan(m.group)).length;
    const ps = drawingScale(b.x1 - b.x0, len, AREA.w - 200, AREA.h - 220 - (listed ? ROW * (listed + 1) + 24 : 0), 20);
    const px = AREA.x + 110 + (AREA.w - 200 - (b.x1 - b.x0) * ps.perM) / 2;
    const [PX, PY] = [(v: number) => px + (v - b.x0) * ps.perM, (v: number) => AREA.y + 130 + (len - v) * ps.perM];
    let q = heading(AREA.x + 16, AREA.y + 26, L('ผังวางโครงถัก', 'Truss layout plan'), `${L('มาตราส่วน', 'Scale')} 1:${ps.n}`);
    const rows = Array.from({ length: t.nBays }, (_, i) => i * t.spacing);
    // Upright bracing and the ties lie under the struts and trusses, so the plan leaves them to the overview
    const flat = pieces.filter((p) => inPlan(p.group) && p.group !== 'xv');
    const seen = new Set<string>();
    flat.sort((p, r) => GROUP_ORDER.indexOf(r.group) - GROUP_ORDER.indexOf(p.group)).forEach((p) => {
      const line = seg(PX(p.from[0]), PY(p.from[1]), PX(p.to[0]), PY(p.to[1]), GROUP_INFO[p.group].color, { xb: 1.8, bst: 2.2, rafter: 1.6 }[p.group as string] ?? 0.9, p.group === 'btie' ? '6 3' : undefined);
      if (!seen.has(line)) q += line;
      seen.add(line);
    });
    const tag = markWriter();
    const named = new Set<string>();
    flat.forEach((p) => {
      if (named.has(p.group)) return;
      named.add(p.group);
      q += tag([PX(p.from[0]), PY(p.from[1])], [PX(p.to[0]), PY(p.to[1])], markOf(p), 5);
    });
    lines.forEach((l, k) => (q += seg(PX(l.x), PY(0), PX(l.x), PY(len), GROUP_INFO.stc.color, 2.4) + label(PX(l.x) + 4, PY(len) - 8, secondaryName(k), INK, 9, { anchor: 'start', bold: true, color: GROUP_INFO.stc.color })));
    rows.forEach((y, i) => {
      q += seg(PX(b.x0), PY(y), PX(b.x1), PY(y), GROUP_INFO.tc.color, 2.6) + label(PX(b.x1) + 10, PY(y) + 3, `T${i + 1}`, INK, 10, { anchor: 'start', bold: true });
      [0, t.span].forEach((x) => (q += box(PX(x) - 5, PY(y) - 5, 10, 10, { fill: INK.text })));
      q += gridBubble(PX(b.x0) - 62, PY(y), gridName('y', i), INK, TEXT);
    });
    [0, t.span].forEach((x, i) => (q += seg(PX(x), PY(len) - 34, PX(x), PY(0) + 8, INK.line, 0.6, '8 3 2 3') + gridBubble(PX(x), PY(len) - 43, gridName('x', i), INK, TEXT)));
    q += dimChain('y', rows, PY, PX(b.x0) - 24, INK, TEXT) + dimChain('x', [0, t.span], PX, PY(0) + 30, INK, TEXT) + dimChain('x', [b.x0, b.x1], PX, PY(0) + 50, INK, TEXT);
    if (listed) q += schedule(AREA.x + 16, low(inPlan), inPlan).svg;
    draft.push({ title: L('ผังวางโครงถัก', 'Truss layout plan'), scale: `1:${ps.n}`, body: q });
  }
  details();
  trussSupports();
  bill();

  // ── Title strip and frame ──
  const no = (i: number) => `S-${String(i + 1).padStart(2, '0')}`;
  const day = date.toLocaleDateString(lang === 'en' ? 'en-GB' : 'th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
  const strip = (i: number) => {
    const x = FRAME.x1 - STRIP;
    let y = FRAME.y0;
    let s = seg(x, FRAME.y0, x, FRAME.y1, INK.text, 1.6);
    const cell = (h: number, name: string, text: string, size = 11, bold = true) => {
      s += label(x + 8, y + 13, name, INK, 8, { anchor: 'start', color: INK.line });
      wrapText(text, Math.floor((STRIP - 16) / (size * 0.6))).slice(0, Math.max(1, Math.floor((h - 18) / (size * 1.35)))).forEach((line, k) => (s += label(x + 8, y + 15 + size * 1.35 * (k + 1), line, INK, size, { anchor: 'start', bold })));
      y += h;
      s += seg(x, y, FRAME.x1, y, INK.text, 0.8);
    };
    cell(110, L('โครงการ', 'Project'), inp.projectName || '-', 15);
    cell(70, L('วิศวกรผู้ออกแบบ', 'Engineer'), inp.engineer || '-');
    cell(44, L('เลขทะเบียน', 'Licence no.'), inp.licenseNo || '-');
    cell(80, L('ลงชื่อ', 'Signature'), '');
    s += label(x + 8, y + 13, L('รายการแบบ', 'Drawing list'), INK, 8, { anchor: 'start', color: INK.line });
    draft.forEach((d, k) => {
      const [line, more] = wrapText(d.title, 32);
      s += label(x + 8, y + 32 + k * 17, no(k), INK, 9, { anchor: 'start', bold: k === i }) + label(x + 42, y + 32 + k * 17, line + (more ? '…' : ''), INK, 9, { anchor: 'start', bold: k === i });
    });
    y = FRAME.y1 - 70 - 44 - 44 - 90 - 92;
    s += seg(x, y, FRAME.x1, y, INK.text, 0.8);
    const color = passes ? '#047857' : '#be123c';
    s += label(x + 8, y + 13, L('ผลออกแบบ', 'Design result'), INK, 8, { anchor: 'start', color: INK.line });
    [
      passes ? L('ผ่านทุกเกณฑ์', 'All checks pass') : L('ยังไม่ผ่าน ห้ามใช้ก่อสร้าง', 'NOT PASSED, NOT FOR CONSTRUCTION'),
      `D/C ${L('ชิ้นส่วน', 'members')} ${res.maxDC.toFixed(2)} · ${L('หัวเสา', 'plates')} ${base.dc.toFixed(2)}`,
      ...(base.isDefault ? [L('ยังไม่ยืนยันขนาดหัวเสา', 'Column size not confirmed')] : []),
    ].forEach((t2, k) => (s += label(x + 8, y + 32 + k * 16, t2, INK, k ? 9 : 10.5, { anchor: 'start', bold: !k, color: k === 2 ? '#b45309' : color })));
    y += 92;
    s += seg(x, y, FRAME.x1, y, INK.text, 0.8);
    cell(90, L('ชื่อแบบ', 'Drawing title'), draft[i].title, 14);
    cell(44, L('มาตราส่วน (A3)', 'Scale (A3)'), draft[i].scale || '-');
    cell(44, L('วันที่', 'Date'), day);
    s += label(x + 8, y + 13, L('แบบเลขที่', 'Drawing no.'), INK, 8, { anchor: 'start', color: INK.line });
    s += label(x + 8, y + 46, no(i), INK, 26, { anchor: 'start', bold: true }) + label(FRAME.x1 - 8, y + 46, `${i + 1} / ${draft.length}`, INK, 11, { anchor: 'end' });
    s += label(FRAME.x1 - 8, FRAME.y1 - 6, `GO SteelRoof ${APP_VERSION}`, INK, 7, { anchor: 'end', color: INK.line });
    return s;
  };
  return draft.map((d, i) => ({
    no: no(i), title: d.title, scale: d.scale,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET_W} ${SHEET_H}" width="420mm" height="297mm" role="img" aria-label="${esc(`${no(i)} ${d.title}`)}" font-family="Sarabun, sans-serif">${box(0, 0, SHEET_W, SHEET_H, { fill: '#ffffff', stroke: 'none' })}${d.body}${strip(i)}${box(FRAME.x0, FRAME.y0, FRAME.x1 - FRAME.x0, FRAME.y1 - FRAME.y0, { sw: 2.2 })}</svg>`,
  }));
}
