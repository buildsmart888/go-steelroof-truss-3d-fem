import { esc } from './html';

/** Splits the calculation book into A4 pages, so the page numbers and the contents are those of the printed paper. */

export interface HtmlBlock {
  kind: 'html';
  html: string;
  /** Rough height (px) for when nothing can be measured, i.e. outside a browser */
  est: number;
  /** Never leave this block at the foot of a page without the next one */
  keep?: boolean;
  /** Entry in the table of contents: level 1 for a chapter, 2 for a part of it */
  toc?: { level: 1 | 2; text: string };
}
export interface TableBlock {
  kind: 'table';
  cls?: string;
  /** Column widths (%), fixed so that every part of a divided table lines up */
  cols: number[];
  head?: string;
  rows: string[];
  estRow: number;
}
export type Block = HtmlBlock | TableBlock | { kind: 'break' };

export interface Size {
  h: number;
  head?: number;
  rows?: number[];
}

/** 297 mm less the page margins, header, footer and a 4 mm allowance for rounding in print (96 px per inch) */
const MM = 96 / 25.4;
export const PAGE_ROOM = (297 - 12 - 10 - 15 - 8 - 4) * MM;

const TABLE_GAP = 8;

export function tableHtml(b: TableBlock, rows: string[]): string {
  return `<table class="a4-table ${b.cls ?? ''}"><colgroup>${b.cols.map((c) => `<col style="width:${c}%">`).join('')}</colgroup>${b.head ? `<thead>${b.head}</thead>` : ''}<tbody>${rows.join('')}</tbody></table>`;
}

export const blockHtml = (b: Block): string => (b.kind === 'html' ? b.html : b.kind === 'table' ? tableHtml(b, b.rows) : '');

export const estimate = (b: Block): Size =>
  b.kind === 'html' ? { h: b.est } : b.kind === 'break' ? { h: 0 } : { h: 0, head: b.head ? 30 : 0, rows: b.rows.map(() => b.estRow) };

const sum = (v: number[]) => v.reduce((a, x) => a + x, 0);

export interface Paged {
  pages: string[];
  /** Page index of every contents entry, from 0 */
  toc: Array<{ level: 1 | 2; text: string; page: number }>;
}

export function paginate(blocks: Block[], sizes: Size[], room = PAGE_ROOM): Paged {
  const pages: string[][] = [[]];
  const toc: Paged['toc'] = [];
  let used = 0;
  const next = () => {
    if (pages[pages.length - 1].length) pages.push([]);
    used = 0;
  };
  const put = (html: string, h: number) => {
    pages[pages.length - 1].push(html);
    used += h;
  };
  /** Room that block i needs to start on this page, including what it must stay with */
  const start = (i: number): number => {
    const b = blocks[i];
    if (!b || b.kind === 'break') return 0;
    if (b.kind === 'table') return (sizes[i].head ?? 0) + sum((sizes[i].rows ?? []).slice(0, 2)) + TABLE_GAP;
    return sizes[i].h + (b.keep ? start(i + 1) : 0);
  };
  blocks.forEach((b, i) => {
    if (b.kind === 'break') return next();
    const need = start(i);
    if (used > 0 && used + need > room) next();
    if (b.kind === 'html') {
      if (b.toc) toc.push({ ...b.toc, page: pages.length - 1 });
      return put(b.html, sizes[i].h);
    }
    const head = sizes[i].head ?? 0;
    const heights = sizes[i].rows ?? [];
    let from = 0;
    while (from < b.rows.length) {
      let to = from;
      let h = head + TABLE_GAP;
      while (to < b.rows.length && (to === from || used + h + heights[to] <= room)) h += heights[to++];
      // A single row alone on the next page reads badly: move one more with it
      if (to === b.rows.length - 1 && to - from > 2) h -= heights[--to];
      put(tableHtml(b, b.rows.slice(from, to)), h);
      from = to;
      if (from < b.rows.length) next();
    }
  });
  if (!pages[pages.length - 1].length) pages.pop();
  return { pages: pages.map((p) => p.join('')), toc };
}

/** Real heights of the blocks in a page-wide container. Browser only. */
export function measureBlocks(blocks: Block[], host: HTMLElement): Size[] {
  const box = document.createElement('div');
  box.className = 'a4-page book-measure';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = blocks.map((b) => `<div class="bk">${blockHtml(b)}</div>`).join('');
  host.appendChild(box);
  try {
    const cells = [...box.children] as HTMLElement[];
    return blocks.map((b, i) => {
      const h = cells[i].getBoundingClientRect().height;
      if (b.kind !== 'table') return { h };
      const height = (e: Element | null) => e?.getBoundingClientRect().height ?? 0;
      return { h, head: height(cells[i].querySelector('thead')), rows: [...cells[i].querySelectorAll('tbody > tr')].map(height) };
    });
  } finally {
    box.remove();
  }
}

export function pageHtml(o: { left: string; right: string; body: string; footer: string; pageLabel: string }): string {
  return `<div class="a4-page"><div class="a4-header"><span>${o.left}</span><span>${o.right}</span></div><div class="a4-body">${o.body}</div><div class="a4-footer"><span>${esc(o.footer)}</span><span>${o.pageLabel}</span></div></div>`;
}

/** One style sheet for the screen, for print, and for the exported file, so all three have the same line breaks */
export const BOOK_CSS = `
.a4-page { width: 210mm; height: 297mm; box-sizing: border-box; margin: 0 auto 14px; padding: 12mm 13mm 10mm; background: #fff; color: #0f172a; border: 1px solid #cbd5e1; position: relative; font-family: Sarabun, Inter, system-ui, sans-serif; font-size: 11.5px; line-height: 1.45; overflow-wrap: break-word; }
.a4-page * { box-sizing: border-box; }
.book-measure { position: absolute !important; left: -10000px; top: 0; height: auto; border: 0; visibility: hidden; }
.a4-header { height: 11mm; display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5px solid #0f172a; padding-bottom: 4px; margin-bottom: 4mm; font-size: 10.5px; color: #475569; white-space: nowrap; overflow: hidden; gap: 12px; }
.a4-header > span:first-child { overflow: hidden; text-overflow: ellipsis; }
.a4-footer { position: absolute; left: 13mm; right: 13mm; bottom: 8mm; height: 7mm; padding-top: 5px; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; font-size: 10px; color: #64748b; }
.a4-page p { margin: 0 0 6px; }
.bk { display: flow-root; }
.a4-sec-title { border-bottom: 1.5px solid #1e40af; color: #1e3a8a; padding: 4px 0 3px; font-weight: 700; font-size: 14.5px; margin: 8px 0 7px; }
.a4-sub-title { font-weight: 700; font-size: 12.5px; margin: 8px 0 4px; }
.a4-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 10.5px; line-height: 1.35; margin: 0 0 8px; }
.a4-table th, .a4-table td { border: 1px solid #cbd5e1; padding: 3px 5px; text-align: left; vertical-align: top; white-space: normal; color: #0f172a; position: static; text-transform: none; letter-spacing: 0; }
.a4-table th { background: #f1f5f9; font-weight: 700; }
.a4-table .num { text-align: right; font-family: inherit; font-variant-numeric: tabular-nums; }
.a4-table tr.sum td { background: #f8fafc; font-weight: 700; }
.calc-member-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; background: #f1f5f9; border-left: 4px solid #1e40af; padding: 5px 8px; margin: 10px 0 6px; }
.calc-member-title { font-size: 13px; font-weight: 700; }
.calc-member-sub { font-size: 10.5px; color: #475569; }
.calc-props-strip { border: 1px solid #e2e8f0; padding: 4px 8px; font-size: 10.5px; margin-bottom: 6px; line-height: 1.75; }
.calc-step-label { font-weight: 700; font-size: 11.5px; color: #1e3a8a; padding-top: 5px; }
.calc-eq-line { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 1.5px 0 1.5px 12px; line-height: 1.5; font-size: 11px; }
.calc-eq-line .katex { font-size: 1em; }
.calc-ref { flex: none; font-size: 9.5px; color: #64748b; }
.calc-badge-ok, .calc-badge-ng { display: inline-block; padding: 0 6px; border-radius: 3px; font-weight: 700; font-size: 10px; white-space: nowrap; }
.calc-badge-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
.calc-badge-ng { background: #fef2f2; color: #be123c; border: 1px solid #fecdd3; }
.calc-warn { color: #be123c; font-weight: 700; }
.fig { display: block; max-width: 100%; height: auto; margin: 0 auto 6px; }
.fig-legend { display: flex; flex-wrap: wrap; gap: 3px 14px; justify-content: center; font-size: 10px; margin-bottom: 6px; }
.fig-legend i { display: inline-block; width: 16px; height: 3px; vertical-align: middle; margin-right: 4px; }
.book-cover { height: 100%; display: flex; flex-direction: column; }
.book-cover h1 { font-size: 27px; line-height: 1.3; margin: 16mm 0 2mm; }
.book-cover h2 { font-size: 16px; font-weight: 400; color: #475569; margin: 0 0 8mm; }
.book-cover .cover-project { border-left: 5px solid #1e40af; padding: 3px 0 3px 14px; font-size: 20px; font-weight: 700; margin-bottom: 8mm; }
.book-cover .a4-table { font-size: 12px; margin-top: auto; }
.book-cover .a4-table th, .book-cover .a4-table td { padding: 6px 9px; }
.book-toc { list-style: none; margin: 0; padding: 0; font-size: 12px; }
.book-toc li { display: flex; align-items: baseline; gap: 6px; padding: 3px 0; }
.book-toc li.l2 { padding-left: 20px; color: #334155; font-size: 11.5px; }
.book-toc li.l1 { font-weight: 700; }
.book-toc .dots { flex: 1; border-bottom: 1px dotted #94a3b8; }
.a4-sign-grid { margin-top: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; font-size: 11px; }
.a4-sign-box { border: 1px solid #cbd5e1; border-radius: 4px; padding: 12px; }
.a4-sign-line { border-bottom: 1px dotted #64748b; height: 34px; margin-bottom: 8px; }
@media print {
  @page { size: A4 portrait; margin: 0; }
  .a4-pages { zoom: 1 !important; }
  .a4-page { margin: 0 !important; border: none !important; break-after: page; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .a4-page:last-child { break-after: auto; }
}
`;
