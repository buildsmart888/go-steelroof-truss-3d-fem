import { say } from '../i18n/text';
import type { RoofInputs } from '../types/steel';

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
    throw new Error(say('ไฟล์ไม่ใช่ JSON ที่ถูกต้อง กรุณาตรวจสอบไฟล์ที่ส่งออกจาก RC-FloorFEM', 'This is not a valid JSON file. Check the file exported from RC-FloorFEM'));
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(say('โครงสร้างไฟล์ JSON ไม่ถูกต้อง', 'The JSON file does not have the expected structure'));
  }
  const obj = parsed as Partial<RcTopColumnsV1>;
  if (obj.schema !== 'buildsmart.rc-columns.v1') {
    throw new Error(
      say(`รูปแบบ schema ไม่รองรับ (พบ "${String(obj.schema || '-')}" ต้องเป็น "buildsmart.rc-columns.v1")`, `Unsupported schema: found "${String(obj.schema || '-')}", expected "buildsmart.rc-columns.v1"`)
    );
  }
  if (!Array.isArray(obj.columns) || obj.columns.length < 2) {
    throw new Error(say('ต้องมีพิกัดเสาอย่างน้อย 2 ต้นในไฟล์ rc-columns.v1.json', 'The rc-columns.v1.json file needs at least 2 columns'));
  }
  const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e5;
  const columns = obj.columns.map((c, i): RcColumnImportItem => {
    if (!c || !isCoord(c.x) || !isCoord(c.y)) {
      throw new Error(say(`พิกัดเสาลำดับที่ ${i + 1} ไม่ใช่ตัวเลขที่ถูกต้อง`, `Column ${i + 1} has invalid coordinates`));
    }
    const id = String(c.id ?? `C${i + 1}`).slice(0, 40);
    return { ...c, id, label: String(c.label ?? id).slice(0, 40), x: c.x, y: c.y };
  });
  const xs = columns.map((c) => c.x);
  const ys = columns.map((c) => c.y);
  const b = obj.planBounds;
  const planBounds =
    b && isCoord(b.minX) && isCoord(b.minY) && isCoord(b.maxX) && isCoord(b.maxY) && b.maxX > b.minX && b.maxY > b.minY
      ? b
      : { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  return {
    ...(obj as RcTopColumnsV1),
    projectName: String(obj.projectName ?? 'RC-FloorFEM').slice(0, 120),
    storeyName: String(obj.storeyName ?? '-').slice(0, 40),
    elevationM: isCoord(obj.elevationM) ? obj.elevationM : 0,
    columns,
    planBounds,
  };
}

/** Roof inputs that stand on the imported columns: their plan, their level and their coordinates */
export function roofOnColumns(inp: RoofInputs, rc: RcTopColumnsV1): RoofInputs {
  const { minX, minY, maxX, maxY } = rc.planBounds;
  // The columns of an L or T roof include those under the wing
  const wing = inp.roofType === 'L' || inp.roofType === 'T' ? (inp.wingL ?? 5) : 0;
  return {
    ...inp,
    projectName: `${rc.projectName} (${rc.storeyName})`,
    W: Math.max(3, Number((maxX - minX - wing).toFixed(3))),
    L: Math.max(4, Number((maxY - minY).toFixed(3))),
    planOrigin: { x: minX, y: minY, z: rc.elevationM },
    customSupports: rc.columns.map((c) => ({
      id: c.id,
      label: c.label,
      x: Number((c.x - minX).toFixed(4)),
      y: Number((c.y - minY).toFixed(4)),
    })),
    importedFromLabel: `${rc.storeyName} · ${rc.columns.length} ต้น`,
    ...(inp.roofType === 'free' && {
      outline: [[0, 0], [maxX - minX, 0], [maxX - minX, maxY - minY], [0, maxY - minY]].map(([x, y]) => ({ x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) })),
    }),
    supportOverrides: {},
    memberOverrides: {},
  };
}
