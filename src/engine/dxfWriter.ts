/** Small AutoCAD R12 (AC1009) writer. Units are metres unless asked for millimetres. */

export type XY = [number, number];
export interface DxfLayer {
  name: string;
  /** AutoCAD colour index */
  aci: number;
  ltype?: 'CENTER' | 'DASHED';
}
type Align = 'left' | 'center' | 'right';

/** Longest text value AutoCAD reads from an R12 file */
const MAX_TEXT = 250;

/**
 * Thai and other characters as \U+XXXX. The file stays plain ASCII, so it reads the same on every machine
 * whatever its Windows code page.
 */
export const dxfText = (s: string): string =>
  s.replace(/[\r\n]+/g, ' ').replace(/\^/g, '^ ').replace(/[^\x20-\x7E]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);

/** Breaks a long text at spaces into lines that fit one DXF value and `width` characters */
export function wrapText(s: string, width: number): string[] {
  const fits = (t: string) => t.length <= width && dxfText(t).length <= MAX_TEXT;
  const out: string[] = [];
  let line = '';
  s.trim().split(/\s+/).forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      return;
    }
    if (line) out.push(line);
    line = word;
    while (!fits(line)) {
      let n = Math.min(width, line.length - 1);
      while (n > 1 && !fits(line.slice(0, n))) n--;
      // Thai vowels and tone marks stay with their consonant
      while (n > 1 && /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(line[n])) n--;
      out.push(line.slice(0, n));
      line = line.slice(n);
    }
  });
  if (line) out.push(line);
  return out;
}

const n = (v: number) => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6).replace(/\.?0+$/, (m) => (m.startsWith('.') ? '.0' : ''));

export class DxfWriter {
  private entities: string[] = [];
  private blocks: string[] = [];
  private dims = 0;
  private lo: [number, number, number] = [Infinity, Infinity, Infinity];
  private hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  /** `h` is the normal text height (m), which also sets dimension arrows and the line pattern */
  constructor(private layers: DxfLayer[], readonly h: number, private opt: { units?: 'mm'; textWidth?: number } = {}) {}

  private grow(x: number, y: number, z = 0) {
    [x, y, z].forEach((v, i) => {
      this.lo[i] = Math.min(this.lo[i], v);
      this.hi[i] = Math.max(this.hi[i], v);
    });
  }
  private static join = (pairs: Array<[number, string | number]>) => pairs.map(([c, v]) => `${c}\n${typeof v === 'number' ? ((c >= 60 && c < 80) || (c >= 170 && c < 180) ? String(v) : n(v)) : v}\n`).join('');
  private lineText = (layer: string, a: [number, number, number], b: [number, number, number]) =>
    DxfWriter.join([[0, 'LINE'], [8, layer], [10, a[0]], [20, a[1]], [30, a[2]], [11, b[0]], [21, b[1]], [31, b[2]]]);
  private textText(layer: string, x: number, y: number, s: string, h: number, align: Align, deg: number, to?: XY) {
    const j = to ? 5 : { left: 0, center: 1, right: 2 }[align];
    return DxfWriter.join([
      [0, 'TEXT'], [8, layer], [10, x], [20, y], [30, 0], [40, h], [1, dxfText(s).slice(0, 255)], [50, deg], [7, 'THAI'],
      ...(this.opt.textWidth ? ([[41, this.opt.textWidth]] as Array<[number, number]>) : []),
      ...(j ? ([[72, j], [11, to?.[0] ?? x], [21, to?.[1] ?? y], [31, 0]] as Array<[number, number]>) : []),
    ]);
  }

  line(layer: string, x1: number, y1: number, x2: number, y2: number, z1 = 0, z2 = 0): void {
    this.grow(x1, y1, z1);
    this.grow(x2, y2, z2);
    this.entities.push(this.lineText(layer, [x1, y1, z1], [x2, y2, z2]));
  }
  circle(layer: string, x: number, y: number, r: number, z = 0): void {
    this.grow(x - r, y - r, z);
    this.grow(x + r, y + r, z);
    this.entities.push(DxfWriter.join([[0, 'CIRCLE'], [8, layer], [10, x], [20, y], [30, z], [40, r]]));
  }
  /** Polyline of one width. Thin ones become plain lines, which every program can trim and measure. */
  pline(layer: string, pts: XY[], o: { closed?: boolean; width?: number; bulge?: number } = {}): void {
    if (!o.width && pts.length === 2) return this.line(layer, ...pts[0], ...pts[1]);
    pts.forEach(([x, y]) => this.grow(x, y));
    const w = o.width ?? 0;
    this.entities.push(
      DxfWriter.join([[0, 'POLYLINE'], [8, layer], [66, 1], [10, 0], [20, 0], [30, 0], [70, o.closed ? 1 : 0], [40, w], [41, w]]) +
        pts.map(([x, y]) => DxfWriter.join([[0, 'VERTEX'], [8, layer], [10, x], [20, y], [30, 0], ...(o.bulge ? ([[42, o.bulge]] as Array<[number, number]>) : [])])).join('') +
        DxfWriter.join([[0, 'SEQEND'], [8, layer]])
    );
  }
  /** Filled four-sided area, corners in order around it */
  solid(layer: string, [a, b, c, e]: XY[]): void {
    [a, b, c, e].forEach(([x, y]) => this.grow(x, y));
    const at = (i: number, [x, y]: XY): Array<[number, number]> => [[10 + i, x], [20 + i, y], [30 + i, 0]];
    this.entities.push(DxfWriter.join([[0, 'SOLID'], [8, layer], ...at(0, a), ...at(1, b), ...at(2, e), ...at(3, c)]));
  }
  /** Filled circle: a ring as wide as its radius */
  disc(layer: string, x: number, y: number, r: number): void {
    this.pline(layer, [[x - r / 2, y], [x + r / 2, y]], { closed: true, width: r, bulge: 1 });
  }
  rect(layer: string, x: number, y: number, w: number, h: number): void {
    this.line(layer, x, y, x + w, y);
    this.line(layer, x + w, y, x + w, y + h);
    this.line(layer, x + w, y + h, x, y + h);
    this.line(layer, x, y + h, x, y);
  }
  text(layer: string, x: number, y: number, s: string, o: { h?: number; align?: Align; deg?: number; to?: XY } = {}): void {
    if (!s) return;
    this.grow(x, y);
    this.entities.push(this.textText(layer, x, y, s, o.h ?? this.h, o.align ?? 'left', o.deg ?? 0, o.to));
  }
  /** Text too long for one value, in pieces that each fill their own part of a line `width` long */
  longText(layer: string, x: number, y: number, s: string, width: number, o: { h?: number; align?: Align; deg?: number } = {}): void {
    const size = (t: string) => t.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
    const pieces = wrapText(s, 1000);
    if (pieces.length < 2) return this.text(layer, x, y, s, o);
    const total = pieces.reduce((a, t) => a + size(t) + 1, -1);
    const rad = ((o.deg ?? 0) * Math.PI) / 180;
    const at = (k: number): XY => {
      const v = (k / total - (o.align === 'center' ? 0.5 : o.align === 'right' ? 1 : 0)) * width;
      return [x + v * Math.cos(rad), y + v * Math.sin(rad)];
    };
    let k = 0;
    pieces.forEach((t) => {
      this.text(layer, ...at(k), t, { h: o.h, deg: o.deg, to: at(k + size(t)) });
      k += size(t) + 1;
    });
  }

  /** Real DIMENSION entity between two points, measured along x or y, with its line at `at` */
  dim(axis: 'x' | 'y', a: XY, b: XY, at: number): void {
    const [h, L] = [this.h, 'S_DIM'];
    const value = Math.abs(axis === 'x' ? b[0] - a[0] : b[1] - a[1]);
    if (value < 0.005) return;
    const P = (p: XY, v: number): XY => (axis === 'x' ? [p[0], v] : [v, p[1]]);
    const [p, q] = [P(a, at), P(b, at)];
    const name = `*D${++this.dims}`;
    const z3 = (v: XY): [number, number, number] => [v[0], v[1], 0];
    const out = (s: XY): XY => {
      const from = axis === 'x' ? s[1] : s[0];
      return P(s, at + Math.sign(at - from) * h * 0.6);
    };
    const start = (s: XY): XY => {
      const from = axis === 'x' ? s[1] : s[0];
      return P(s, from + Math.sign(at - from) * Math.min(h * 0.6, Math.abs(at - from)));
    };
    const tick = (s: XY) => this.lineText(L, [s[0] - h * 0.35, s[1] - h * 0.35, 0], [s[0] + h * 0.35, s[1] + h * 0.35, 0]);
    const mid: XY = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const foot: XY = axis === 'x' ? [mid[0], mid[1] + h * 0.35] : [mid[0] - h * 0.35, mid[1]];
    const deg = axis === 'x' ? 0 : 90;
    this.blocks.push(
      DxfWriter.join([[0, 'BLOCK'], [8, '0'], [2, name], [70, 1], [10, 0], [20, 0], [30, 0], [3, name], [1, '']]) +
        this.lineText(L, z3(start(a)), z3(out(a))) + this.lineText(L, z3(start(b)), z3(out(b))) + this.lineText(L, z3(p), z3(q)) + tick(p) + tick(q) +
        this.textText(L, foot[0], foot[1], value.toFixed(2), h * 0.9, 'center', deg) +
        DxfWriter.join([[0, 'ENDBLK'], [8, '0']])
    );
    [out(a), out(b), foot].forEach((v) => this.grow(...v));
    this.entities.push(
      DxfWriter.join([
        [0, 'DIMENSION'], [8, L], [2, name], [10, q[0]], [20, q[1]], [30, 0], [11, foot[0]], [21, foot[1]], [31, 0], [70, 32], [1, ''], [3, 'GO'],
        [13, a[0]], [23, a[1]], [33, 0], [14, b[0]], [24, b[1]], [34, 0], [50, deg],
      ])
    );
  }
  /** Chain of dimensions through `vals`; `from` is where the extension lines start */
  chain(axis: 'x' | 'y', vals: number[], from: number, at: number): void {
    vals.slice(1).forEach((v, i) => this.dim(axis, axis === 'x' ? [vals[i], from] : [from, vals[i]], axis === 'x' ? [v, from] : [from, v], at));
  }

  build(view3d = false): string {
    const J = DxfWriter.join;
    const h = this.h;
    const [lo, hi] = this.entities.length ? [this.lo, this.hi] : [[0, 0, 0], [1, 1, 1]];
    const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const mid = lo.map((v, i) => (v + hi[i]) / 2);
    const head = (v: string, pairs: Array<[number, string | number]>) => J([[9, v], ...pairs]);
    const table = (name: string, rows: string[]) => J([[0, 'TABLE'], [2, name], [70, rows.length]]) + rows.join('') + J([[0, 'ENDTAB']]);
    const ltype = (name: string, desc: string, dash: number[]) =>
      J([[0, 'LTYPE'], [2, name], [70, 0], [3, desc], [72, 65], [73, dash.length], [40, dash.reduce((s, v) => s + Math.abs(v), 0)], ...dash.map((v): [number, number] => [49, v])]);
    const layers = new Map<string, DxfLayer>([{ name: '0', aci: 7 }, ...this.layers, { name: 'S_DIM', aci: 4 }].map((l) => [l.name, l]));
    const height = view3d ? Math.max(...size) * 1.3 : Math.max(size[1], size[0] / 1.7) * 1.1;
    return (
      J([[0, 'SECTION'], [2, 'HEADER']]) +
      head('$ACADVER', [[1, 'AC1009']]) + head('$DWGCODEPAGE', [[3, 'ANSI_874']]) + head('$INSUNITS', [[70, this.opt.units === 'mm' ? 4 : 6]]) +
      head('$EXTMIN', [[10, lo[0]], [20, lo[1]], [30, lo[2]]]) + head('$EXTMAX', [[10, hi[0]], [20, hi[1]], [30, hi[2]]]) +
      head('$LUNITS', [[70, 2]]) + head('$LUPREC', [[70, 2]]) + head('$LTSCALE', [[40, 1]]) + head('$TEXTSTYLE', [[7, 'THAI']]) + head('$DIMSTYLE', [[2, 'GO']]) +
      J([[0, 'ENDSEC'], [0, 'SECTION'], [2, 'TABLES']]) +
      table('VPORT', [
        J([
          [0, 'VPORT'], [2, '*ACTIVE'], [70, 0], [10, 0], [20, 0], [11, 1], [21, 1], [12, view3d ? 0 : mid[0]], [22, view3d ? 0 : mid[1]], [13, 0], [23, 0], [14, 1], [24, 1], [15, 1], [25, 1],
          ...((view3d ? [[16, 1], [26, -1.4], [36, 0.8], [17, mid[0]], [27, mid[1]], [37, mid[2]]] : [[16, 0], [26, 0], [36, 1], [17, 0], [27, 0], [37, 0]]) as Array<[number, number]>),
          [40, height], [41, 1.7], [42, 50], [43, 0], [44, 0], [50, 0], [51, 0], [71, 0], [72, 100], [73, 1], [74, 1], [75, 0], [76, 0], [77, 0], [78, 0],
        ]),
      ]) +
      table('LTYPE', [ltype('CONTINUOUS', 'Solid line', []), ltype('CENTER', '____ _ ____ _', [4 * h, -h, h, -h]), ltype('DASHED', '__ __ __', [2 * h, -h])]) +
      table('LAYER', [...layers.values()].map((l) => J([[0, 'LAYER'], [2, l.name], [70, 0], [62, l.aci], [6, l.ltype ?? 'CONTINUOUS']]))) +
      table('STYLE', ['STANDARD', 'THAI'].map((s) => J([[0, 'STYLE'], [2, s], [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, h], [3, s === 'THAI' ? 'tahoma.ttf' : 'txt'], [4, '']]))) +
      table('DIMSTYLE', [
        J([
          [0, 'DIMSTYLE'], [2, 'GO'], [70, 0], [3, ''], [4, ''], [5, ''], [6, ''], [7, ''], [40, 1], [41, h * 0.7], [42, h * 0.6], [43, h * 3.5], [44, h * 0.6], [45, 0], [46, 0], [47, 0], [48, 0],
          [140, h * 0.9], [141, 0], [142, h * 0.35], [143, 1], [144, 1], [145, 0], [146, 1], [147, h * 0.35],
          [71, 0], [72, 0], [73, 0], [74, 0], [75, 0], [76, 0], [77, 1], [78, 0], [170, 0], [171, 2], [172, 1], [173, 0], [174, 0], [175, 0], [176, 0], [177, 0], [178, 0],
        ]),
      ]) +
      J([[0, 'ENDSEC'], [0, 'SECTION'], [2, 'BLOCKS']]) + this.blocks.join('') +
      J([[0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']]) + this.entities.join('') + J([[0, 'ENDSEC'], [0, 'EOF']])
    );
  }
}
