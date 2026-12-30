import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { FIXED_CHAPTERS, readBookSetup, type BookSetup } from '../bookSetup';
import { bookPictures, buildBookDocx } from '../docx';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from '../fem3dSolver';
import { INITIAL_ROOF, INITIAL_TRUSS, parseProjectState } from '../projectSchema';
import { DEFAULT_SECONDARY } from '../secondaryTruss';
import { buildBook, renderBook, type Book, type BookLang } from '../steelReportGenerator';
import { buildTrussModel, exportTrussReactionsV1, solve2DTruss } from '../truss2dSolver';
import { DEFAULT_BRACING, DEFAULT_PURLINS } from '../trussSystem';

const roofModel = buildRoofModel({ ...INITIAL_ROOF, roofType: 'hip', projectName: 'บ้าน <A> & "B"' });
const roofResult = solve3DFEM(roofModel);
const roofBook = (setup?: BookSetup, lang: BookLang = 'th') =>
  buildBook({ mode: 'roof', roofModel, roofResult, exchange: exportRoofReactionsV1(roofModel, roofResult), detailed: true, lang, setup });
const trussModel = buildTrussModel({ ...INITIAL_TRUSS, secondary: DEFAULT_SECONDARY, purlins: DEFAULT_PURLINS, bracing: { ...DEFAULT_BRACING, vertical: true } });
const trussResult = solve2DTruss(trussModel);
const trussBook = (lang: BookLang = 'th') =>
  buildBook({ mode: 'truss', trussModel, trussResult, exchange: exportTrussReactionsV1(trussModel, trussResult), detailed: true, lang });

const htmlOf = (b: Book) => b.cover() + b.blocks.map((k) => (k.kind === 'html' ? k.html : k.kind === 'table' ? (k.head ?? '') + k.rows.join('') : '')).join('');
const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;

/** Every tag closed in order, every attribute quoted, no bare ampersand */
function wellFormed(xml: string) {
  const open: string[] = [];
  let at = xml.indexOf('?>') + 2;
  const re = /<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>/y;
  while (at < xml.length) {
    if (/\s/.test(xml[at]) && !open.length) {
      at++;
      continue;
    }
    if (xml[at] !== '<') {
      const end = xml.indexOf('<', at);
      const text = xml.slice(at, end < 0 ? undefined : end);
      expect(text).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
      at = end < 0 ? xml.length : end;
      continue;
    }
    re.lastIndex = at;
    const m = re.exec(xml);
    if (!m) throw new Error(`Not XML at ${xml.slice(at, at + 80)}`);
    if (m[1]) expect(open.pop()).toBe(m[2]);
    else if (!m[4]) open.push(m[2]);
    at = re.lastIndex;
  }
  expect(open).toEqual([]);
}
const unzip = async (book: Book) => {
  const png = new Uint8Array([137, 80, 78, 71]);
  const zip = await JSZip.loadAsync(await buildBookDocx(book, bookPictures(book).map(() => ({ png }))));
  const text = async (f: string) => zip.file(f)!.async('string');
  return { zip, text, doc: await text('word/document.xml') };
};

describe('choosing the chapters of the book', () => {
  it('leaves out a chapter, renumbers the rest and says so on the cover', () => {
    const all = roofBook();
    expect(all.chapters.every((c) => c.included)).toBe(true);
    expect(all.cover(3)).not.toContain('บทที่ไม่ได้พิมพ์');
    const some = roofBook({ omit: ['loads', 'members', 'quantities'] });
    const chapters = some.blocks.flatMap((b) => (b.kind === 'html' && b.toc?.level === 1 ? [b.toc.text] : []));
    expect(chapters).toHaveLength(all.chapters.length - 3);
    chapters.forEach((t, i) => expect(t.startsWith(`${i + 1}. `)).toBe(true));
    expect(some.chapters.filter((c) => !c.included).map((c) => c.id)).toEqual(['loads', 'members', 'quantities']);
    expect(some.cover(3)).toContain('น้ำหนักบรรทุก, รายการคำนวณชิ้นส่วน, ปริมาณเหล็กรูปพรรณ');
    expect(renderBook(some).pages).toBeLessThan(renderBook(all).pages);
  });
  it('always keeps the design basis and the results', () => {
    const book = roofBook({ omit: all12() });
    expect(book.chapters.filter((c) => c.included).map((c) => c.id)).toEqual(FIXED_CHAPTERS);
    expect(htmlOf(book)).toContain('Max D/C');
  });
  it('prints the cover details and notes as text', () => {
    const html = htmlOf(roofBook({ client: '<b>ลูกค้า</b>', docNo: 'S-01/R2', notes: 'ข้อหนึ่ง\n\nข้อสอง <i>', title: 'รายการคำนวณโรงจอดรถ' }));
    expect(html).toContain('&lt;b&gt;ลูกค้า&lt;/b&gt;');
    expect(html).toContain('S-01/R2');
    expect(html).toContain('<h1>รายการคำนวณโรงจอดรถ</h1>');
    expect(html).toContain('<p>ข้อสอง &lt;i&gt;</p>');
  });
  it('is saved with the project, and a damaged file cannot put anything else in', () => {
    const book = { omit: ['loads', 'results', 'nope'], client: 'ก'.repeat(500), notes: 5, extra: 1 };
    expect(readBookSetup(book)).toEqual({ omit: ['loads'], client: 'ก'.repeat(120) });
    expect(readBookSetup({ omit: 'loads' })).toBeUndefined();
    expect(parseProjectState({ roofInp: INITIAL_ROOF, trussInp: INITIAL_TRUSS, book }).state.book?.omit).toEqual(['loads']);
    expect('book' in parseProjectState({ roofInp: INITIAL_ROOF, trussInp: INITIAL_TRUSS }).state).toBe(false);
  });
});
const all12 = () => roofBook().chapters.map((c) => c.id);

describe('the book as a Word file', () => {
  it.each([['roof', 'th'], ['roof', 'en'], ['truss', 'th'], ['truss', 'en']] as const)('%s book in %s: every part is valid XML and nothing is lost', async (mode, lang) => {
    const book = mode === 'roof' ? roofBook(undefined, lang) : trussBook(lang);
    const html = htmlOf(book);
    const { zip, text, doc } = await unzip(book);
    for (const f of Object.keys(zip.files).filter((n) => /\.(xml|rels)$/.test(n))) wellFormed(await text(f));
    // Equations, rows and pictures of the printed book are all there
    expect(count(doc, /<m:oMath>/g)).toBe(count(html, /<span class="katex">/g));
    expect(count(doc, /<w:tr>/g)).toBe(count(html, /<tr[ >]/g) + 1); // and one for the signatures
    expect(count(doc, /<pic:pic>/g)).toBe(count(html, /<svg class="fig"/g));
    expect(count(doc, /w:val="Heading1"/g)).toBe(book.chapters.length);
    expect(doc).not.toMatch(/NaN|undefined|katex|\\frac/);
    const rels = await text('word/_rels/document.xml.rels');
    [...doc.matchAll(/r:embed="(\w+)"/g)].forEach((m) => expect(rels).toContain(`Id="${m[1]}"`));
    if (lang === 'en') expect(doc.replace(/TH Sarabun New/g, '').match(/[ก-๙]+/)?.[0] ?? '').toBe(mode === 'roof' ? 'บ้าน' : '');
  });
  it('writes fractions, roots and brackets as Word equations', async () => {
    const { doc } = await unzip(roofBook());
    ['<m:f>', '<m:rad>', '<m:sSub>', '<m:sSubSup>', '<m:d>', '<m:bar>'].forEach((t) => expect(doc).toContain(t));
    expect(doc).toContain('<m:nor/></m:rPr><w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t>W+</m:t>');
  });
  it('escapes the project name', async () => {
    const { text } = await unzip(roofBook());
    expect(await text('word/header1.xml')).toContain('บ้าน &lt;A&gt; &amp; &quot;B&quot;');
  });
});
