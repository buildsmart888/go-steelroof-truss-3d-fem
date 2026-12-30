import type { Worksheet } from 'exceljs';
import { BAR_M, type BoqSummary } from './boqEngine';
import { GROUP_INFO, sectionMarks, type SteelGroup, type SteelPiece } from './steelPieces';

const HEAD = 'FF1E3A8A';

interface Col {
  title: string;
  width: number;
  fmt?: string;
}
type Cell = string | number | { formula: string; result: number };

/** Title rows, a header row at 4, then the data; totals are live formulas */
function fill(ws: Worksheet, title: string, sub: string, cols: Col[], rows: Cell[][], total?: (first: number, last: number) => Cell[]) {
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getCell('A2').value = sub;
  ws.getCell('A2').font = { color: { argb: 'FF64748B' } };
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width;
    if (c.fmt) col.numFmt = c.fmt;
  });
  const head = ws.getRow(4);
  head.values = cols.map((c) => c.title);
  head.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  rows.forEach((r, i) => (ws.getRow(5 + i).values = r));
  const last = 4 + rows.length;
  if (total && rows.length) {
    ws.getRow(last + 1).values = total(5, last);
    ws.getRow(last + 1).font = { bold: true };
  }
  const thin = { style: 'thin' as const, color: { argb: 'FFCBD5E1' } };
  for (let r = 4; r <= last + (total && rows.length ? 1 : 0); r++)
    for (let c = 1; c <= cols.length; c++) ws.getCell(r, c).border = { top: thin, left: thin, bottom: thin, right: thin };
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } };
}

const letter = (i: number) => String.fromCharCode(64 + i);
const sum = (col: number, a: number, b: number, result: number) => ({ formula: `SUM(${letter(col)}${a}:${letter(col)}${b})`, result });

/** Bill of quantities as an Excel workbook: what to buy, every piece by name, and how to cut the bars */
export async function buildBoqWorkbook(boq: BoqSummary, pieces: SteelPiece[], projectName: string): Promise<Uint8Array> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GO SteelRoof';
  const marks = sectionMarks(pieces);
  const mark = (g: SteelGroup, id: string) => marks.get(`${g}|${id}`)?.mark ?? '';
  const names = (groups: string[]) => groups.map((g) => GROUP_INFO[g as SteelGroup].th).join(', ');

  fill(
    wb.addWorksheet('สรุปเหล็กที่ต้องซื้อ'), `BOQ เหล็กรูปพรรณ: ${projectName}`,
    `ซื้อเป็นเส้นละ ${BAR_M} ม. ราคาต่อกิโลกรัมเป็นราคาประมาณการ แก้ในคอลัมน์ราคาได้ ยังไม่รวมแผ่นเหล็ก โบลต์ ลวดเชื่อม และค่าแรง`,
    [
      { title: 'หน้าตัด', width: 38 }, { title: 'ใช้ทำ', width: 26 }, { title: 'จำนวนท่อน', width: 11, fmt: '#,##0' }, { title: 'ยาวสุทธิ (ม.)', width: 13, fmt: '#,##0.00' },
      { title: `จำนวนเส้น (${BAR_M} ม.)`, width: 13, fmt: '#,##0' }, { title: 'kg/ม.', width: 9, fmt: '0.00' }, { title: 'น้ำหนักซื้อ (kg)', width: 15, fmt: '#,##0.0' },
      { title: 'ราคา (บาท/kg)', width: 13, fmt: '#,##0.00' }, { title: 'เป็นเงิน (บาท)', width: 15, fmt: '#,##0' }, { title: 'เศษ (%)', width: 9, fmt: '0.0' },
    ],
    boq.rows.map((r, i): Cell[] => {
      const n = 5 + i;
      return [r.sec.name, names(r.groups), r.pieces, r.netLengthM, r.bars6m, r.sec.w, { formula: `E${n}*${BAR_M}*F${n}`, result: r.weightKg }, r.sec.priceKg, { formula: `G${n}*H${n}`, result: r.estCostThb }, r.wastePct];
    }),
    (a, b) => ['รวม', '', sum(3, a, b, boq.totalPieces), sum(4, a, b, boq.totalNetLengthM), sum(5, a, b, boq.totalBars6m), '', sum(7, a, b, boq.totalWeightKg), '', sum(9, a, b, boq.totalCostThb), boq.wastePct]
  );
  fill(
    wb.addWorksheet('รายการชิ้นส่วน'), `รายการชิ้นส่วน: ${projectName}`, 'ชื่อชิ้นส่วนตรงกับรายการคำนวณ แบบ และโมเดล SketchUp',
    [
      { title: 'ชื่อชิ้นส่วน', width: 14 }, { title: 'รหัสในแบบ', width: 12 }, { title: 'ประเภท', width: 16 }, { title: 'หน้าตัด', width: 38 },
      { title: 'ความยาว (ม.)', width: 14, fmt: '0.000' }, { title: 'น้ำหนัก (kg)', width: 14, fmt: '#,##0.00' }, { title: 'D/C', width: 8, fmt: '0.00' }, { title: 'ผล', width: 10 },
    ],
    pieces.map((p) => [p.mark, mark(p.group, p.sec.id), GROUP_INFO[p.group].th, p.sec.name, p.L, p.L * p.sec.w, p.dc, p.pass ? 'ผ่าน' : 'ไม่ผ่าน']),
    (a, b) => ['รวม', '', '', '', sum(5, a, b, pieces.reduce((s, p) => s + p.L, 0)), sum(6, a, b, pieces.reduce((s, p) => s + p.L * p.sec.w, 0)), '', '']
  );
  fill(
    wb.addWorksheet('แผนการตัด'), `แผนการตัดเหล็ก: ${projectName}`, `ความยาวของแต่ละท่อน (ม.) ในเหล็กหนึ่งเส้น ${BAR_M} ม.`,
    [{ title: 'หน้าตัด', width: 38 }, { title: 'จำนวนเส้น', width: 11 }, { title: 'ตัดเป็น (ม.)', width: 60 }, { title: 'เศษต่อเส้น (ม.)', width: 15, fmt: '0.00' }],
    boq.rows.flatMap((r) => r.plan.map((p): Cell[] => [r.sec.name, p.count, p.cuts.map((c) => c.toFixed(2)).join(' + '), Math.max(0, BAR_M - p.cuts.reduce((s, c) => s + c, 0))]))
  );
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
