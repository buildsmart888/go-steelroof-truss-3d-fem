import { describe, expect, it } from 'vitest';
import type { RoofInputs, RoofType, TrussType } from '../../types/steel';
import { paginate, type Block, type Size } from '../bookLayout';
import { axialMap, dimChain, distinct, frameDiagram, gridName, PAPER_INK, TENSION } from '../figures';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from '../fem3dSolver';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { buildBook, renderBook, type BookLang } from '../steelReportGenerator';
import { digits } from '../stepWriter';
import { buildTrussModel, exportTrussReactionsV1, solve2DTruss } from '../truss2dSolver';

const roofBook = (over: Partial<RoofInputs>, lang: BookLang = 'th', detailed = true) => {
  const roofModel = buildRoofModel({ ...INITIAL_ROOF, memberOverrides: {}, ...over });
  const roofResult = solve3DFEM(roofModel);
  return buildBook({ mode: 'roof', roofModel, roofResult, exchange: exportRoofReactionsV1(roofModel, roofResult), detailed, lang });
};
const trussBook = (type: TrussType, lang: BookLang = 'th') => {
  const trussModel = buildTrussModel({ ...INITIAL_TRUSS, type });
  const trussResult = solve2DTruss(trussModel);
  return buildBook({ mode: 'truss', trussModel, trussResult, exchange: exportTrussReactionsV1(trussModel, trussResult), detailed: true, lang });
};
const ROOFS: RoofType[] = ['gable', 'hip', 'leanto', 'manila', 'L', 'T'];
const TRUSSES: TrussType[] = ['pratt', 'howe', 'warren', 'fink', 'flat-pratt', 'mono', 'arch', 'scissors'];
const count = (html: string, s: string) => html.split(s).length - 1;

const checkBook = (html: string, pages: number, lang: BookLang) => {
  expect(count(html, '<div class="a4-page">')).toBe(pages);
  expect(html).toContain(lang === 'en' ? `Page 2 / ${pages}` : `หน้า 2 / ${pages}`);
  expect(html).toContain(lang === 'en' ? `Page ${pages} / ${pages}` : `หน้า ${pages} / ${pages}`);
  expect(html).not.toMatch(/NaN|undefined|Infinity|#cc0000/);
  if (lang === 'en') expect(html.match(/[ก-๙]+/)?.[0] ?? '').toBe('');
};
/** Differences between the hand calculation of the total load and the model, as printed (%) */
const handCheck = (html: string) => [...html.matchAll(/FEM\} = [^(]*?\\;\((-?[\d.]+)\\%\)/g)].map((m) => Math.abs(Number(m[1])));

describe('calculation book', () => {
  it.each(ROOFS)('%s roof: complete in both languages, loads agree with the hand check', (roofType) => {
    (['th', 'en'] as const).forEach((lang) => {
      const { html, pages } = renderBook(roofBook({ roofType, projectName: 'P' }, lang));
      checkBook(html, pages, lang);
      const diff = handCheck(html);
      expect(diff).toHaveLength(2);
      expect(Math.max(...diff)).toBeLessThan(1);
      expect(html).toMatch(/<strong>0\.0\d\d%<\/strong> <span class="calc-badge-ok">OK/);
    });
  });
  it.each(TRUSSES)('%s truss: complete in both languages, loads agree with the hand check', (type) => {
    (['th', 'en'] as const).forEach((lang) => {
      const { html, pages } = renderBook(trussBook(type, lang));
      checkBook(html, pages, lang);
      const diff = handCheck(html);
      expect(diff).toHaveLength(2);
      expect(Math.max(...diff)).toBeLessThan(1);
    });
  });
  it('prints the real slope of a single-slope and a flat truss', () => {
    const slope = (type: TrussType) => /L_r\\cos\\theta = \d+ \\times \\cos\(([\d.]+)\^/.exec(renderBook(trussBook(type)).html)?.[1];
    expect(Number(slope('mono'))).toBeCloseTo((Math.atan(INITIAL_TRUSS.rise / INITIAL_TRUSS.span) * 180) / Math.PI, 0);
    expect(Number(slope('flat-pratt'))).toBeLessThan(5);
  });
  it('the contents point to the page that holds each chapter', () => {
    const { html } = renderBook(roofBook({}));
    const pages = html.split('<div class="a4-page">').slice(1);
    const entries = [...pages[1].matchAll(/<li class="l1"><span>(.*?)<\/span><span class="dots"><\/span><span>(\d+)<\/span>/g)];
    expect(entries).toHaveLength(10);
    entries.forEach(([, text, page]) => expect(pages[Number(page) - 1]).toContain(`<div class="a4-sec-title">${text}</div>`));
  });
  it('states which end of a truss may slide', () => {
    const trussModel = buildTrussModel({ ...INITIAL_TRUSS, support: 'pin-roller' });
    const { supports } = exportTrussReactionsV1(trussModel, solve2DTruss(trussModel));
    expect(supports.slice(0, 2).map((s) => s.restraint)).toEqual(['pin', 'rollerX']);
  });
  it('prints solver round-off as zero', () => {
    expect(digits(1.4e-11)).toBe('0');
    expect(digits(-2e-15)).toBe('0');
    expect(digits(0.00012)).toBe('1.2000\\times10^{-4}');
  });
});

describe('page breaks', () => {
  const block = (html: string, keep = false): Block => ({ kind: 'html', html, est: 0, keep });
  const h = (v: number): Size => ({ h: v });
  it('moves a heading along with what it introduces', () => {
    const { pages } = paginate([block('a'), block('H', true), block('b')], [h(70), h(10), h(40)], 100);
    expect(pages).toEqual(['a', 'Hb']);
  });
  it('divides a table, repeats its head and never leaves one row alone', () => {
    const rows = Array.from({ length: 10 }, (_, i) => `<tr><td>r${i}.</td></tr>`);
    const table: Block = { kind: 'table', cols: [100], head: '<tr><th>H</th></tr>', rows, estRow: 10 };
    const { pages } = paginate([table], [{ h: 0, head: 10, rows: rows.map(() => 10) }], 108);
    expect(pages).toHaveLength(2);
    expect(pages.every((p) => p.includes('<th>H</th>'))).toBe(true);
    expect(pages.map((p) => count(p, '<td>'))).toEqual([8, 2]);
    rows.forEach((r) => expect(count(pages.join(''), r)).toBe(1));
  });
  it('never fills a page beyond its room', () => {
    const sizes = Array.from({ length: 60 }, (_, i) => h(7 + ((i * 13) % 31)));
    const { pages } = paginate(sizes.map((_, i) => block(`<${i}>`, i % 5 === 0)), sizes, 100);
    pages.forEach((p) => expect([...p.matchAll(/<(\d+)>/g)].reduce((s, m) => s + sizes[Number(m[1])].h, 0)).toBeLessThanOrEqual(100));
    expect(pages.join('').match(/<\d+>/g)).toHaveLength(60);
  });
});

describe('drawings', () => {
  it('names grid lines and labels every distance', () => {
    expect([gridName('x', 0), gridName('y', 0), gridName('y', 27)]).toEqual(['1', 'A', 'AB']);
    expect(distinct([4, 0, 0.01, 8, 4])).toEqual([0, 4, 8]);
    const s = dimChain('x', [0, 4, 12], (v) => v * 20, 10, PAPER_INK);
    expect(s).toContain('4.00');
    expect(s).toContain('8.00');
  });
  it('draws sagging moments below the member and tension in its own colour', () => {
    const bars = [{ i: 0, a: [0, 0] as [number, number], b: [100, 0] as [number, number], L: 2 }];
    // Simple beam: V = 100 kgf at the start, w = 100 kgf/m, N = 50 kgf tension
    const line = [50, 0, 100, -100, 0];
    const low = Math.max(...[...frameDiagram(bars, line, 'M', 20, PAPER_INK).matchAll(/L[\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1])));
    expect(low).toBeCloseTo(20, 0);
    expect(axialMap(bars, line, PAPER_INK)).toContain(TENSION);
  });
});
