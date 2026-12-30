import { chordPoints } from './truss2dSolver';
import type { RoofAnalysisResult, RoofMemberGroup, SecondaryGroup, SteelSection, SystemGroup, TrussAnalysisResult, TrussMemberGroup, TrussModel } from '../types/steel';
import { DxfWriter, wrapText, type DxfLayer } from './dxfWriter';
import type { RoofModel } from './fem3dSolver';
import { slopeOf, slopeText } from './roofPlanes';
import { distinct, gridName, middleFrame, roofSectionElems } from './figures';
import { roofRuns, secondaryRuns, systemRuns, trussRuns, type Run } from './memberRuns';
import { systemBars } from './trussSystem';

export const ROOF_LAYER: Record<RoofMemberGroup, DxfLayer> = {
  eave: { name: 'S_EAVE_BEAM', aci: 5 },
  rafter: { name: 'S_RAFTER', aci: 3 },
  king: { name: 'S_KING_POST', aci: 2 },
  ridge: { name: 'S_RIDGE_BEAM', aci: 6 },
  bridge: { name: 'S_RAFTER_BEAM', aci: 30 },
  hip: { name: 'S_HIP_RAFTER', aci: 1 },
  valley: { name: 'S_VALLEY_RAFTER', aci: 4 },
  purlin: { name: 'S_PURLIN', aci: 8 },
  strut: { name: 'S_WEB_STRUT', aci: 6 },
};
export const TRUSS_LAYER: Record<TrussMemberGroup | SecondaryGroup | SystemGroup, DxfLayer> = {
  tc: { name: 'S_TRUSS_TOP_CHORD', aci: 5 },
  bc: { name: 'S_TRUSS_BOT_CHORD', aci: 3 },
  vt: { name: 'S_TRUSS_VERTICAL', aci: 2 },
  dg: { name: 'S_TRUSS_DIAGONAL', aci: 1 },
  stc: { name: 'S_SUBTRUSS_TOP_CHORD', aci: 6 },
  sbc: { name: 'S_SUBTRUSS_BOT_CHORD', aci: 4 },
  svt: { name: 'S_SUBTRUSS_VERTICAL', aci: 52 },
  sdg: { name: 'S_SUBTRUSS_DIAGONAL', aci: 32 },
  purlin: { name: 'S_PURLIN', aci: 8 },
  rafter: { name: 'S_RAFTER', aci: 3 },
  sag: { name: 'S_SAG_ROD', aci: 9 },
  xb: { name: 'S_BRACING_ROOF', aci: 30 },
  xv: { name: 'S_BRACING_UPRIGHT', aci: 220 },
  bst: { name: 'S_BRACING_STRUT', aci: 134 },
  btie: { name: 'S_BOTTOM_TIE', aci: 164 },
};
const COMMON: DxfLayer[] = [
  { name: 'S_LABELS', aci: 7 },
  { name: 'S_SUPPORTS', aci: 1 },
  { name: 'S_TITLE', aci: 7 },
  { name: 'S_TABLE', aci: 7 },
  { name: 'S_GRID', aci: 8, ltype: 'CENTER' },
  { name: 'S_GRID_BUBBLE', aci: 8 },
  { name: 'S_BEHIND', aci: 9, ltype: 'DASHED' },
];

type Group = RoofMemberGroup | TrussMemberGroup | SecondaryGroup | SystemGroup;
const NAME: Record<Group, string> = {
  eave: 'อเส/คานรัด', rafter: 'จันทัน', king: 'ดั้ง', ridge: 'อกไก่', bridge: 'สะพานรับจันทัน', hip: 'ตะเฆ้สัน', valley: 'ตะเฆ้ราง', purlin: 'แป', strut: 'ค้ำยัน',
  tc: 'คอร์ดบน', bc: 'คอร์ดล่าง', vt: 'ท่อนตั้ง', dg: 'ท่อนทแยง',
  stc: 'คอร์ดบนโครงรอง', sbc: 'คอร์ดล่างโครงรอง', svt: 'ท่อนตั้งโครงรอง', sdg: 'ท่อนทแยงโครงรอง',
  sag: 'sag rod', xb: 'ค้ำยัน X หลังคา', xv: 'ค้ำยัน X แนวดิ่ง', bst: 'ท่อนค้ำ', btie: 'เหล็กยึดคอร์ดล่าง',
};
const ORDER: Group[] = ['eave', 'king', 'ridge', 'bridge', 'hip', 'valley', 'rafter', 'purlin', 'strut', 'tc', 'bc', 'vt', 'dg', 'stc', 'sbc', 'svt', 'sdg', 'bst', 'btie', 'xb', 'xv', 'sag'];

const kg = (v: number) => Math.round(v).toLocaleString('en-US');
const runLength = (r: Run) => r.stations[r.stations.length - 1];

/** Angle of a text along a line that reads from left to right or upwards */
function along(dx: number, dy: number): number {
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return deg > 90.01 ? deg - 180 : deg <= -89.99 ? deg + 180 : deg;
}
/** Text written beside the middle of a line, on its upper or left side unless `side` is −1 */
function besideLine(d: DxfWriter, a: [number, number], b: [number, number], text: string, h: number, side = 1): void {
  const deg = along(b[0] - a[0], b[1] - a[1]);
  const [nx, ny] = [-Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
  const off = side > 0 ? h * 0.5 : -h * 1.5;
  d.text('S_LABELS', (a[0] + b[0]) / 2 + nx * off, (a[1] + b[1]) / 2 + ny * off, text, { h, align: 'center', deg });
}

/** Table of sections, top left corner at x, y. Returns the height used. */
function sectionTable(d: DxfWriter, x: number, y: number, runs: Run[], copies: number): number {
  const rows = new Map<string, { group: Group; sec: SteelSection; count: number; length: number }>();
  runs.forEach((r) => {
    const key = `${r.bar.group}|${r.bar.sec.id}`;
    const row = rows.get(key) ?? { group: r.bar.group as Group, sec: r.bar.sec, count: 0, length: 0 };
    row.count += copies;
    row.length += runLength(r) * copies;
    rows.set(key, row);
  });
  const list = [...rows.values()].sort((p, q) => ORDER.indexOf(p.group) - ORDER.indexOf(q.group));
  const h = d.h;
  const widths = [8, 24, 6, 9, 10].map((w) => w * h);
  const total = widths.reduce((s, w) => s + w, 0);
  const step = 2 * h;
  const line = (at: number, cells: string[]) => {
    let cx = x;
    cells.forEach((c, i) => {
      const right = i > 1;
      d.text('S_TABLE', right ? cx + widths[i] - 0.5 * h : cx + 0.5 * h, at - 1.45 * h, c, { h: 0.9 * h, align: right ? 'right' : 'left' });
      cx += widths[i];
    });
    d.line('S_TABLE', x, at - step, x + total, at - step);
  };
  d.text('S_TITLE', x, y + 0.7 * h, 'รายการหน้าตัดเหล็ก', { h: 1.3 * h });
  d.line('S_TABLE', x, y, x + total, y);
  line(y, ['ชิ้นส่วน', 'หน้าตัด', 'จำนวน', 'ยาวรวม ม.', 'น้ำหนัก กก.']);
  list.forEach((r, i) => line(y - (i + 1) * step, [NAME[r.group], r.sec.name, String(r.count), r.length.toFixed(2), kg(r.length * r.sec.w)]));
  const sum = list.reduce((s, r) => s + r.length * r.sec.w, 0);
  line(y - (list.length + 1) * step, ['รวม', '', '', '', kg(sum)]);
  const height = (list.length + 2) * step;
  let cx = x;
  [0, ...widths].forEach((w) => {
    cx += w;
    d.line('S_TABLE', cx, y, cx, y - height);
  });
  return height;
}

/** Drawing title with the project name and notes under it. Returns the y below the last line. */
function titleBlock(d: DxfWriter, x: number, y: number, title: string, notes: string[]): number {
  d.text('S_TITLE', x, y, title, { h: 1.6 * d.h });
  let at = y - 2 * d.h;
  notes.flatMap((s) => wrapText(s, 70)).forEach((s) => {
    d.text('S_TITLE', x, at, s);
    at -= 1.7 * d.h;
  });
  return at;
}

const span = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];
/** Text height that prints at about 2.5 mm when the drawing fills an A3 sheet */
const textHeight = (w: number, h: number) => Math.min(0.5, Math.max(0.08, Math.max(w / 1.4, h) / 75));

/** 3D wireframe, one line for each whole member */
function wireframe(d: DxfWriter, runs: Run[], layer: (g: string) => string, pt: (n: number) => [number, number, number]): void {
  runs.forEach((r) => {
    const [a, b] = [pt(r.nodes[0]), pt(r.nodes[r.nodes.length - 1])];
    d.line(layer(r.bar.group), a[0], a[1], b[0], b[1], a[2], b[2]);
  });
}

/** Roof plan with column grid, dimensions, section sizes, the middle frame and a table of sections, or a 3D wireframe */
export function buildRoofDXF(model: RoofModel, result: RoofAnalysisResult, is3D = false): string {
  const { nodes, supports, inp, elems } = model;
  const { x: ox, y: oy, z: oz = 0 } = inp.planOrigin ?? { x: 0, y: 0 };
  const X = (v: number) => v + ox;
  const Y = (v: number) => v + oy;
  const [x0, x1] = span(nodes.map((n) => X(n.x)));
  const [y0, y1] = span(nodes.map((n) => Y(n.y)));
  const layer = (g: string) => ROOF_LAYER[g as RoofMemberGroup].name;
  const d = new DxfWriter([...Object.values(ROOF_LAYER), ...COMMON], textHeight(x1 - x0, y1 - y0));
  const h = d.h;
  const runs = roofRuns(model, result);
  if (is3D) {
    wireframe(d, runs, layer, (i) => [X(nodes[i].x), Y(nodes[i].y), nodes[i].z + oz]);
    supports.forEach((s) => d.circle('S_SUPPORTS', X(s.x), Y(s.y), 0.15, s.z + oz));
    return d.build(true);
  }

  const mid: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const labelled = new Set<string>();
  // The longest member of each size carries the label for rafters, purlins and struts; the others are labelled one by one
  [...runs].sort((p, q) => runLength(q) - runLength(p)).forEach((r) => {
    const [p, q] = [nodes[r.nodes[0]], nodes[r.nodes[r.nodes.length - 1]]];
    const [a, b]: [number, number][] = [[X(p.x), Y(p.y)], [X(q.x), Y(q.y)]];
    const { group, sec, id } = r.bar;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02) {
      d.circle(layer(group), a[0], a[1], 0.07); // a post seen from above
      return;
    }
    d.line(layer(group), a[0], a[1], b[0], b[1]);
    const many = group === 'rafter' || group === 'purlin' || group === 'strut';
    const key = `${group}|${sec.id}`;
    if (many && labelled.has(key)) return;
    labelled.add(key);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const text = many ? `${NAME[group]} ${sec.id}` : `${id} ${sec.id}`;
    const size = Math.min(0.9 * h, Math.max(0.5 * h, (0.95 * length) / (0.62 * text.length)));
    // Labels of the outer beams go outside the plan
    const deg = (along(b[0] - a[0], b[1] - a[1]) * Math.PI) / 180;
    const outward = -Math.sin(deg) * ((a[0] + b[0]) / 2 - mid[0]) + Math.cos(deg) * ((a[1] + b[1]) / 2 - mid[1]);
    besideLine(d, a, b, text, size, group === 'eave' && outward < -0.1 ? -1 : 1);
  });

  // Column grid with bubbles, spacing next to them, overall sizes with the eaves on the other sides
  const xs = distinct(supports.map((s) => X(s.x)));
  const ys = distinct(supports.map((s) => Y(s.y)));
  const r = 1.4 * h;
  const [top, left] = [y1 + 9 * h, x0 - 9 * h];
  xs.forEach((x, i) => {
    d.line('S_GRID', x, y0 - 1.5 * h, x, top);
    d.circle('S_GRID_BUBBLE', x, top + r, r);
    d.text('S_GRID_BUBBLE', x, top + r - 0.6 * h, gridName('x', i), { h: 1.2 * h, align: 'center' });
  });
  ys.forEach((y, i) => {
    d.line('S_GRID', left, y, x1 + 1.5 * h, y);
    d.circle('S_GRID_BUBBLE', left - r, y, r);
    d.text('S_GRID_BUBBLE', left - r, y - 0.6 * h, gridName('y', i), { h: 1.2 * h, align: 'center' });
  });
  d.chain('x', xs, y1 + h, y1 + 3.5 * h);
  if (xs.length > 2) d.dim('x', [xs[0], y1 + h], [xs[xs.length - 1], y1 + h], y1 + 6 * h);
  d.chain('y', ys, x0 - h, x0 - 3.5 * h);
  if (ys.length > 2) d.dim('y', [x0 - h, ys[0]], [x0 - h, ys[ys.length - 1]], x0 - 6 * h);
  d.chain('x', distinct([x0, xs[0], xs[xs.length - 1], x1]), y0 - 2 * h, y0 - 4.5 * h);
  d.dim('x', [x0, y0 - 2 * h], [x1, y0 - 2 * h], y0 - 7 * h);
  d.chain('y', distinct([y0, ys[0], ys[ys.length - 1], y1]), x1 + 2 * h, x1 + 4.5 * h);
  d.dim('y', [x1 + 2 * h, y0], [x1 + 2 * h, y1], x1 + 7 * h);

  supports.forEach((s) => {
    const [x, y] = [X(s.x), Y(s.y)];
    d.rect('S_SUPPORTS', x - 0.1, y - 0.1, 0.2, 0.2);
    d.text('S_SUPPORTS', x + 0.15, y + 0.12, s.label || s.id, { h: 0.9 * h });
    d.text('S_SUPPORTS', x + 0.15, y - 0.12 - 0.7 * h, `Rz=${kg(result.reactionsByCase['SLS']?.[s.id]?.Rz ?? 0)} kg`, { h: 0.7 * h });
  });
  titleBlock(d, x0, y0 - 11 * h, 'แปลนโครงหลังคาเหล็ก', [
    `โครงการ: ${inp.projectName || '-'}`,
    `หน่วยเมตร · เหล็ก ${inp.steelGrade} · ${inp.method} · ความชัน ${slopeText(inp)} องศา`,
    `จันทัน @${inp.rafSp.toFixed(2)} ม.${inp.enablePurlin ? ` · แป @${inp.purSp.toFixed(2)} ม. ตามแนวลาด` : ''}`,
    'Rz คือแรงลงหัวเสาจากน้ำหนักใช้งาน (กก.)',
  ]);

  // Middle frame to the right of the plan, on the same scale
  const right = x1 + 14 * h;
  const cut = roofSectionElems(model);
  let below = y1;
  if (cut.length) {
    const zs = span(nodes.map((n) => n.z));
    const eave = Math.min(...supports.map((s) => s.z));
    const sx = (v: number) => X(v) - x0 + right;
    const sz = (v: number) => v - zs[1] + y1;
    const draw = (i: number, name: string) => {
      const [p, q] = [nodes[elems[i].n1], nodes[elems[i].n2]];
      if (Math.hypot(p.x - q.x, p.z - q.z) > 0.02) d.line(name, sx(p.x), sz(p.z), sx(q.x), sz(q.z));
    };
    const shown = new Set(cut);
    elems.forEach((e, i) => {
      if (!shown.has(i) && (e.group === 'king' || (e.group === 'eave' && Math.abs(nodes[e.n1].y - nodes[e.n2].y) < 0.01))) draw(i, 'S_BEHIND');
    });
    cut.forEach((i) => draw(i, layer(elems[i].group)));
    const at = nodes[elems[cut[0]].n1].y;
    elems.filter((e) => e.group === 'purlin').forEach((e) => {
      const [p, q] = [nodes[e.n1], nodes[e.n2]];
      if (Math.abs(p.y - at) < 0.05 && Math.abs(p.y - q.y) > 0.05) d.circle(ROOF_LAYER.purlin.name, sx(p.x), sz(p.z) + 0.07, 0.05);
    });
    const base = sz(zs[0]) - 2 * h;
    const cols = distinct(supports.map((s) => s.x));
    const ends = span(nodes.map((n) => n.x));
    d.chain('x', distinct([ends[0], ...cols, ends[1]]).map(sx), base, base - 2.5 * h);
    d.dim('x', [sx(ends[0]), base], [sx(ends[1]), base], base - 5 * h);
    d.dim('y', [sx(ends[0]) - h, sz(eave)], [sx(ends[0]) - h, sz(zs[1])], sx(ends[0]) - 3.5 * h);
    // Slope written halfway up the frame
    const half = (zs[0] + zs[1]) / 2;
    const slope = cut.map((i) => [nodes[elems[i].n1], nodes[elems[i].n2]]).filter(([p, q]) => Math.abs(p.z - q.z) > 0.02 && Math.abs(p.x - q.x) > 0.02)
      .sort(([p, q], [s, t]) => Math.abs((p.z + q.z) / 2 - half) - Math.abs((s.z + t.z) / 2 - half))[0];
    if (slope) besideLine(d, [sx(slope[0].x), sz(slope[0].z)], [sx(slope[1].x), sz(slope[1].z)], `${slopeOf(slope[1].x - slope[0].x, slope[1].z - slope[0].z)}%%d`, h, -1);
    below = titleBlock(d, sx(ends[0]), base - 8.5 * h, 'รูปตัดโครงกลางหลังคา', [`ที่ระยะ ${middleFrame(model).toFixed(2)} ม. จากแนวเสา A`]);
  }
  sectionTable(d, right, below - 3 * h, runs, 1);
  return d.build();
}

/** Truss elevation with dimensions, member sizes and a table of sections, or a 3D wireframe of all bays */
export function buildTrussDXF(model: TrussModel, result: TrussAnalysisResult, is3D = false): string {
  const { nodes, inp } = model;
  const [x0, x1] = span(nodes.map((n) => n.x));
  const [z0, z1] = span(nodes.map((n) => n.z));
  const layer = (g: string) => TRUSS_LAYER[g as keyof typeof TRUSS_LAYER].name;
  const d = new DxfWriter([...Object.values(TRUSS_LAYER), ...COMMON], textHeight(x1 - x0, z1 - z0) * 0.8);
  const h = d.h;
  const runs = trussRuns(model, result);
  const [L, R] = [nodes[model.supLeftId], nodes[model.supRightId]];
  const sub = result.secondary;
  const subRuns = sub ? secondaryRuns(sub) : [];
  const bars = result.system ? systemBars(model) : [];
  if (is3D) {
    for (let b = 0; b < inp.nBays; b++) {
      wireframe(d, runs, layer, (i) => [nodes[i].x, b * inp.spacing, nodes[i].z]);
      [L, R].forEach((s) => d.circle('S_SUPPORTS', s.x, b * inp.spacing, 0.15, s.z));
    }
    sub?.lines.forEach((line) => {
      const pts = sub.model.nodes;
      const drop = line.z - Math.max(...pts.map((n) => n.z));
      for (let b = 0; b < inp.nBays - 1; b++) wireframe(d, subRuns, layer, (i) => [line.x, b * inp.spacing + pts[i].x, drop + pts[i].z]);
    });
    bars.forEach((b) => d.line(layer(b.group), b.from[0], b.from[1], b.to[0], b.to[1], b.from[2], b.to[2]));
    return d.build(true);
  }

  runs.forEach((r) => {
    const [p, q] = [nodes[r.nodes[0]], nodes[r.nodes[r.nodes.length - 1]]];
    d.line(layer(r.bar.group), p.x, p.z, q.x, q.z);
  });
  // Every member keeps its mark from the calculation book; sizes are in the table and on one member of each size
  const sized = new Set<string>();
  [...result.memberResults].sort((p, q) => q.L - p.L).forEach((m) => {
    const [p, q] = [nodes[m.n1], nodes[m.n2]];
    const key = `${m.group}|${m.secId}`;
    const full = `${m.id} ${m.secId}`;
    const first = !sized.has(key) && 0.62 * h * 0.8 * full.length < m.L;
    if (first) sized.add(key);
    besideLine(d, [p.x, p.z], [q.x, q.z], first ? full : m.id, 0.8 * h, m.group === 'bc' ? -1 : 1);
  });
  const sls = result.reactByCase['SLS'];
  ([[L, sls.left, 'RL'], [R, sls.right, 'RR']] as const).forEach(([s, f, name], i) => {
    d.line('S_SUPPORTS', s.x, s.z, s.x - h, s.z - 1.6 * h);
    d.line('S_SUPPORTS', s.x, s.z, s.x + h, s.z - 1.6 * h);
    d.line('S_SUPPORTS', s.x - h, s.z - 1.6 * h, s.x + h, s.z - 1.6 * h);
    if (i === 1 && inp.support === 'pin-roller') d.line('S_SUPPORTS', s.x - h, s.z - 2 * h, s.x + h, s.z - 2 * h);
    d.text('S_SUPPORTS', s.x + (i ? 1.4 : -1.4) * h, s.z - 2 * h, `${name}=${kg(f.Rz)} kg`, { h: 0.9 * h, align: i ? 'left' : 'right' });
  });
  const base = z0 - 3 * h;
  const panels = distinct(chordPoints(model, 'bot').map((i) => nodes[i].x));
  d.chain('x', distinct([x0, ...panels, x1]), base, base - 2.5 * h);
  d.dim('x', [L.x, base], [R.x, base], base - 5 * h);
  d.dim('y', [x0 - h, L.z], [x0 - h, z1], x0 - 3.5 * h);
  if (L.z - z0 > 0.02) d.dim('y', [x0 - h, z0], [x0 - h, L.z], x0 - 3.5 * h);
  const below = titleBlock(d, x0, base - 9 * h, `โครงถักเหล็ก ${inp.type.toUpperCase()}`, [
    `โครงการ: ${inp.projectName || '-'}`,
    `หน่วยเมตร · เหล็ก ${inp.steelGrade} · ${inp.method}`,
    `จำนวน ${inp.nBays} ชุด ห่างกัน ${inp.spacing.toFixed(2)} ม. · หนัก ${kg(result.weightOne)} กก. ต่อชุด`,
    'RL, RR คือแรงลงหัวเสาจากน้ำหนักใช้งาน (กก.)',
  ]);
  sectionTable(d, x0, below - 3 * h, runs, 1);

  if (sub) {
    // Beside the main truss, or its table when that is wider
    const ox = Math.max(x1 + 14 * h, x0 + 66 * h);
    const pts = sub.model.nodes.map((n) => ({ x: ox + n.x, z: z0 + n.z }));
    const [w, top] = [sub.model.inp.span, Math.max(...pts.map((p) => p.z))];
    subRuns.forEach((r) => {
      const [p, q] = [pts[r.nodes[0]], pts[r.nodes[r.nodes.length - 1]]];
      d.line(layer(r.bar.group), p.x, p.z, q.x, q.z);
    });
    sub.model.members.forEach((m) => {
      const [p, q] = [pts[m.n1], pts[m.n2]];
      besideLine(d, [p.x, p.z], [q.x, q.z], m.id, 0.55 * h, m.group === 'bc' ? -1 : 1);
    });
    d.chain('x', distinct(sub.model.botIds.map((i) => pts[i].x)), base, base - 2.5 * h);
    d.dim('x', [ox, base], [ox + w, base], base - 5 * h);
    d.dim('y', [ox - h, z0], [ox - h, top], ox - 3.5 * h);
    const at = sub.lines.map((l) => l.x.toFixed(2)).join(', ');
    const under = titleBlock(d, ox, base - 9 * h, `โครงถักรอง ${sub.model.inp.type.toUpperCase()}`, [
      `จำนวน ${sub.count} ชุด (${sub.lines.length} แนว) วางที่ X = ${at} ม. จากหัวเสาซ้าย`,
      `คอร์ดบนอยู่ระดับคอร์ดบนโครงหลัก · หนัก ${kg(sub.lines[0].result.weightOne)} กก. ต่อชุด`,
    ]);
    sectionTable(d, ox, under - 3 * h, subRuns, 1);
  }
  if (result.system) {
    // Framing plan above the elevation, in line with it
    const y0 = z1 + 14 * h;
    const len = (inp.nBays - 1) * inp.spacing;
    for (let b = 0; b < inp.nBays; b++) {
      d.line(layer('tc'), x0, y0 + b * inp.spacing, x1, y0 + b * inp.spacing);
      d.text('S_LABELS', x1 + h, y0 + b * inp.spacing - 0.4 * h, `T${b + 1}`);
    }
    sub?.lines.forEach((l, i) => {
      d.line(layer('stc'), l.x, y0, l.x, y0 + len);
      d.text('S_LABELS', l.x, y0 + len + 0.6 * h, `ST${i + 1}`, { align: 'center' });
    });
    const drawn = new Set<string>();
    bars.forEach((b) => {
      const key = [b.group, ...[b.from[0], b.from[1], b.to[0], b.to[1]].map((v) => v.toFixed(3))].join();
      if (drawn.has(key) || b.group === 'btie' || b.group === 'xv') return;
      drawn.add(key);
      d.line(layer(b.group), b.from[0], y0 + b.from[1], b.to[0], y0 + b.to[1]);
    });
    d.chain('y', Array.from({ length: inp.nBays }, (_, i) => y0 + i * inp.spacing), x0 - h, x0 - 3.5 * h);
    d.dim('x', [x0, y0], [x1, y0], y0 - 3 * h);
    const tableX = Math.max(x1 + 14 * h, x0 + 66 * h);
    const under = titleBlock(d, tableX, y0 + len, 'ผังแป sag rod และค้ำยัน X', result.system.items.map((i) => `${NAME[i.group]}: ${i.sec.name} จำนวน ${i.parts.reduce((s, p) => s + p.count, 0)} ท่อน`));
    sectionTable(d, tableX, under - 3 * h, systemRuns(result.system).flatMap(({ run, copies }) => Array<Run>(copies).fill(run)), 1);
  }
  return d.build();
}
