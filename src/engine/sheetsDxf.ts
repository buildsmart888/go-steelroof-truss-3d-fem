import { SHEET_H, SHEET_W, U, type DrawingSheet } from './drawingSheets';
import { ROOF_LAYER, TRUSS_LAYER } from './dxfExporter';
import { DxfWriter, type DxfLayer, type XY } from './dxfWriter';
import { GROUP_INFO, type SteelGroup } from './steelPieces';

/**
 * The A3 construction drawings as DXF, in millimetres on paper, side by side. They are read from the same SVG that is
 * printed, so a drawing cannot differ from its DXF. The model itself, at real size, is in the 2D and 3D DXF files.
 */

const GAP = 40;
const LAYERS = {
  line: { name: 'S_OUTLINE', aci: 7 },
  thin: { name: 'S_THIN', aci: 8 },
  faint: { name: 'S_BEHIND', aci: 9 },
  grid: { name: 'S_GRID', aci: 8, ltype: 'CENTER' },
  dashed: { name: 'S_DASHED', aci: 8, ltype: 'DASHED' },
  text: { name: 'S_LABELS', aci: 7 },
  mark: { name: 'S_CUT', aci: 1 },
  fill: { name: 'S_FILL', aci: 252 },
} satisfies Record<string, DxfLayer>;
const INK: Record<string, DxfLayer> = { '#0f172a': LAYERS.line, '#334155': LAYERS.line, '#64748b': LAYERS.thin, '#cbd5e1': LAYERS.faint, '#be123c': LAYERS.mark };

/** x' = a·x + c·y + e, y' = b·x + d·y + f, as in SVG */
type Matrix = [number, number, number, number, number, number];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
function transformOf(s = ''): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of s.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = args.trim().split(/[\s,]+/).map(Number);
    if (name === 'translate') m = times(m, [1, 0, 0, 1, v[0], v[1] ?? 0]);
    else if (name === 'rotate') {
      const [r, cx, cy] = [(v[0] * Math.PI) / 180, v[1] ?? 0, v[2] ?? 0];
      const [c, k] = [Math.cos(r), Math.sin(r)];
      m = times(m, [c, k, -k, c, cx - c * cx + k * cy, cy - k * cx - c * cy]);
    } else throw new Error(`SVG transform ${name}`);
  }
  return m;
}
const unescape = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

function pathLines(d: string): Array<{ pts: XY[]; closed: boolean }> {
  const out: Array<{ pts: XY[]; closed: boolean }> = [];
  let at: XY = [0, 0];
  for (const [, cmd, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = args.trim() ? args.trim().split(/[\s,]+/).map(Number) : [];
    const last = out[out.length - 1];
    // Small letters count from the point reached so far
    const near = cmd !== cmd.toUpperCase();
    const to = (x: number | null, y: number | null): XY => (at = [x === null ? at[0] : x + (near ? at[0] : 0), y === null ? at[1] : y + (near ? at[1] : 0)]);
    const kind = cmd.toUpperCase();
    if (kind === 'M') out.push({ pts: [to(v[0], v[1])], closed: false });
    else if (kind === 'L') for (let i = 0; i < v.length; i += 2) last.pts.push(to(v[i], v[i + 1]));
    else if (kind === 'H') last.pts.push(to(v[0], null));
    else if (kind === 'V') last.pts.push(to(null, v[0]));
    else if (kind === 'Z') {
      last.closed = true;
      at = last.pts[0];
    } else throw new Error(`SVG path ${cmd}`);
  }
  return out;
}

export function buildSheetsDXF(sheets: DrawingSheet[], mode: 'roof' | 'truss'): string {
  const groups = mode === 'roof' ? ROOF_LAYER : TRUSS_LAYER;
  const byColor = new Map(Object.entries(groups).map(([g, layer]) => [GROUP_INFO[g as SteelGroup].color, layer as DxfLayer]));
  const d = new DxfWriter([...Object.values(LAYERS), ...Object.values(groups)], 2, { units: 'mm', textWidth: 0.86 });
  const strokeLayer = (color: string, dash?: string) => (dash ? (dash.split(' ').length > 2 ? LAYERS.grid : LAYERS.dashed) : byColor.get(color) ?? INK[color] ?? LAYERS.line).name;

  sheets.forEach((sheet, i) => {
    const page: Matrix = [1 / U, 0, 0, -1 / U, i * (SHEET_W / U + GAP), SHEET_H / U];
    const stack: Array<{ tag: string; m: Matrix }> = [{ tag: '', m: page }];
    for (const [, close, tag, raw, self, text] of sheet.svg.matchAll(/<(\/?)([a-z]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>([^<]*)/g)) {
      if (close) {
        if (stack[stack.length - 1].tag === tag && stack.length > 1) stack.pop();
        continue;
      }
      const at = Object.fromEntries([...raw.matchAll(/([\w:-]+)="([^"]*)"/g)].map((q) => [q[1], q[2]]));
      const num = (k: string) => Number(at[k] ?? 0);
      let m = times(stack[stack.length - 1].m, transformOf(at.transform));
      if (tag === 'svg') {
        if (stack.length > 1) {
          const [x, y, w, h] = at.viewBox.split(/\s+/).map(Number);
          const k = Math.min(num('width') / w, num('height') / h);
          m = times(m, [k, 0, 0, k, num('x') + (num('width') - w * k) / 2 - x * k, num('y') + (num('height') - h * k) / 2 - y * k]);
        }
        stack.push({ tag, m });
        continue;
      }
      if (tag === 'g') {
        if (!self) stack.push({ tag, m });
        continue;
      }
      const P = (x: number, y: number): XY => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const scale = Math.hypot(m[0], m[1]);
      const drawn = at.stroke && at.stroke !== 'none' ? strokeLayer(at.stroke, at['stroke-dasharray']) : '';
      const wide = (at['stroke-width'] ? num('stroke-width') : 1) * scale;
      const poly = (pts: XY[], closed: boolean) => d.pline(drawn, pts, { closed, width: wide >= 0.6 ? wide : 0 });
      // White covers what lies behind it on paper; a DXF of this version has no such thing, so it is left open
      const filled = at.fill && !['none', '#ffffff'].includes(at.fill);
      const fillLayer = filled && INK[at.fill] === LAYERS.line ? LAYERS.line.name : LAYERS.fill.name;
      if (tag === 'line') poly([P(num('x1'), num('y1')), P(num('x2'), num('y2'))], false);
      else if (tag === 'rect') {
        const [x, y, w, h] = [num('x'), num('y'), num('width'), num('height')];
        if (filled) d.solid(fillLayer, [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)]);
        // Corners of a slot or a rounded box, seven points to a quarter
        const e = Math.min(num('rx'), w / 2, h / 2);
        const corner = (cx: number, cy: number, from: number) => (e ? [0, 1, 2, 3, 4, 5, 6] : [0]).map((k) => P(cx + e * Math.cos(from + (k * Math.PI) / 12), cy + e * Math.sin(from + (k * Math.PI) / 12)));
        if (drawn) poly([...corner(x + e, y + e, Math.PI), ...corner(x + w - e, y + e, -Math.PI / 2), ...corner(x + w - e, y + h - e, 0), ...corner(x + e, y + h - e, Math.PI / 2)], true);
      } else if (tag === 'circle') {
        const [x, y] = P(num('cx'), num('cy'));
        if (filled) d.disc(fillLayer, x, y, num('r') * scale);
        if (drawn) d.circle(drawn, x, y, num('r') * scale);
      } else if (tag === 'path') {
        if (drawn) pathLines(at.d).forEach((q) => poly(q.pts.map(([x, y]) => P(x, y)), q.closed));
      } else if (tag === 'text') {
        const [x, y] = P(num('x'), num('y'));
        const layer = at.fill === '#be123c' ? LAYERS.mark : byColor.get(at.fill) ?? LAYERS.text;
        const words = unescape(text);
        const size = Number(at['font-size']) * scale;
        d.longText(layer.name, x, y, words, words.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length * size * 0.48, {
          // A DXF height is that of a capital letter, about 0.72 of the font size
          h: size * 0.72, align: at['text-anchor'] === 'middle' ? 'center' : at['text-anchor'] === 'end' ? 'right' : 'left', deg: (Math.atan2(m[1], m[0]) * 180) / Math.PI,
        });
      } else throw new Error(`SVG <${tag}>`);
    }
  });
  return d.build();
}
