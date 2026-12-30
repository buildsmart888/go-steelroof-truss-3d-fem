import { describe, expect, it } from 'vitest';
import { runRoof, runTruss } from '../analysis';
import { buildDrawingSheets, type DrawingSheet } from '../drawingSheets';
import { dxfText } from '../dxfWriter';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { DEFAULT_SECONDARY } from '../secondaryTruss';
import { buildSheetsDXF } from '../sheetsDxf';
import { DEFAULT_BRACING, DEFAULT_PURLINS } from '../trussSystem';

const roofRun = runRoof({ ...INITIAL_ROOF, roofType: 'hip', projectName: 'บ้าน <A> & B' });
const trussRun = runTruss({ ...INITIAL_TRUSS, secondary: DEFAULT_SECONDARY, purlins: DEFAULT_PURLINS, bracing: { ...DEFAULT_BRACING, vertical: true } });
const SHEETS: Array<['roof' | 'truss', DrawingSheet[]]> = [
  ['roof', buildDrawingSheets({ mode: 'roof', roofModel: roofRun.model, roofResult: roofRun.result, boq: roofRun.boq })],
  ['truss', buildDrawingSheets({ mode: 'truss', trussModel: trussRun.model, trussResult: trussRun.result, boq: trussRun.boq })],
];
interface Entity {
  type: string;
  layer: string;
  get: (code: number) => string[];
}
function read(dxf: string): Entity[] {
  const l = dxf.split('\n');
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < l.length; i += 2) pairs.push([Number(l[i]), l[i + 1]]);
  const from = pairs.findIndex((p, i) => p[1] === 'SECTION' && pairs[i + 1]?.[1] === 'ENTITIES') + 2;
  const out: Array<{ type: string; data: Array<[number, string]> }> = [];
  pairs.slice(from).forEach(([c, v]) => (c === 0 ? out.push({ type: v, data: [] }) : out[out.length - 1]?.data.push([c, v])));
  return out.map(({ type, data }) => ({ type, layer: data.find((p) => p[0] === 8)?.[1] ?? '', get: (code) => data.filter((p) => p[0] === code).map((p) => p[1]) }));
}
const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;

describe('construction drawings as DXF', () => {
  it.each(SHEETS)('%s: every line, text and circle of every sheet is there, each on its own page', (mode, sheets) => {
    const dxf = buildSheetsDXF(sheets, mode);
    expect(dxf).toMatch(/^[\x20-\x7E\n]*$/);
    expect(dxf).not.toMatch(/NaN|undefined|Infinity/);
    const ents = read(dxf);
    const svg = sheets.map((s) => s.svg).join('');
    const texts = ents.filter((e) => e.type === 'TEXT');
    expect(texts.length).toBeGreaterThanOrEqual(count(svg, /<text[^>]*>[^<]+/g));
    // Long notes come in pieces, with every letter of the printed sheet
    const plain = (s: string) => s.replace(/&(lt|gt|amp|quot|#39);/g, (_, e) => ({ lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'" })[e as string]!).replace(/\s/g, '');
    const back = (s: string) => s.replace(/\\U\+([0-9A-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\^ /g, '^').replace(/\s/g, '');
    expect(texts.map((e) => back(e.get(1)[0])).join('')).toBe([...svg.matchAll(/<text[^>]*>([^<]+)/g)].map((m) => plain(m[1])).join(''));
    expect(ents.filter((e) => e.type === 'CIRCLE')).toHaveLength(count(svg, /<circle[^>]* stroke="#/g));
    expect(ents.filter((e) => e.type === 'LINE').length).toBeGreaterThan(300);
    // Nothing falls outside the A3 pages, laid 40 mm apart
    ents.filter((e) => ['LINE', 'VERTEX', 'TEXT', 'CIRCLE'].includes(e.type)).forEach((e) => {
      [10, 11].flatMap((c) => e.get(c)).map(Number).forEach((x) => {
        const page = Math.floor(x / 460);
        expect(page).toBeLessThan(sheets.length);
        expect(x - page * 460).toBeLessThanOrEqual(420.01);
      });
      [20, 21].flatMap((c) => e.get(c)).map(Number).forEach((y) => {
        expect(y).toBeGreaterThanOrEqual(-0.01);
        expect(y).toBeLessThanOrEqual(297.01);
      });
    });
  });
  it('follows relative paths and draws a slot with round ends', () => {
    const svg = `<svg viewBox="0 0 1512 1069"><path d="M36 36h72v36l-36 0z" stroke="#0f172a"/><rect x="360" y="360" width="72" height="36" rx="18" fill="#ffffff" stroke="#0f172a"/></svg>`;
    const v = read(buildSheetsDXF([{ ...SHEETS[0][1][0], svg }], 'roof')).filter((e) => e.type === 'VERTEX' || e.type === 'LINE');
    const xy = v.flatMap((e) => [[10, 20], [11, 21]].filter(([c]) => e.get(c).length).map(([c, k]) => [Number(e.get(c)[0]), 297 - Number(e.get(k)[0])]));
    const has = (x: number, y: number) => xy.some((q) => Math.hypot(q[0] - x, q[1] - y) < 0.05);
    [[10, 10], [30, 10], [30, 20], [20, 20]].forEach(([x, y]) => expect(has(x, y)).toBe(true));
    // The slot is 20 mm long with ends of 5 mm radius: it reaches its ends at mid-height and has no square corner
    expect([has(100, 105), has(120, 105), has(100, 100)]).toEqual([true, true, false]);
  });
  it('keeps the scale of the drawing: a plan at 1:n measures 1000/n mm per metre', () => {
    const [mode, sheets] = SHEETS[0];
    const i = sheets.findIndex((s) => /^1:\d+$/.test(s.scale) && s.svg.includes('stroke-dasharray="8 3 2 3"'));
    const n = Number(sheets[i].scale.slice(2));
    const grid = read(buildSheetsDXF([sheets[i]], mode)).filter((e) => e.type === 'LINE' && e.layer === 'S_GRID');
    const xs = [...new Set(grid.filter((e) => e.get(10)[0] === e.get(11)[0]).map((e) => Number(e.get(10)[0])))].sort((a, b) => a - b);
    const cols = [...new Set(roofRun.model.supports.map((c) => c.x))].sort((a, b) => a - b);
    expect(xs[xs.length - 1] - xs[0]).toBeCloseTo(((cols[cols.length - 1] - cols[0]) * 1000) / n, 0);
  });
  it('puts each kind of member on the layer it has in the other DXF files', () => {
    const layers = new Set(read(buildSheetsDXF(SHEETS[0][1], 'roof')).map((e) => e.layer));
    ['S_EAVE_BEAM', 'S_RAFTER', 'S_HIP_RAFTER', 'S_PURLIN', 'S_LABELS', 'S_GRID'].forEach((l) => expect(layers).toContain(l));
    const truss = new Set(read(buildSheetsDXF(SHEETS[1][1], 'truss')).map((e) => e.layer));
    ['S_TRUSS_TOP_CHORD', 'S_SUBTRUSS_BOT_CHORD', 'S_BRACING_ROOF', 'S_SAG_ROD'].forEach((l) => expect(truss).toContain(l));
  });
  it('writes the names in Thai and with their own signs', () => {
    expect(buildSheetsDXF(SHEETS[0][1], 'roof')).toContain(dxfText('บ้าน <A> & B'));
  });
  it('turns text and shapes the same way as the drawing', () => {
    const svg = '<svg viewBox="0 0 1512 1069.2"><g transform="translate(36 0)"><text x="0" y="36" text-anchor="middle" font-size="10" fill="#0f172a" transform="rotate(-90 0 36)">A</text><rect x="0" y="0" width="36" height="72" fill="#0f172a" stroke="none"/></g></svg>';
    const ents = read(buildSheetsDXF([{ no: '1', title: '', scale: '', svg }], 'roof'));
    const t = ents.find((e) => e.type === 'TEXT')!;
    expect([10, 20, 50].map((c) => Number(t.get(c)[0]))).toEqual([10, 287, 90]);
    const s = ents.find((e) => e.type === 'SOLID')!;
    expect([10, 11, 12, 13].map((c) => Number(s.get(c)[0]))).toEqual([10, 20, 10, 20]);
    expect([20, 21, 22, 23].map((c) => Number(s.get(c)[0]))).toEqual([297, 297, 277, 277]);
  });
});
