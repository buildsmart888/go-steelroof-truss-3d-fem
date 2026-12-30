import { chordPoints } from './truss2dSolver';
import type { RoofMemberGroup, TrussModel } from '../types/steel';
import type { BaseDesign } from './baseConnection';
import { esc } from './html';
import { forcesAt, type DiagramPoint } from './memberLines';
import { slopeText } from './roofPlanes';
import type { RoofModel } from './roofGeometry';
import { hasSecondary, secondaryName, secondaryPanels } from './secondaryTruss';
import { systemBars } from './trussSystem';

/** Line drawings as SVG text, shared by the calculation book and the 2D view. */

export const GROUP_COLOR: Record<RoofMemberGroup, string> = {
  eave: '#2563eb', rafter: '#059669', king: '#d97706', ridge: '#7c3aed', bridge: '#f472b6', hip: '#e11d48', valley: '#0891b2', purlin: '#94a3b8', strut: '#9333ea',
};
export type ForceKey = 'N' | 'V' | 'M';
export const FORCE_COLOR: Record<ForceKey, string> = { N: '#7c3aed', V: '#0369a1', M: '#be123c' };

const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
const m2 = (v: number) => v.toFixed(2);

export interface Ink {
  line: string;
  text: string;
  paper: string;
  /** Force colours for a dark background */
  force?: Record<ForceKey, string>;
  axial?: { tension: string; compression: string };
}
export const PAPER_INK: Ink = { line: '#64748b', text: '#0f172a', paper: '#ffffff' };

export const label = (x: number, y: number, s: string, ink: Ink, size = 9, o: { anchor?: string; rot?: boolean; turn?: number; bold?: boolean; color?: string; halo?: boolean } = {}) =>
  `<text x="${f1(x)}" y="${f1(y)}" text-anchor="${o.anchor ?? 'middle'}" font-size="${size}" fill="${o.color ?? ink.text}"${o.bold ? ' font-weight="700"' : ''}${
    o.halo ? ` stroke="${ink.paper}" stroke-width="2.6" paint-order="stroke"` : ''}${o.rot || o.turn ? ` transform="rotate(${o.rot ? -90 : f1(o.turn!)} ${f1(x)} ${f1(y)})"` : ''}>${esc(s)}</text>`;

export const seg = (x1: number, y1: number, x2: number, y2: number, color: string, w = 1, dash = '') =>
  `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${color}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;

/** Chain of dimensions along one axis. `at` lists model positions, `to` turns them into drawing units. */
export function dimChain(axis: 'x' | 'y', at: number[], to: (v: number) => number, pos: number, ink: Ink, size = 9): string {
  if (at.length < 2) return '';
  const tick = size * 0.45;
  const p = (v: number, o = 0): [number, number] => (axis === 'x' ? [to(v) + o, pos] : [pos, to(v) + o]);
  let s = seg(...p(at[0]), ...p(at[at.length - 1]), ink.line, 0.8);
  at.forEach((v) => {
    const [x, y] = p(v);
    s += seg(x - tick, y + tick, x + tick, y - tick, ink.text, 1.3);
  });
  at.slice(1).forEach((v, i) => {
    const mid = (to(v) + to(at[i])) / 2;
    const text = m2(v - at[i]);
    if (Math.abs(to(v) - to(at[i])) < text.length * size * 0.5) return; // no room: the overall dimension still covers it
    s += axis === 'x' ? label(mid, pos - size * 0.45, text, ink, size, { halo: true }) : label(pos - size * 0.45, mid, text, ink, size, { rot: true, halo: true });
  });
  return s;
}

/** Column lines: numbers across, letters up, as on a structural drawing */
export const gridName = (axis: 'x' | 'y', i: number): string =>
  axis === 'x' ? String(i + 1) : (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));

export function gridBubble(x: number, y: number, name: string, ink: Ink, r = 9): string {
  return `<circle cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="${ink.paper}" stroke="${ink.text}" stroke-width="1.1"/>${label(x, y + r * 0.38, name, ink, r * 1.1, { bold: true })}`;
}

/** Distinct values within 5 cm, sorted */
export function distinct(v: number[]): number[] {
  return [...v].sort((a, b) => a - b).filter((x, i, a) => i === 0 || x - a[i - 1] > 0.05);
}

/** Grid lines, bubbles and dimensions around a roof plan. `out` leaves extra room next to the outline. */
export function planGrid(model: { nodes: Array<{ x: number; y: number }>; supports: Array<{ x: number; y: number }> }, X: (v: number) => number, Y: (v: number) => number, ink: Ink, size = 9, out: { x: number; y: number } = { x: 0, y: 0 }): string {
  const ext = (f: (n: { x: number; y: number }) => number, pts: Array<{ x: number; y: number }>) => [Math.min(...pts.map(f)), Math.max(...pts.map(f))];
  const [x0, x1] = ext((n) => n.x, model.nodes);
  const [y0, y1] = ext((n) => n.y, model.nodes);
  const xs = distinct(model.supports.map((s) => s.x));
  const ys = distinct(model.supports.map((s) => s.y));
  const [top, bottom, left, right] = [Y(y1) - out.y, Y(y0) + out.y, X(x0) - out.x, X(x1) + out.x];
  const r = size;
  let s = '';
  xs.forEach((x, i) => {
    s += seg(X(x), Y(y0) + 6, X(x), top - 4.6 * size, ink.line, 0.6, '8 3 2 3') + gridBubble(X(x), top - 4.6 * size - r, gridName('x', i), ink, r);
  });
  ys.forEach((y, i) => {
    s += seg(X(x1) + 6, Y(y), left - 4.6 * size, Y(y), ink.line, 0.6, '8 3 2 3') + gridBubble(left - 4.6 * size - r, Y(y), gridName('y', i), ink, r);
  });
  // Column spacing next to the bubbles, overall size including the eaves on the other sides
  s += dimChain('x', xs, X, top - 1.7 * size, ink, size) + dimChain('y', ys, Y, left - 1.7 * size, ink, size);
  s += dimChain('x', distinct([x0, xs[0], xs[xs.length - 1], x1]), X, bottom + 2.2 * size, ink, size) + dimChain('x', [x0, x1], X, bottom + 4.2 * size, ink, size);
  s += dimChain('y', [y0, y1], Y, right + 2.6 * size, ink, size);
  return s;
}

interface Box {
  x0: number; x1: number; y0: number; y1: number;
}
/** Scale that fits a model box into the drawing, y up */
export function fit(b: Box, W: number, H: number, pad: { l: number; r: number; t: number; b: number }) {
  const s = Math.min((W - pad.l - pad.r) / Math.max(0.1, b.x1 - b.x0), (H - pad.t - pad.b) / Math.max(0.1, b.y1 - b.y0));
  const ox = pad.l + (W - pad.l - pad.r - (b.x1 - b.x0) * s) / 2;
  const oy = pad.t + (H - pad.t - pad.b - (b.y1 - b.y0) * s) / 2;
  return { s, X: (v: number) => ox + (v - b.x0) * s, Y: (v: number) => oy + (b.y1 - v) * s };
}
const svg = (W: number, H: number, body: string, title: string) =>
  `<svg class="fig" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(title)}" font-family="Sarabun, sans-serif">${body}</svg>`;
export const bounds = (xs: number[], ys: number[]): Box => ({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });

const THICK: Partial<Record<RoofMemberGroup, number>> = { purlin: 0.6, rafter: 1.4, king: 1.2, strut: 1.2 };

export function roofPlanFigure(model: RoofModel, title: string, W = 660, H = 520): string {
  const { nodes, elems, supports } = model;
  const { X, Y } = fit(bounds(nodes.map((n) => n.x), nodes.map((n) => n.y)), W, H, { l: 66, r: 44, t: 66, b: 48 });
  let s = '';
  [...elems].sort((a, b) => (THICK[a.group] ?? 2.4) - (THICK[b.group] ?? 2.4)).forEach((e) => {
    const [a, b] = [nodes[e.n1], nodes[e.n2]];
    if (e.group !== 'king') s += seg(X(a.x), Y(a.y), X(b.x), Y(b.y), GROUP_COLOR[e.group], THICK[e.group] ?? 2.4);
  });
  s += planGrid(model, X, Y, PAPER_INK);
  supports.forEach((c) => {
    s += `<rect x="${f1(X(c.x) - 4)}" y="${f1(Y(c.y) - 4)}" width="8" height="8" fill="#0f172a"/>${label(X(c.x) + 7, Y(c.y) - 6, c.label ?? c.id, PAPER_INK, 8.5, { anchor: 'start', bold: true, halo: true })}`;
  });
  return svg(W, H, s, title);
}

/** Positions along Y of the rafters that run across the building */
export function roofFrameLines({ nodes, elems }: RoofModel): number[] {
  return distinct(elems.filter((e) => e.group === 'rafter' && Math.abs(nodes[e.n1].y - nodes[e.n2].y) < 0.01).map((e) => nodes[e.n1].y));
}
export function middleFrame(model: RoofModel): number {
  const ys = model.supports.map((s) => s.y);
  const half = model.inp.roofType === 'free' ? (Math.min(...ys) + Math.max(...ys)) / 2 : model.inp.L / 2;
  return roofFrameLines(model).reduce((a, v) => (Math.abs(v - half) < Math.abs(a - half) ? v : a), Infinity);
}

/** Members in the plane of one frame, the middle one unless told otherwise */
export function roofSectionElems(model: RoofModel, mid = middleFrame(model)): number[] {
  const { nodes, elems } = model;
  return elems.flatMap((e, i) => {
    const near = [e.n1, e.n2].every((n) => Math.abs(nodes[n].y - mid) < 0.05);
    return near && e.group !== 'purlin' ? [i] : [];
  });
}

export function roofSectionFigure(model: RoofModel, title: string, W = 660, H = 230): string {
  const { nodes, elems, inp } = model;
  const cut = roofSectionElems(model);
  // The tie beams and king posts may stand on other frames; draw them behind the cut
  const behind = elems.flatMap((e, i) => (e.group === 'king' || (e.group === 'eave' && Math.abs(nodes[e.n1].y - nodes[e.n2].y) < 0.01) ? [i] : []));
  const b = bounds(nodes.map((n) => n.x), nodes.map((n) => n.z));
  const { X, Y } = fit(b, W, H, { l: 60, r: 60, t: 26, b: 56 });
  const draw = (i: number, color: string, w: number) => {
    const [p, q] = [nodes[elems[i].n1], nodes[elems[i].n2]];
    return seg(X(p.x), Y(p.z), X(q.x), Y(q.z), color, w);
  };
  let s = behind.map((i) => draw(i, '#cbd5e1', 2)).join('') + cut.map((i) => draw(i, GROUP_COLOR[elems[i].group], 2.8)).join('');
  // Purlins as dots where they cross the plane
  const y0 = cut.length ? nodes[elems[cut[0]].n1].y : 0;
  elems.filter((e) => e.group === 'purlin').forEach((e) => {
    const [p, q] = [nodes[e.n1], nodes[e.n2]];
    if (Math.abs(p.y - y0) < 0.05 && Math.abs(p.y - q.y) > 0.05) s += `<circle cx="${f1(X(p.x))}" cy="${f1(Y(p.z) - 4)}" r="2" fill="#475569"/>`;
  });
  const cols = distinct(model.supports.map((c) => c.x));
  const eave = Math.min(...model.supports.map((c) => c.z));
  const yd = Y(b.y0) + 24;
  cols.forEach((x) => (s += seg(X(x), Y(eave) + 3, X(x), yd + 4, PAPER_INK.line, 0.6, '3 2')));
  s += dimChain('x', distinct([b.x0, ...cols, b.x1]), X, yd, PAPER_INK) + dimChain('x', [b.x0, b.x1], X, yd + 18, PAPER_INK);
  s += dimChain('y', [eave, b.y1], Y, X(b.x0) - 16, PAPER_INK);
  const ridge = cut.flatMap((i) => [nodes[elems[i].n1], nodes[elems[i].n2]]).reduce((a, n) => (n.z > a.z ? n : a), nodes[0]);
  s += label(X((ridge.x + b.x1) / 2) + 8, Y((ridge.z + b.y0) / 2) - 10, `${slopeText(inp)}°`, PAPER_INK, 10.5, { bold: true, halo: true, anchor: 'start' });
  return svg(W, H, s, title);
}

export function trussFigure(model: TrussModel, title: string, W = 660, H = 260): string {
  const { nodes, members, inp } = model;
  const b = bounds(nodes.map((n) => n.x), nodes.map((n) => n.z));
  const { X, Y } = fit(b, W, H, { l: 56, r: 26, t: 20, b: 62 });
  const color = { tc: '#e11d48', bc: '#2563eb', vt: '#059669', dg: '#d97706' };
  let s = '';
  members.forEach((m) => {
    const [p, q] = [nodes[m.n1], nodes[m.n2]];
    s += seg(X(p.x), Y(p.z), X(q.x), Y(q.z), color[m.group], m.group === 'tc' || m.group === 'bc' ? 3 : 1.8);
  });
  members.forEach((m) => {
    const [p, q] = [nodes[m.n1], nodes[m.n2]];
    if (members.length <= 70) s += label((X(p.x) + X(q.x)) / 2, (Y(p.z) + Y(q.z)) / 2 + 2.5, m.id, PAPER_INK, 7.5, { halo: true });
  });
  nodes.forEach((n) => (s += `<circle cx="${f1(X(n.x))}" cy="${f1(Y(n.z))}" r="1.8" fill="#0f172a"/>`));
  if (hasSecondary(inp)) secondaryPanels(inp.panels, inp.secondary.every).forEach((i, k) => {
    const [x, y] = [X(nodes[model.topIds[i]].x), Y(nodes[model.topIds[i]].z)];
    s += `<rect x="${f1(x - 3.5)}" y="${f1(y - 3.5)}" width="7" height="7" fill="#9333ea"/>` + label(x, y - 8, secondaryName(k), PAPER_INK, 7.5, { bold: true, halo: true, color: '#9333ea' });
  });
  [model.supLeftId, model.supRightId].forEach((id, i) => {
    const [x, y] = [X(nodes[id].x), Y(nodes[id].z)];
    s += `<path d="M${f1(x)} ${f1(y + 3)}l-7 11h14z" fill="none" stroke="#0f172a" stroke-width="1.3"/>`;
    if (i === 1 && inp.support === 'pin-roller') s += seg(x - 8, y + 17, x + 8, y + 17, '#0f172a', 1.3);
  });
  const panel = distinct(chordPoints(model, 'bot').map((i) => nodes[i].x));
  const yd = Y(b.y0) + 32;
  s += dimChain('x', distinct([b.x0, ...panel, b.x1]), X, yd, PAPER_INK, 8) + dimChain('x', [0, inp.span], X, yd + 18, PAPER_INK);
  s += dimChain('y', [b.y0, b.y1], Y, X(b.x0) - 18, PAPER_INK);
  return svg(W, H, s, title);
}

const PLAN_COLOR: Record<string, string> = { purlin: '#94a3b8', rafter: '#059669', sag: '#475569', xb: '#ea580c', bst: '#0f766e' };

/** Plan of the main trusses with everything that stands between them */
export function trussPlanFigure(model: TrussModel, title: string, W = 660, H = 320): string {
  const { nodes, inp } = model;
  const len = (inp.nBays - 1) * inp.spacing;
  const b = bounds(nodes.map((n) => n.x), [0, len]);
  const { X, Y } = fit(b, W, H, { l: 60, r: 40, t: 22, b: 62 });
  let s = '';
  const drawn = new Set<string>();
  const bars = systemBars(model).filter((p) => PLAN_COLOR[p.group]);
  bars.forEach((p) => {
    const line = seg(X(p.from[0]), Y(p.from[1]), X(p.to[0]), Y(p.to[1]), PLAN_COLOR[p.group], { xb: 1.8, bst: 2.2, rafter: 1.2 }[p.group as string] ?? 0.8);
    if (!drawn.has(line)) s += line;
    drawn.add(line);
  });
  for (let i = 0; i < inp.nBays; i++) s += seg(X(b.x0), Y(i * inp.spacing), X(b.x1), Y(i * inp.spacing), '#e11d48', 2.6) + label(X(b.x1) + 6, Y(i * inp.spacing) + 3, `T${i + 1}`, PAPER_INK, 8, { anchor: 'start', bold: true });
  if (hasSecondary(inp)) secondaryPanels(inp.panels, inp.secondary.every).forEach((i, k) => {
    const x = X(nodes[model.topIds[i]].x);
    s += seg(x, Y(0), x, Y(len), '#9333ea', 2.2) + label(x, Y(len) - 6, secondaryName(k), PAPER_INK, 8, { bold: true, color: '#9333ea' });
  });
  const names: Array<[string, string]> = [['โครงหลัก', '#e11d48'], ...(hasSecondary(inp) ? [['โครงรอง', '#9333ea'] as [string, string]] : []),
    ...([['purlin', 'แป'], ['sag', 'sag rod'], ['rafter', 'จันทัน'], ['xb', 'ค้ำยัน X'], ['bst', 'ท่อนค้ำ']] as const).filter(([g]) => bars.some((p) => p.group === g)).map(([g, n]): [string, string] => [n, PLAN_COLOR[g]])];
  names.forEach(([n, c], i) => (s += seg(60 + i * 88, H - 8, 78 + i * 88, H - 8, c, 2.4) + label(82 + i * 88, H - 5, n, PAPER_INK, 8, { anchor: 'start' })));
  s += dimChain('x', distinct([b.x0, 0, inp.span, b.x1]), X, Y(0) + 24, PAPER_INK, 8) + dimChain('y', Array.from({ length: inp.nBays }, (_, i) => i * inp.spacing), Y, X(b.x0) - 18, PAPER_INK, 8);
  return svg(W, H, s, title);
}

/** N, V and M along one member, side by side */
export function memberDiagrams(points: DiagramPoint[], names: Record<ForceKey, string>, W = 660, H = 108): string {
  const w = W / 3;
  const L = points[points.length - 1].x || 1;
  const panel = (key: ForceKey, k: number): string => {
    const x0 = k * w + 14;
    const pw = w - 28;
    const v = points.map((p) => p[key]);
    const [lo, hi] = [Math.min(0, ...v), Math.max(0, ...v)];
    const range = hi - lo || 1;
    const [top, bot] = [30, H - 24];
    // Moments are drawn on the tension side, so sagging hangs below the line
    const down = key === 'M';
    const Y = (q: number) => (down ? top + ((q - lo) / range) * (bot - top) : bot - ((q - lo) / range) * (bot - top));
    const X = (x: number) => x0 + (x / L) * pw;
    const d = points.map((p) => `L${f1(X(p.x))} ${f1(Y(p[key]))}`).join('');
    let s = label(k * w + w / 2, 11, names[key], PAPER_INK, 9, { bold: true });
    s += `<path d="M${f1(X(0))} ${f1(Y(0))}${d}L${f1(X(L))} ${f1(Y(0))}Z" fill="${FORCE_COLOR[key]}" fill-opacity="0.16" stroke="${FORCE_COLOR[key]}" stroke-width="1.2"/>`;
    s += seg(X(0), Y(0), X(L), Y(0), '#0f172a', 1.2);
    const ends = points.reduce((a, p) => ({ max: p[key] > a.max[key] ? p : a.max, min: p[key] < a.min[key] ? p : a.min }), { max: points[0], min: points[0] });
    [ends.max, ends.min].forEach((p, i) => {
      if ((i === 1 && Math.abs(p[key] - ends.max[key]) < 1e-6 * range) || Math.abs(p[key]) < 0.01 * range) return;
      const y = Y(p[key]);
      const over = down ? p[key] < 0 : p[key] > 0;
      s += label(Math.min(x0 + pw - 14, Math.max(x0 + 14, X(p.x))), over ? y - 3 : y + 9, Math.round(p[key]).toLocaleString('en-US'), PAPER_INK, 8.5, { halo: true, color: FORCE_COLOR[key], bold: true });
    });
    return s + label(k * w + w / 2, H - 2, `L = ${m2(L)} m`, PAPER_INK, 8, { color: '#64748b' });
  };
  return svg(W, H, (['N', 'V', 'M'] as const).map(panel).join(''), Object.values(names).join(', '));
}

export interface FrameBar {
  /** Index in the solver's element list */
  i: number;
  a: [number, number];
  b: [number, number];
  L: number;
}

/** Force diagram drawn on the members themselves: ordinates stand square to each bar in the drawing */
export function frameDiagram(bars: FrameBar[], line: ArrayLike<number>, key: ForceKey, reach: number, ink: Ink, size = 8.5): string {
  const n = 12;
  const sampled = bars.map((b) => Array.from({ length: n + 1 }, (_, k) => forcesAt(line, b.i, (b.L * k) / n)[key]));
  const peak = Math.max(1e-9, ...sampled.flat().map(Math.abs));
  let shapes = '';
  const tags: Array<{ x: number; y: number; v: number }> = [];
  const color = ink.force?.[key] ?? FORCE_COLOR[key];
  bars.forEach((bar, bi) => {
    const [dx, dy] = [bar.b[0] - bar.a[0], bar.b[1] - bar.a[1]];
    const len = Math.hypot(dx, dy);
    if (len < 2) return;
    // Upwards (or to the left) on the drawing for positive N and V; sagging moments on the lower side
    let [nx, ny] = [dy / len, -dx / len];
    if (ny > 1e-6 || (Math.abs(ny) <= 1e-6 && nx > 0)) [nx, ny] = [-nx, -ny];
    const sign = key === 'M' ? -1 : 1;
    const at = (k: number): [number, number] => {
      const h = (sign * sampled[bi][k] * reach) / peak;
      return [bar.a[0] + (dx * k) / n + nx * h, bar.a[1] + (dy * k) / n + ny * h];
    };
    if (sampled[bi].every((v) => Math.abs(v) < 0.01 * peak)) return;
    const pts = sampled[bi].map((_, k) => at(k));
    shapes += `<path d="M${f1(bar.a[0])} ${f1(bar.a[1])}${pts.map(([x, y]) => `L${f1(x)} ${f1(y)}`).join('')}L${f1(bar.b[0])} ${f1(bar.b[1])}Z" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="1"/>`;
    const k = sampled[bi].reduce((w, v, i2) => (Math.abs(v) > Math.abs(sampled[bi][w]) ? i2 : w), 0);
    tags.push({ x: pts[k][0], y: pts[k][1], v: sampled[bi][k] });
  });
  // Largest values first; skip those that would cover one already written
  const placed: typeof tags = [];
  tags.sort((p, q) => Math.abs(q.v) - Math.abs(p.v)).forEach((t) => {
    if (Math.abs(t.v) < 0.04 * peak || placed.some((p) => Math.abs(p.x - t.x) < size * 4.2 && Math.abs(p.y - t.y) < size * 1.3)) return;
    placed.push(t);
    shapes += label(t.x, t.y - 2, Math.round(t.v).toLocaleString('en-US'), ink, size, { halo: true, bold: true, color });
  });
  return shapes;
}

export const TENSION = '#1d4ed8';
export const COMPRESSION = '#be123c';

/** Axial forces of a truss written on the members: ordinates of neighbouring webs would only cover each other */
export function axialMap(bars: FrameBar[], line: ArrayLike<number>, ink: Ink, size = 8): string {
  const v = bars.map((b) => {
    const [p, q] = [forcesAt(line, b.i, 0).N, forcesAt(line, b.i, b.L).N];
    return Math.abs(p) > Math.abs(q) ? p : q;
  });
  const peak = Math.max(1e-9, ...v.map(Math.abs));
  const color = (n: number) => (Math.abs(n) < 0.002 * peak ? ink.line : n > 0 ? ink.axial?.tension ?? TENSION : ink.axial?.compression ?? COMPRESSION);
  return bars.map((b, i) => seg(...b.a, ...b.b, color(v[i]), Number((1 + (4 * Math.abs(v[i])) / peak).toFixed(1)))).join('')
    + bars.map((b, i) => (Math.abs(v[i]) < 0.002 * peak ? '' : label((b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2 + 2.5, Math.round(v[i]).toLocaleString('en-US'), ink, size, { halo: true, bold: true, color: color(v[i]) }))).join('');
}

/** The middle frame of a roof, or one truss, with the diagram of one combination */
export function sectionDiagram(
  geo: { pts: Array<[number, number]>; bars: Array<{ i: number; n1: number; n2: number; L: number }> },
  line: ArrayLike<number>, key: ForceKey, title: string, truss = false, W = 660, H = 190
): string {
  const used = geo.bars.flatMap((b) => [geo.pts[b.n1], geo.pts[b.n2]]);
  if (!used.length) return '';
  const { X, Y } = fit(bounds(used.map((p) => p[0]), used.map((p) => p[1])), W, H, { l: 40, r: 40, t: 44, b: 34 });
  const P = (n: number): [number, number] => [X(geo.pts[n][0]), Y(geo.pts[n][1])];
  const bars = geo.bars.map((b): FrameBar => ({ i: b.i, a: P(b.n1), b: P(b.n2), L: b.L }));
  const s = truss && key === 'N' ? axialMap(bars, line, PAPER_INK)
    : bars.map((b) => seg(...b.a, ...b.b, '#0f172a', 1.8)).join('') + frameDiagram(bars, line, key, 26, PAPER_INK);
  return svg(W, H, label(W / 2, 12, title, PAPER_INK, 9.5, { bold: true }) + s, title);
}

/** Plan and side view of the column-head plate */
export function baseFigure(d: BaseDesign, title: string, W = 660, H = 250): string {
  const g = d.inp;
  const s1 = Math.min(190 / g.colB, 170 / g.colN);
  const [cx, cy] = [170, 118];
  const rect = (x: number, y: number, w: number, h: number, fill: string, stroke = '#0f172a', sw = 1.2) =>
    `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  const mid = (w: number, h: number, fill: string, sw = 1.2) => rect(cx - (w * s1) / 2, cy - (h * s1) / 2, w * s1, h * s1, fill, '#0f172a', sw);
  const sx = g.plateB / 2 - g.boltEdge;
  const sy = g.nBolts === 4 ? g.plateN / 2 - g.boltEdge : 0;
  const rods = g.nBolts === 4 ? [[-sx, -sy], [sx, -sy], [-sx, sy], [sx, sy]] : [[-sx, 0], [sx, 0]];
  let s = mid(g.colB, g.colN, '#e2e8f0') + mid(g.plateB, g.plateN, '#f8fafc', 1.6);
  const [fb, fd, t] = [d.foot.b / 10, d.foot.d / 10, Math.max(0.35, d.foot.t / 10)];
  if (d.foot.type === 'PIPE') s += `<circle cx="${cx}" cy="${cy}" r="${f1((fb * s1) / 2)}" fill="none" stroke="#2563eb" stroke-width="${f1(t * s1)}"/>`;
  else if (d.foot.type === 'H') s += [-1, 1].map((k) => rect(cx - (fb * s1) / 2, cy + (k * (fd - t) * s1) / 2 - (t * s1) / 2, fb * s1, t * s1, '#2563eb', '#1e40af', 0.6)).join('') + rect(cx - (t * s1) / 2, cy - (fd * s1) / 2, t * s1, fd * s1, '#2563eb', '#1e40af', 0.6);
  else s += `<rect x="${f1(cx - ((fb - t) * s1) / 2)}" y="${f1(cy - ((fd - t) * s1) / 2)}" width="${f1((fb - t) * s1)}" height="${f1((fd - t) * s1)}" fill="none" stroke="#2563eb" stroke-width="${f1(t * s1)}"/>`;
  rods.forEach(([x, y]) => (s += `<circle cx="${f1(cx + x * s1)}" cy="${f1(cy + y * s1)}" r="${f1(Math.max(2.5, (g.boltD / 20) * s1))}" fill="#0f172a"/>`));
  const cm = (v: number) => (v * s1) + 0;
  const X = (v: number) => cx + cm(v - g.colB / 2);
  const Y = (v: number) => cy + cm(v - g.colN / 2);
  const chain = (axis: 'x' | 'y', at: number[], to: (v: number) => number, pos: number) => dimChain(axis, at, to, pos, PAPER_INK, 8.5);
  s += chain('x', [(g.colB - g.plateB) / 2, (g.colB + g.plateB) / 2], X, cy + cm(g.colN / 2) + 15) + chain('x', [0, g.colB], X, cy + cm(g.colN / 2) + 30);
  s += chain('y', [(g.colN - g.plateN) / 2, (g.colN + g.plateN) / 2], Y, cx - cm(g.colB / 2) - 10) + chain('y', [0, g.colN], Y, cx - cm(g.colB / 2) - 26);
  // Side view, not to the plan's scale: the rods are much longer than the plate is wide
  const s2 = Math.min(190 / g.colB, 130 / (g.hef + 8));
  const ex = 480;
  const top = 74;
  const px = (v: number) => ex + v * s2;
  s += `<path d="M${f1(px(-g.colB / 2))} ${top}V${H - 14}M${f1(px(g.colB / 2))} ${top}V${H - 14}M${f1(px(-g.colB / 2))} ${top}H${f1(px(g.colB / 2))}" fill="none" stroke="#0f172a" stroke-width="1.3"/>`;
  s += rect(px(-g.colB / 2), top, g.colB * s2, H - 14 - top, '#e2e8f0', 'none', 0);
  s += rect(px(-g.plateB / 2), top - 10, g.plateB * s2, 5, '#334155');
  s += rect(px(-g.plateB / 2), top - 5, g.plateB * s2, 5, '#cbd5e1', '#94a3b8', 0.6);
  s += rect(px(-fb / 2), 20, fb * s2, top - 30, '#dbeafe', '#2563eb');
  [...new Set(rods.map((r) => r[0]))].forEach((x) => {
    s += seg(px(x), top - 20, px(x), top + g.hef * s2, '#0f172a', 2) + rect(px(x) - 5, top - 15, 10, 5, '#0f172a') + rect(px(x) - 5, top + g.hef * s2, 10, 4, '#0f172a');
  });
  s += dimChain('y', [0, g.hef], (v) => top + v * s2, px(g.colB / 2) + 22, PAPER_INK, 8.5);
  const note = (y: number, txt: string) => label(px(g.colB / 2) + 34, y, txt, PAPER_INK, 9, { anchor: 'start' });
  s += note(top - 26, `PL ${g.plateT} mm`) + note(top - 12, `${g.nBolts}-M${g.boltD}`) + note(24, d.foot.name.replace(/\s*\(.*\)$/, ''));
  s += label(px(0), H - 3, `f'c ${g.fc} ksc`, PAPER_INK, 8.5);
  return svg(W, H, s, title);
}
