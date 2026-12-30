import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { LAO, laoOf } from '../lao';

const SRC = path.resolve(__dirname, '../..');
const THAI = /[\u0E00-\u0E7F]/;
const LAO_TEXT = /[\u0E80-\u0EFF]/;
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === '__tests__' ? [] : e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []);

/** The text of a literal, with `{}` where a template puts a value */
function keyOf(n: ts.Node): string | null {
  if (ts.isStringLiteralLike(n)) return n.text;
  return ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => `{}${s.literal.text}`).join('') : null;
}

/** Thai texts of tr() and say() calls without Lao of their own, and Thai left in a view outside those calls */
function scan() {
  const [calls, bare]: [Set<string>, string[]] = [new Set(), []];
  for (const f of files(SRC)) {
    const name = path.relative(SRC, f);
    const view = /^(App|components\/)/.test(name);
    const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['tr', 'say'].includes(n.expression.text)) {
        const key = n.arguments.length === 2 ? keyOf(n.arguments[0]) : null;
        if (key !== null && THAI.test(key)) calls.add(key);
        n.arguments.forEach((a) => ts.isTemplateExpression(a) && a.templateSpans.forEach((s) => visit(s.expression)));
        return;
      }
      // The name of the language and the baht sign stay as they are
      if (view && ts.isJsxText(n) && THAI.test(n.text) && !['ไทย', '฿'].includes(n.text.trim())) bare.push(`${name}: ${n.text.trim()}`);
      if (view && ts.isCallExpression(n) && n.arguments.some((a) => ts.isStringLiteralLike(a) && THAI.test(a.text)) && !n.arguments.some((a) => LAO_TEXT.test(a.getText())) && !(ts.isPropertyAccessExpression(n.expression) && ['replace', 'load'].includes(n.expression.name.text))) {
        bare.push(`${name}: ${n.getText().slice(0, 80)}`);
      }
      // Names kept in tables and shown with tr(th, en), and messages of the engine that a view shows
      const parent = n.parent;
      const inTable = view && ts.isStringLiteralLike(n) && ts.isArrayLiteralExpression(parent) && !parent.elements.some((e) => ts.isStringLiteralLike(e) && LAO_TEXT.test(e.text));
      const inEngine = /engine\/(aisc360|baseConnection|fem3dSolver|loadCladding|loadLimits|roof\w+|steelPieces|truss2dSolver|wind)\.ts$/.test(name);
      const text = (inTable || inEngine) && !ts.isJsxText(n) ? keyOf(n) : null;
      if (text !== null && THAI.test(text)) calls.add(text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { calls: [...calls], bare };
}

describe('Lao', () => {
  const { calls, bare } = scan();
  it('has every Thai text of the screens', () => {
    expect(calls.length).toBeGreaterThan(300);
    const gaps = calls.filter((k) => !(k in LAO));
    if (process.env.LAO_GAPS) fs.writeFileSync(process.env.LAO_GAPS, JSON.stringify(gaps, null, 1));
    expect(gaps).toEqual([]);
  });
  it('leaves no Thai text in a view that cannot be translated', () => {
    expect(bare).toEqual([]);
  });
  it('has no Thai letters, the same number of values, and no unused text', () => {
    for (const [th, lo] of Object.entries(LAO)) {
      expect(lo, th).not.toMatch(THAI);
      expect(lo.split('{}').length, th).toBe(th.split('{}').length);
    }
    expect(Object.keys(LAO).filter((k) => !calls.includes(k))).toEqual([]);
  });
  it('fills values in, and translates a value that is itself a known text', () => {
    expect(laoOf('ปิด')).toBe('ປິດ');
    expect(laoOf('แรงถีบ 12 ไม่รู้จัก')).toBeUndefined();
    expect(laoOf('ความชะลูด KL/r = 250 เกินขีดจำกัด 200')).toMatch(/250.*200/);
    expect(laoOf('ลม 25 kg/m² ต่ำกว่าค่าขั้นต่ำ 50 kg/m² ตามกฎกระทรวง พ.ศ. 2566 ข้อ 17 (ในเมือง สูงไม่เกิน 10 ม.)') ?? '').not.toMatch(THAI);
  });
});
