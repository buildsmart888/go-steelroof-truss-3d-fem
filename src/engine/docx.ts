import JSZip from 'jszip';
import { APP_VERSION } from '../version';
import type { Block } from './bookLayout';
import type { Book } from './steelReportGenerator';

/**
 * The calculation book as a Word file that can be edited: real headings, tables and Word equations.
 * It is made from the same blocks as the printed book, so both always say the same thing.
 */

// ── Small reader for the HTML and MathML that the book itself writes ──
interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Array<Node | string>;
  /** Source of an SVG picture, kept whole */
  source?: string;
}
const VOID = new Set(['br', 'col', 'img', 'hr', 'mspace']);
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ensp: '\u2002', emsp: '\u2003' };
const decode = (s: string) =>
  s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : NAMED[e] ?? m));

export function parseHtml(html: string): Node {
  const root: Node = { tag: 'root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<svg\b[\s\S]*?<\/svg>|<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+|</g;
  for (const m of html.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[0].startsWith('<svg')) top.children.push({ tag: 'svg', attrs: attrsOf(/^<svg([^>]*)>/.exec(m[0])?.[1] ?? ''), children: [], source: m[0] });
    else if (m[2] === undefined) top.children.push(decode(m[0]));
    else if (m[1]) {
      const at = stack.map((n) => n.tag).lastIndexOf(m[2]);
      if (at > 0) stack.length = at;
    } else {
      const n: Node = { tag: m[2], attrs: attrsOf(m[3]), children: [] };
      top.children.push(n);
      if (!m[4] && !VOID.has(m[2])) stack.push(n);
    }
  }
  return root;
}
const attrsOf = (s: string) => Object.fromEntries([...s.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], decode(m[2] ?? '')]));
const hasClass = (n: Node, c: string) => (n.attrs.class ?? '').split(' ').includes(c);
const kids = (n: Node) => n.children.filter((c): c is Node => typeof c !== 'string');
const textOf = (n: Node | string): string => (typeof n === 'string' ? n : n.tag === 'annotation' ? '' : n.children.map(textOf).join(''));
const find = (n: Node, tag: string): Node | undefined => {
  for (const c of kids(n)) {
    const hit = c.tag === tag ? c : find(c, tag);
    if (hit) return hit;
  }
  return undefined;
};

/** Text for XML, without the control characters that Word refuses */
// eslint-disable-next-line no-control-regex
const x = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Equations: MathML from KaTeX to Office Math ──
const mathRun = (s: string, plain: boolean) => (s ? `<m:r>${plain ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : ''}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">${x(s)}</m:t></m:r>` : '');
const isFence = (n?: Node) => n?.tag === 'mo' && n.attrs.fence === 'true';

function mathList(nodes: Node[]): string {
  // \left( ... \right) grows with what it holds
  if (nodes.length > 1 && isFence(nodes[0]) && isFence(nodes[nodes.length - 1])) {
    return `<m:d><m:dPr><m:begChr m:val="${x(textOf(nodes[0]))}"/><m:endChr m:val="${x(textOf(nodes[nodes.length - 1]))}"/></m:dPr><m:e>${nodes.slice(1, -1).map(math).join('')}</m:e></m:d>`;
  }
  return nodes.map(math).join('');
}
function math(n: Node): string {
  const k = kids(n);
  const arg = (tag: string, i: number) => {
    // A script such as W+ ends in an operator with nothing after it, so it is written as text
    const name = i > 0 && k[i] && /^\S*[+\u2212-]$/.test(textOf(k[i])) ? textOf(k[i]) : '';
    return `<m:${tag}>${name ? `<m:r><m:rPr><m:nor/></m:rPr><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t>${x(name)}</m:t></m:r>` : k[i] ? math(k[i]) : ''}</m:${tag}>`;
  };
  switch (n.tag) {
    case 'math': case 'mrow': case 'mstyle': case 'mpadded': return mathList(k);
    case 'semantics': return k[0] ? math(k[0]) : '';
    case 'annotation': return '';
    case 'mi': return mathRun(textOf(n), n.attrs.mathvariant === 'normal' || textOf(n).length > 1);
    case 'mn': case 'mo': case 'mtext': return mathRun(textOf(n), true);
    case 'mspace': return parseFloat(n.attrs.width ?? '0') > 0.5 ? mathRun('\u2003', true) : parseFloat(n.attrs.width ?? '0') > 0 ? mathRun('\u2009', true) : '';
    case 'mfrac': return `<m:f>${arg('num', 0)}${arg('den', 1)}</m:f>`;
    case 'msqrt': return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${mathList(k)}</m:e></m:rad>`;
    case 'mroot': return `<m:rad>${arg('deg', 1)}${arg('e', 0)}</m:rad>`;
    case 'msub': case 'munder': return `<m:sSub>${arg('e', 0)}${arg('sub', 1)}</m:sSub>`;
    case 'msup': return `<m:sSup>${arg('e', 0)}${arg('sup', 1)}</m:sSup>`;
    case 'msubsup': case 'munderover': return `<m:sSubSup>${arg('e', 0)}${arg('sub', 1)}${arg('sup', 2)}</m:sSubSup>`;
    case 'mover': return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${arg('e', 0)}</m:bar>`;
    default: throw new Error(`MathML <${n.tag}>`);
  }
}
const equation = (katex: Node) => {
  const m = find(katex, 'math');
  return m ? `<m:oMath>${math(m)}</m:oMath>` : '';
};

// ── Text ──
interface Style {
  bold?: boolean;
  color?: string;
  fill?: string;
  /** Half points */
  size?: number;
}
const run = (s: string, o: Style) =>
  s ? `<w:r><w:rPr>${o.bold ? '<w:b/><w:bCs/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : ''}${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ''}</w:rPr><w:t xml:space="preserve">${x(s)}</w:t></w:r>` : '';

function inline(nodes: Array<Node | string>, o: Style = {}): string {
  return nodes.map((n) => {
    if (typeof n === 'string') return run(n.replace(/[ \n\t]+/g, ' '), o);
    if (n.tag === 'br') return '<w:r><w:br/></w:r>';
    if (hasClass(n, 'katex')) return equation(n);
    if (n.tag === 'i' && n.attrs.style) return run('■ ', { ...o, color: /#([\da-f]{6})/i.exec(n.attrs.style)?.[1] ?? o.color });
    const next: Style = { ...o };
    if (n.tag === 'strong' || n.tag === 'b' || n.tag === 'th') next.bold = true;
    if (hasClass(n, 'calc-warn')) Object.assign(next, { bold: true, color: 'BE123C' });
    if (hasClass(n, 'calc-badge-ok')) Object.assign(next, { bold: true, color: '047857', fill: 'ECFDF5' });
    if (hasClass(n, 'calc-badge-ng')) Object.assign(next, { bold: true, color: 'BE123C', fill: 'FEF2F2' });
    return inline(n.children, next);
  }).join('');
}
const p = (content: string, style = '', props = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${props}</w:pPr>${content}</w:p>`;

/** Text width of an A4 page with 18 mm margins, in twentieths of a point */
const TEXT_W = Math.round(((210 - 36) / 25.4) * 1440);
const EMU_PX = 9525;

export interface Picture {
  png: Uint8Array;
}

class Writer {
  pictures: Picture[] = [];
  headings: Array<{ level: 1 | 2; text: string; mark: string }> = [];
  constructor(private images: Picture[]) {}

  picture(n: Node): string {
    const id = this.pictures.length + 1;
    const img = this.images[id - 1];
    this.pictures.push(img ?? { png: new Uint8Array() });
    const [, , vw, vh] = (n.attrs.viewBox ?? '0 0 660 300').split(/[\s,]+/).map(Number);
    const w = Math.min(Number(n.attrs.width) || vw, (TEXT_W / 1440) * 96);
    const h = (w * vh) / vw;
    if (!img) return '';
    const [cx, cy] = [Math.round(w * EMU_PX), Math.round(h * EMU_PX)];
    const alt = x(n.attrs['aria-label'] ?? '');
    return p(
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Figure ${id}" descr="${alt}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="figure${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
      '', '<w:jc w:val="center"/>'
    );
  }

  heading(level: 1 | 2, text: string, extra = ''): string {
    const mark = `_Toc${1000 + this.headings.length}`;
    this.headings.push({ level, text, mark });
    const id = this.headings.length;
    return p(`<w:bookmarkStart w:id="${id}" w:name="${mark}"/>${run(text, {})}<w:bookmarkEnd w:id="${id}"/>${extra}`, `Heading${level}`);
  }

  table(cols: number[], rows: Node[], headRows: number, borders = true): string {
    const sum = cols.reduce((a, c) => a + c, 0);
    const w = cols.map((c) => Math.round((c / sum) * TEXT_W));
    const size = cols.length > 8 ? 20 : cols.length > 5 ? 22 : 24;
    const cell = (c: Node, i: number, sumRow: boolean) => {
      const head = c.tag === 'th';
      const right = hasClass(c, 'num');
      return `<w:tc><w:tcPr><w:tcW w:w="${w[i] ?? w[w.length - 1]}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : sumRow ? '<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>' : ''}</w:tcPr>${p(inline(c.children, { size, bold: head || sumRow }), 'Cell', right ? '<w:jc w:val="right"/>' : '')}</w:tc>`;
    };
    const line = (side: string) => `<w:${side} w:val="${borders ? 'single' : 'nil'}" w:sz="4" w:space="0" w:color="CBD5E1"/>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((v) => `<w:gridCol w:w="${v}"/>`).join('')}</w:tblGrid>${rows
      .map((r, k) => `<w:tr><w:trPr><w:cantSplit/>${k < headRows ? '<w:tblHeader/>' : ''}</w:trPr>${kids(r).map((c, i) => cell(c, i, hasClass(r, 'sum'))).join('')}</w:tr>`).join('')}</w:tbl>${p('', 'Gap')}`;
  }

  /** One top-level element of a block */
  element(n: Node, toc?: 1 | 2): string {
    if (n.tag === 'svg') return this.picture(n);
    if (hasClass(n, 'a4-sec-title')) return this.heading(1, textOf(n));
    if (hasClass(n, 'a4-sub-title')) return toc ? this.heading(2, textOf(n)) : p(inline(n.children), 'Heading3');
    if (hasClass(n, 'calc-member-head')) {
      const [left, badge] = kids(n);
      const [title, sub] = kids(left);
      return this.heading(2, textOf(title), badge ? run('  ', {}) + inline([badge]) : '') + (sub ? p(inline(sub.children, { color: '475569', size: 24 }), '', '<w:keepNext/>') : '');
    }
    if (hasClass(n, 'calc-eq-line')) {
      const [eq, ref] = kids(n);
      return p(inline(eq.children) + (ref ? `<w:r><w:tab/></w:r>${inline(ref.children, { color: '64748B', size: 22 })}` : ''), 'Equation');
    }
    if (hasClass(n, 'calc-step-label')) return p(inline(n.children), 'Step');
    if (hasClass(n, 'fig-legend')) return p(kids(n).map((c, i) => (i ? run('    ', {}) : '') + inline(c.children, { size: 24 })).join(''), '', '<w:jc w:val="center"/>');
    if (hasClass(n, 'a4-sign-grid')) {
      const cells = kids(n).map((c) => `<w:tc><w:tcPr><w:tcW w:w="${Math.round(TEXT_W / 2)}" w:type="dxa"/></w:tcPr>${kids(c).map((q) => (hasClass(q, 'a4-sign-line') ? p('', '', '<w:pBdr><w:bottom w:val="dotted" w:sz="6" w:space="1" w:color="64748B"/></w:pBdr><w:spacing w:before="480"/>') : p(inline([q]).replace(/\.{40,}/g, '.'.repeat(36)), 'Cell'))).join('')}</w:tc>`);
      const line = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>`;
      return `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideV'].map(line).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="140" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cells.map(() => `<w:gridCol w:w="${Math.round(TEXT_W / 2)}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join('')}</w:tr></w:tbl>${p('', 'Gap')}`;
    }
    if (n.tag === 'table') {
      const cols = kids(find(n, 'colgroup') ?? n).map((c) => parseFloat(/width:([\d.]+)%/.exec(c.attrs.style ?? '')?.[1] ?? '10'));
      return this.table(cols, kids(find(n, 'tbody') ?? n), 0);
    }
    return p(inline(n.children));
  }

  block(b: Block): string {
    if (b.kind === 'break') return p('<w:r><w:br w:type="page"/></w:r>');
    if (b.kind === 'table') {
      const head = b.head ? kids(parseHtml(b.head)) : [];
      return this.table(b.cols, [...head, ...kids(parseHtml(b.rows.join('')))], head.length);
    }
    return kids(parseHtml(b.html)).map((n) => this.element(n, b.toc?.level)).join('');
  }

  cover(html: string): string {
    const box = kids(parseHtml(html))[0];
    return kids(box).map((n) => {
      if (n.tag === 'h1') return p(inline(n.children), 'Title');
      if (n.tag === 'h2') return p(inline(n.children), 'Subtitle');
      if (hasClass(n, 'cover-project')) return p(inline(n.children, { bold: true, size: 44 }), '', '<w:pBdr><w:left w:val="single" w:sz="36" w:space="10" w:color="1E40AF"/></w:pBdr><w:spacing w:before="200" w:after="400"/>');
      return this.element(n);
    }).join('') + p('<w:r><w:br w:type="page"/></w:r>');
  }
}

/** SVG pictures of the book in the order the Word file needs them; KaTeX draws its root signs with SVG too */
export function bookPictures(book: Book): string[] {
  const svgs = (h: string) => [...h.matchAll(/<svg class="fig"[\s\S]*?<\/svg>/g)].map((m) => m[0]);
  return [book.cover(), ...book.blocks.map((b) => (b.kind === 'html' ? b.html : ''))].flatMap(svgs);
}

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const field = (code: string, shown: string, o: Style) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(shown, o)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** Font of Thai government and engineering documents; Word shows another Thai font where it is missing */
const FONT = 'TH Sarabun New';

function stylesXml(font: string, lang: string): string {
  const style = (id: string, name: string, pPr: string, rPr: string, o: { next?: string; q?: boolean } = {}) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${o.next ? `<w:next w:val="${o.next}"/>` : ''}${o.q === false ? '' : '<w:qFormat/>'}<w:pPr>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`;
  const size = (v: number) => `<w:sz w:val="${v}"/><w:szCs w:val="${v}"/>`;
  const bold = '<w:b/><w:bCs/>';
  return `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>${size(28)}<w:lang w:val="${lang === 'en' ? 'en-GB' : 'en-US'}" w:bidi="th-TH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[
    style('Title', 'Title', '<w:spacing w:before="1200" w:after="60"/>', bold + size(64)),
    style('Subtitle', 'Subtitle', '<w:spacing w:after="200"/>', '<w:color w:val="475569"/>' + size(36)),
    style('Heading1', 'heading 1', '<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="10" w:space="1" w:color="1E40AF"/></w:pBdr><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="0"/>', `${bold}<w:color w:val="1E3A8A"/>${size(36)}`, { next: 'Normal' }),
    style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="200" w:after="40"/><w:outlineLvl w:val="1"/>', bold + size(30), { next: 'Normal' }),
    style('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="140" w:after="40"/><w:outlineLvl w:val="2"/>', bold + size(28), { next: 'Normal' }),
    style('Step', 'Calculation step', '<w:keepNext/><w:spacing w:before="100" w:after="20"/>', `${bold}<w:color w:val="1E3A8A"/>`),
    style('Equation', 'Equation', `<w:tabs><w:tab w:val="right" w:pos="${TEXT_W}"/></w:tabs><w:spacing w:after="30"/><w:ind w:left="200"/>`, size(22)),
    style('Cell', 'Table text', '<w:spacing w:after="0"/>', size(24)),
    style('Gap', 'Table gap', '<w:spacing w:after="0" w:line="160" w:lineRule="exact"/>', size(8), { q: false }),
    style('TOC1', 'toc 1', `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${TEXT_W}"/></w:tabs><w:spacing w:after="20"/>`, bold, { q: false }),
    style('TOC2', 'toc 2', `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${TEXT_W}"/></w:tabs><w:spacing w:after="0"/><w:ind w:left="300"/>`, '', { q: false }),
  ].join('')}</w:styles>`;
}

/** `images` holds the pictures of `bookPictures`, in that order; a missing one is left out */
export async function buildBookDocx(book: Book, images: Picture[] = [], font = FONT): Promise<Uint8Array> {
  const L = (th: string, en: string) => (book.lang === 'en' ? en : th);
  const w = new Writer(images);
  const cover = w.cover(book.cover());
  const body = book.blocks.map((b) => w.block(b)).join('');
  // Word fills in the page numbers when the field is updated; until then the chapters are listed without them
  const entries = w.headings.map((h) => `<w:hyperlink w:anchor="${h.mark}">${run(h.text, {})}</w:hyperlink>`);
  const toc =
    p(run(L('สารบัญ', 'Contents'), { bold: true, size: 36, color: '1E3A8A' })) +
    w.headings.map((h, i) => p(
      (i === 0 ? '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-2" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' : '') +
        entries[i] + (i === w.headings.length - 1 ? '<w:r><w:fldChar w:fldCharType="end"/></w:r>' : ''),
      `TOC${h.level}`
    )).join('') + p('<w:r><w:br w:type="page"/></w:r>');
  const mm = (v: number) => Math.round((v / 25.4) * 1440);
  const document = `${XML}<w:document ${NS}><w:body>${cover}${toc}${body}<w:sectPr><w:headerReference w:type="default" r:id="rIdHead"/><w:footerReference w:type="default" r:id="rIdFoot"/><w:pgSz w:w="${mm(210)}" w:h="${mm(297)}"/><w:pgMar w:top="${mm(24)}" w:right="${mm(18)}" w:bottom="${mm(20)}" w:left="${mm(18)}" w:header="${mm(11)}" w:footer="${mm(9)}" w:gutter="0"/><w:titlePg/></w:sectPr></w:body></w:document>`;
  const strip = `<w:tabs><w:tab w:val="right" w:pos="${TEXT_W}"/></w:tabs>`;
  const small = { size: 24, color: '475569' };
  const header = `${XML}<w:hdr ${NS}>${p(`${run(book.project, { ...small, bold: true })}<w:r><w:tab/></w:r>${run(L('รายการคำนวณโครงสร้างเหล็ก', 'Structural steel calculations'), small)}`, '', `<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="0F172A"/></w:pBdr>${strip}`)}</w:hdr>`;
  const footer = `${XML}<w:ftr ${NS}>${p(`${run(`GO SteelRoof & SteelTruss 3D FEM ${APP_VERSION} · ${book.date}`, small)}<w:r><w:tab/></w:r>${run(L('หน้า ', 'Page '), small)}${field('PAGE', '1', small)}${run(' / ', small)}${field('NUMPAGES', '1', small)}`, '', strip)}</w:ftr>`;
  const zip = new JSZip();
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const now = new Date().toISOString().replace(/\.\d+Z/, 'Z');
  zip.file('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${[['document', 'document.main'], ['styles', 'styles'], ['settings', 'settings'], ['header1', 'header'], ['footer1', 'footer']].map(([f, t]) => `<Override PartName="/word/${f}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${t}+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  zip.file('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(`${book.project} ${L('รายการคำนวณ', 'Calculations')}`.trim())}</dc:title><dc:creator>GO SteelRoof &amp; SteelTruss 3D FEM</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`);
  zip.file('word/document.xml', document);
  zip.file('word/styles.xml', stylesXml(font, book.lang));
  zip.file('word/settings.xml', `${XML}<w:settings ${NS}><w:zoom w:percent="100"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat><m:mathPr><m:mathFont m:val="Cambria Math"/><m:defJc m:val="left"/></m:mathPr></w:settings>`);
  zip.file('word/header1.xml', header);
  zip.file('word/footer1.xml', footer);
  const shown = w.pictures.flatMap((v, i) => (v.png.length ? [{ v, id: i + 1 }] : []));
  shown.forEach(({ v, id }) => zip.file(`word/media/figure${id}.png`, v.png));
  zip.file('word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="rIdSettings" Type="${rel}/settings" Target="settings.xml"/><Relationship Id="rIdHead" Type="${rel}/header" Target="header1.xml"/><Relationship Id="rIdFoot" Type="${rel}/footer" Target="footer1.xml"/>${shown.map(({ id }) => `<Relationship Id="rIdImg${id}" Type="${rel}/image" Target="media/figure${id}.png"/>`).join('')}</Relationships>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
