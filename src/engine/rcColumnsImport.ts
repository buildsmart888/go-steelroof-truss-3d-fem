export interface RcColumnImportItem {
  id: string;
  label: string;
  x: number; // m
  y: number; // m
  sizeX?: number;
  sizeY?: number;
}

export interface RcTopColumnsV1 {
  schema: 'buildsmart.rc-columns.v1';
  exportedAt: string;
  sourceApp: string;
  projectName: string;
  storeyId: string;
  storeyName: string;
  elevationM: number;
  units: { length: 'm' };
  planBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  columns: RcColumnImportItem[];
}

export function parseRcTopColumnsJSON(raw: string): RcTopColumnsV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('ไฟล์ไม่ใช่ JSON ที่ถูกต้อง กรุณาตรวจสอบไฟล์ที่ส่งออกจาก RC-FloorFEM');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('โครงสร้างไฟล์ JSON ไม่ถูกต้อง');
  }
  const obj = parsed as Partial<RcTopColumnsV1>;
  if (obj.schema !== 'buildsmart.rc-columns.v1') {
    throw new Error(
      `รูปแบบ schema ไม่รองรับ (พบ "${String(obj.schema || '-')}" ต้องเป็น "buildsmart.rc-columns.v1")`
    );
  }
  if (!Array.isArray(obj.columns) || obj.columns.length < 2) {
    throw new Error('ต้องมีพิกัดเสาอย่างน้อย 2 ต้นในไฟล์ rc-columns.v1.json');
  }
  const xs = obj.columns.map((c) => c.x);
  const ys = obj.columns.map((c) => c.y);
  const planBounds = obj.planBounds || {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
  return {
    ...(obj as RcTopColumnsV1),
    planBounds,
  };
}
