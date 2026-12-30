import type { SteelSection } from '../types/steel';
import { dimChain, label, PAPER_INK, seg } from './figures';
import { esc } from './html';
import { PAD_MM, rodPositions, type TrussSupportDetail } from './supportDetail';

const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
const STEEL = '#2563eb';
const INK = PAPER_INK;

export interface SupportWords {
  /** Heading: which support, and whether it is fixed or slides */
  title: string;
  side: string;
  plan: string;
  /** Plate washer: welded to the plate, or loose over the slot */
  washer: string;
  pad: string;
}

/** Side view along the span and plan of one truss support, drawn from its own plate, rods and weld */
export function trussSupportFigure(d: TrussSupportDetail, post: SteelSection | undefined, w: SupportWords, only?: 'side' | 'plan'): string {
  const g = d.inp;
  const foot = d.design.foot;
  const [W, H] = [only ? 330 : 660, 300];
  const rods = rodPositions(g);
  const slot = d.slides ? d.move / 10 : 0;
  const rect = (x: number, y: number, a: number, b: number, fill: string, stroke = INK.text, sw = 1) =>
    `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(a)}" height="${f1(b)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  const leader = (x: number, y: number, tx: number, ty: number, text: string, anchor = 'start') =>
    seg(x, y, tx, ty, INK.line, 0.7) + `<circle cx="${f1(x)}" cy="${f1(y)}" r="1.6" fill="${INK.line}"/>` + label(tx + (anchor === 'start' ? 3 : -3), ty + 3, text, INK, 8.5, { anchor, halo: true });

  const side = (cx: number) => {
    const depth = foot.d / 10;
    const s = Math.min(170 / g.colN, 196 / (g.hef + depth + 16));
    const X = (v: number) => cx + v * s;
    // The slab of grout and the thin plate are drawn thicker than they are, so they can be read
    const pad = d.slides ? 4 : 0;
    const [tp, grout] = [Math.max(5, (g.plateT / 10) * s), 6];
    const chord0 = 58;
    const top = chord0 + depth * s;
    const con = top + tp + pad + grout;
    const end = Math.min(H - 26, con + (g.hef + 5) * s);
    let o = rect(X(-g.colN / 2), con, g.colN * s, end - con, '#e2e8f0', 'none', 0)
      + `<path d="M${f1(X(-g.colN / 2))} ${f1(end)}V${f1(con)}H${f1(X(g.colN / 2))}V${f1(end)}" fill="none" stroke="${INK.text}" stroke-width="1.3"/>`;
    o += rect(X(-g.plateN / 2 - 0.5), con - grout, (g.plateN + 1) * s, grout, '#cbd5e1', '#94a3b8', 0.6);
    if (d.slides) o += rect(X(-d.plateN / 2), con - grout - pad, d.plateN * s, pad, '#22d3ee', '#0891b2', 0.6);
    // The chord runs on into the span; the end post stands on it
    const dir = d.side === 'L' ? 1 : -1;
    const [x0, x1] = [X(-dir * (g.plateN / 2 - 1)), cx + dir * 118].sort((a, b) => a - b);
    o += rect(x0, chord0, x1 - x0, top - chord0, '#dbeafe', STEEL, 1.2);
    if (post) o += rect(X(-post.d / 20), 26, (post.d / 10) * s, chord0 - 26, '#dbeafe', STEEL, 1.2);
    o += seg(cx, 18, cx, end + 6, '#be123c', 0.7, '8 3 2 3');
    o += rect(X(-d.plateN / 2), top, d.plateN * s, tp, '#334155');
    [...new Set(rods.map((r) => r.v))].forEach((v) => {
      const r = Math.max(1.6, (g.boltD / 20) * s);
      if (d.slides) o += rect(X(v) - r - slot * s, top, 2 * r + 2 * slot * s, tp, '#f8fafc', INK.text, 0.6);
      o += rect(X(v) - r, top - 13, 2 * r, con - top + 13 + g.hef * s, '#0f172a', 'none', 0);
      o += rect(X(v) - 2.4 * r, top - 3, 4.8 * r, 3, '#f59e0b', INK.text, 0.5) + rect(X(v) - 1.9 * r, top - 9, 3.8 * r, 6, '#475569', INK.text, 0.5);
      o += rect(X(v) - 1.9 * r, con + g.hef * s - 3, 3.8 * r, 5, '#475569', INK.text, 0.5);
    });
    // Fillet along the chord
    const wx = X(dir * (g.plateN / 2 - 1.5));
    o += `<path d="M${f1(wx)} ${f1(top)}l${-6 * dir} 0l0 -6z" fill="#be123c"/>`;
    const right = cx + 82;
    const left = cx - 82;
    const [rx, ra] = dir > 0 ? [right, 'start'] : [left, 'end'];
    o += leader(wx - 3 * dir, top - 2, rx, chord0 - 18, `${g.weldLeg} mm E70`, ra);
    o += leader(X((-dir * d.plateN) / 2 + dir), top + tp / 2, cx - dir * 92, top - 20, `PL ${g.plateT} mm`, dir > 0 ? 'end' : 'start');
    o += leader(X(-dir * Math.abs(rods[0].v)), con + (g.hef * s) / 2, cx - dir * 92, con + (g.hef * s) / 2 + 8, `${g.nBolts}-M${g.boltD}`, dir > 0 ? 'end' : 'start');
    if (d.slides) o += leader(X((dir * d.plateN) / 2 - dir * 2), top + tp + pad / 2, cx + dir * 92, con + 22, w.pad, ra);
    o += dimChain('y', [0, g.hef], (v) => con + v * s, X(dir * (g.colN / 2)) + dir * 14, INK, 8.5);
    if (d.slides) o += `<path d="M${f1(cx - 16)} 46h32m-5 -4l5 4l-5 4m-22 -8l-5 4l5 4" transform="translate(${dir * 60} -2)" fill="none" stroke="#0891b2" stroke-width="1.5"/>` + label(cx + dir * 60, 37, `±${d.move} mm`, INK, 8.5, { bold: true, color: '#0e7490', halo: true });
    return o + label(cx, H - 6, w.side, INK, 9, { bold: true });
  };

  const plan = (cx: number) => {
    const s = Math.min(190 / g.colN, 178 / g.colB);
    const cy = 142;
    const [X, Y] = [(v: number) => cx + v * s, (v: number) => cy - v * s];
    let o = rect(X(-g.colN / 2), Y(g.colB / 2), g.colN * s, g.colB * s, '#e2e8f0', INK.text, 1.3) + rect(X(-d.plateN / 2), Y(g.plateB / 2), d.plateN * s, g.plateB * s, '#f8fafc', INK.text, 1.5);
    const half = foot.b / 20;
    const [a, b] = d.side === 'L' ? [X(-g.plateN / 2 + 1), X(g.colN / 2) + 22] : [X(-g.colN / 2) - 22, X(g.plateN / 2 - 1)];
    o += rect(a, Y(half), b - a, 2 * half * s, '#dbeafe', STEEL, 1.2) + seg(a, cy, b, cy, '#be123c', 0.7, '8 3 2 3');
    [1, -1].forEach((k) => (o += seg(X(-g.plateN / 2 + 1), Y(k * half), X(g.plateN / 2 - 1), Y(k * half), '#be123c', 2.4)));
    rods.forEach(({ u, v }) => {
      const [hw, hl] = [(d.hole.w / 10) * s, (d.hole.l / 10) * s];
      const r = (g.boltD / 20) * s;
      const wash = d.hole.w / 10 + 1.6;
      // The washer is cut where the chord is close
      const tall = Math.min(wash, 2 * (Math.abs(u) - half) - 0.4);
      if (!d.slides) o += rect(X(v - wash / 2), Y(u + tall / 2), wash * s, tall * s, '#fde68a', '#b45309', 0.8);
      o += `<rect x="${f1(X(v) - hl / 2)}" y="${f1(Y(u) - hw / 2)}" width="${f1(hl)}" height="${f1(hw)}" rx="${f1(hw / 2)}" fill="#ffffff" stroke="${INK.text}" stroke-width="0.9"/><circle cx="${f1(X(v))}" cy="${f1(Y(u))}" r="${f1(Math.max(2, r))}" fill="#0f172a"/>`;
    });
    const at = (v: number[], S: (v: number) => number, half2: number) => [v, (x: number) => S(x - half2)] as const;
    const px = at([(g.colN - d.plateN) / 2, (g.colN + d.plateN) / 2], X, g.colN / 2);
    o += dimChain('x', px[0], px[1], Y(-g.colB / 2) + 15, INK, 8.5) + dimChain('x', [0, g.colN], (v) => X(v - g.colN / 2), Y(-g.colB / 2) + 29, INK, 8.5);
    o += dimChain('y', [(g.colB - g.plateB) / 2, (g.colB + g.plateB) / 2], (v) => Y(v - g.colB / 2), X(-g.colN / 2) - (d.side === 'L' ? 10 : 30), INK, 8.5)
      + dimChain('y', [0, g.colB], (v) => Y(v - g.colB / 2), X(-g.colN / 2) - (d.side === 'L' ? 25 : 45), INK, 8.5);
    const hole = d.slides ? `SLOT ${d.hole.w}×${d.hole.l} mm` : `Ø${d.hole.w} mm`;
    const p = rods.reduce((q, r) => (r.u > q.u || (r.u === q.u && r.v > q.v) ? r : q));
    o += leader(X(p.v), Y(p.u), X(p.v) + 12, 34, hole, 'middle');
    o += label(cx, 20, w.washer, INK, 8.5);
    return o + label(cx, H - 6, w.plan, INK, 9, { bold: true });
  };

  const body = only === 'side' ? side(165) : only === 'plan' ? plan(172) : side(165) + plan(502);
  return `<svg class="fig" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(w.title)}" font-family="'Sarabun','Noto Sans Lao','Noto Sans Thai',sans-serif">${only ? '' : label(W / 2, 11, w.title, INK, 10, { bold: true })}${body}</svg>`;
}

/** Words of the figure in the language of the page */
export function supportWords(d: TrussSupportDetail, L: (th: string, en: string, lo?: string) => string): SupportWords {
  const where = d.side === 'L' ? L('จุดรองรับซ้าย', 'Left support', 'ຈຸດຮອງຮັບຊ້າຍ') : L('จุดรองรับขวา', 'Right support', 'ຈຸດຮອງຮັບຂວາ');
  return {
    title: `${where} · ${d.slides ? L('แบบเลื่อนได้ (Roller)', 'sliding (roller)', 'ແບບເລື່ອນໄດ້ (Roller)') : L('แบบยึดหมุน (Pin)', 'pinned', 'ແບບຢຶດໝຸນ (Pin)')}`,
    side: L('รูปด้านตามแนวช่วงพาด', 'Side view along the span', 'ຮູບດ້ານຕາມແນວຊ່ວງ'),
    plan: L('แปลนแผ่นเหล็ก (ซม.)', 'Plan of the plate (cm)', 'ແປນແຜ່ນເຫຼັກ (ຊມ.)'),
    washer: d.slides ? L('แหวนแผ่นวางหลวม ขันมือแล้วล็อกน็อต', 'Loose plate washer, finger tight with a lock nut', 'ແຫວນແຜ່ນວາງຫຼວມ ຂັນມືແລ້ວລັອກນັອດ') : L('แหวนแผ่นเชื่อมติดแผ่นเหล็กหลังตั้งแนว', 'Plate washer welded to the plate once aligned', 'ແຫວນແຜ່ນເຊື່ອມຕິດແຜ່ນເຫຼັກຫຼັງຕັ້ງແນວ'),
    pad: `PTFE ${PAD_MM} mm`,
  };
}
