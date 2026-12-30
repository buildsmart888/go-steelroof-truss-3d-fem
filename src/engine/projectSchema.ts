import { say } from '../i18n/text';
import { readBookSetup } from './bookSetup';
import type { BaseInputs, FloorEdits, RoofEdge, RoofInputs, SecondaryTruss, SuiteProjectState, TrussBracing, TrussCantilever, TrussInputs, TrussPurlins } from '../types/steel';
import { APP_VERSION, ENGINE_REV } from '../version';
import { BASE_LIMITS, DEFAULT_BASE } from './baseConnection';
import { MEMBER_KEY } from './memberKey';
import { DEFAULT_SUPPORT_K } from './roofSupports';
import { DEFAULT_SECONDARY } from './secondaryTruss';
import { DEFAULT_ROOF_SECS, DEFAULT_TRUSS_SECS, isRod, RODS_ROUND, SEC_MAP } from './sections';
import { BRACE_SECTIONS, DEFAULT_BRACING, DEFAULT_PURLINS, PURLIN_SECTIONS, RAFTER_SECTIONS, STRUT_SECTIONS } from './trussSystem';

/** Everything that enters the app from a file, the cloud or local storage passes through this module. */

export interface NumLimit {
  min: number;
  max: number;
  int?: boolean;
}

const LOAD: NumLimit = { min: 0, max: 1000 };

export const ROOF_LIMITS = {
  W: { min: 3, max: 40 },
  L: { min: 4, max: 80 },
  wingW: { min: 2.5, max: 40 },
  wingL: { min: 3, max: 40 },
  manilaRatio: { min: 30, max: 80 },
  slopeDeg: { min: 5, max: 55 },
  oh: { min: 0, max: 3 },
  rafSp: { min: 0.6, max: 4 },
  colSp: { min: 2, max: 12 },
  purSp: { min: 0.4, max: 3 },
  rafterMax: { min: 1.5, max: 8 },
  dlRoof: LOAD,
  dlCeil: LOAD,
  ll: LOAD,
  wl: LOAD,
  supportK: { min: 10, max: 100000 },
  sagRods: { min: 0, max: 2, int: true },
  eaveH: { min: 2, max: 40 },
} satisfies Partial<Record<keyof RoofInputs, NumLimit>>;

export const TRUSS_LIMITS = {
  span: { min: 4, max: 60 },
  rise: { min: 0.5, max: 15 },
  edgeH: { min: 0, max: 6 },
  curveTop: { min: 0, max: 10 },
  curveBot: { min: 0, max: 10 },
  panels: { min: 4, max: 20, int: true },
  oh: { min: 0, max: 3 },
  spacing: { min: 1, max: 12 },
  nBays: { min: 1, max: 20, int: true },
  dlRoof: LOAD,
  dlCeil: LOAD,
  ll: LOAD,
  wl: LOAD,
  ptTop: { min: 0, max: 20000 },
  ptBot: { min: 0, max: 20000 },
  bcBraceM: { min: 0, max: 60 },
  eaveH: { min: 2, max: 40 },
} satisfies Partial<Record<keyof TrussInputs, NumLimit>>;

export const CANTILEVER_LIMITS = {
  left: { min: 0, max: 4, int: true },
  right: { min: 0, max: 4, int: true },
  width: { min: 0.4, max: 3 },
} satisfies Record<keyof TrussCantilever, NumLimit>;

export const DEFAULT_CANTILEVER: TrussCantilever = { left: 1, right: 1, width: 1 };

export const SECONDARY_LIMITS = {
  depth: { min: 0.2, max: 3 },
  panels: { min: 2, max: 20, int: true },
  every: { min: 1, max: 10, int: true },
  bcBraceM: { min: 0, max: 12 },
} satisfies Partial<Record<keyof SecondaryTruss, NumLimit>>;

export const PURLIN_LIMITS = {
  spacing: { min: 0.3, max: 3 },
  sagRods: { min: 0, max: 2, int: true },
} satisfies Partial<Record<keyof TrussPurlins, NumLimit>>;

export const BRACING_LIMITS = {
  bays: { min: 1, max: 19, int: true },
  every: { min: 1, max: 10, int: true },
  vertEvery: { min: 1, max: 10, int: true },
} satisfies Partial<Record<keyof TrussBracing, NumLimit>>;

/** Above this many members a solve would freeze the page for several seconds. */
export const MAX_ROOF_MEMBERS = 6000;

export const INITIAL_ROOF: RoofInputs = {
  projectName: 'Hip Roof 8x12m',
  engineer: '',
  licenseNo: '',
  roofType: 'hip',
  W: 8.0,
  L: 12.0,
  wingW: 4.0,
  wingL: 5.0,
  manilaRatio: 60,
  slopeDeg: 25,
  oh: 0.8,
  rafSp: 1.2,
  colSp: 4.0,
  enablePurlin: true,
  purSp: 1.0,
  diagStrut: false,
  gridBeams: false,
  rafterBeam: false,
  rafterMax: 3,
  sagRods: 0,
  purlinUplift: 'lb',
  windByFace: true,
  eaveH: 4,
  terrain: 'urban',
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 50,
  wl: 60,
  sections: { ...DEFAULT_ROOF_SECS },
  supportMode: 'pin',
  supportK: DEFAULT_SUPPORT_K,
  supportOverrides: {},
  memberOverrides: {},
};

export const INITIAL_TRUSS: TrussInputs = {
  projectName: 'Pratt Truss 12m',
  engineer: '',
  licenseNo: '',
  type: 'pratt',
  modelMode: 'frame',
  support: 'pin-roller',
  span: 12.0,
  rise: 2.0,
  edgeH: 0.5,
  curveTop: 0,
  curveBot: 0,
  panels: 8,
  oh: 0.6,
  spacing: 4.0,
  nBays: 4,
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 50,
  wl: 60,
  ptTop: 0,
  ptBot: 0,
  bcBraceM: 3,
  windByFace: true,
  eaveH: 4,
  terrain: 'urban',
  sections: { ...DEFAULT_TRUSS_SECS },
};

const SUPPORT_TYPES = ['pin', 'rollerX', 'rollerY', 'rollerXY', 'spring'] as const;

type Raw = Record<string, unknown>;
const asObj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});

const toNum = (v: unknown): number =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;

export function clampNum(v: number, lim: NumLimit): number {
  const c = Math.min(lim.max, Math.max(lim.min, v));
  return lim.int ? Math.round(c) : c;
}

const text = (v: unknown, fallback: string, max = 160): string => (typeof v === 'string' ? v.slice(0, max) : fallback);

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Copies limited numeric fields; records every field whose stored value had to change. */
function readNumbers<T extends object>(raw: Raw, base: T, limits: Record<string, NumLimit>, issues: string[]): T {
  const out = { ...base } as Raw;
  for (const [key, lim] of Object.entries(limits)) {
    if (raw[key] === undefined || raw[key] === null) continue;
    const n = toNum(raw[key]);
    if (!Number.isFinite(n)) {
      issues.push(key);
      continue;
    }
    const c = clampNum(n, lim);
    if (c !== n) issues.push(key);
    out[key] = c;
  }
  return out as T;
}

function readSections<T extends Record<string, string>>(raw: unknown, base: T, issues: string[]): T {
  const src = asObj(raw);
  const out: Record<string, string> = { ...base };
  for (const key of Object.keys(base)) {
    const v = src[key];
    if (v === undefined) continue;
    if (typeof v === 'string' && Object.hasOwn(SEC_MAP, v)) out[key] = v;
    else issues.push(`sections.${key}`);
  }
  return out as T;
}

function readBase(rawIn: unknown, issues: string[]): BaseInputs | undefined {
  if (rawIn === undefined || rawIn === null) return undefined;
  const raw = asObj(rawIn);
  const out = readNumbers(raw, DEFAULT_BASE, BASE_LIMITS, issues);
  out.boltD = ([12, 16, 20, 24, 30] as const).find((d) => d === toNum(raw.boltD)) ?? DEFAULT_BASE.boltD;
  out.nBolts = toNum(raw.nBolts) === 2 ? 2 : 4;
  out.boltGrade = oneOf(raw.boltGrade, ['SS400', '8.8'] as const, 'SS400');
  out.anchorReinf = raw.anchorReinf === true;
  return out;
}

export const MAX_CORNERS = 60;
/** Size of the box around a free outline */
export function outlineBox(outline: RoofEdge[]): { W: number; L: number } {
  const span = (v: number[]) => Math.round((Math.max(...v) - Math.min(...v)) * 100) / 100;
  return { W: span(outline.map((p) => p.x)), L: span(outline.map((p) => p.y)) };
}

function readOutline(rawIn: unknown, issues: string[]): RoofEdge[] | undefined {
  if (rawIn === undefined || rawIn === null) return undefined;
  const list = Array.isArray(rawIn) ? rawIn.map(asObj) : [];
  const ok = (v: unknown) => Number.isFinite(toNum(v)) && Math.abs(toNum(v)) <= 500;
  if (list.length < 3 || list.length > MAX_CORNERS || !list.every((p) => ok(p.x) && ok(p.y))) {
    issues.push('outline');
    return undefined;
  }
  const out = list.map((p) => {
    const edge: RoofEdge = { x: toNum(p.x), y: toNum(p.y) };
    if (p.gable === true) edge.gable = true;
    const slope = toNum(p.slopeDeg);
    if (Number.isFinite(slope)) edge.slopeDeg = clampNum(slope, ROOF_LIMITS.slopeDeg);
    return edge;
  });
  const { W, L } = outlineBox(out);
  if (W < 2 || L < 2 || W > 120 || L > 120) {
    issues.push('outline');
    return undefined;
  }
  return out;
}

export function sanitizeRoofInputs(rawIn: unknown, issues: string[] = []): RoofInputs {
  const raw = asObj(rawIn);
  const base = INITIAL_ROOF;
  const out = readNumbers(raw, base, ROOF_LIMITS, issues);
  out.projectName = text(raw.projectName, base.projectName ?? '');
  out.engineer = text(raw.engineer, '');
  out.licenseNo = text(raw.licenseNo, '');
  out.roofType = oneOf(raw.roofType, ['leanto', 'gable', 'hip', 'manila', 'L', 'T', 'free'] as const, base.roofType);
  const outline = readOutline(raw.outline, issues);
  if (outline) out.outline = outline;
  if (out.roofType === 'free') {
    if (outline) Object.assign(out, outlineBox(outline));
    else {
      issues.push('outline');
      out.roofType = base.roofType;
    }
  }
  out.method = oneOf(raw.method, ['LRFD', 'ASD'] as const, base.method);
  out.loadCode = oneOf(raw.loadCode, ['thai2566', 'aisc', 'both'] as const, base.loadCode);
  out.steelGrade = oneOf(raw.steelGrade, ['SS400', 'A36', 'SS490', 'SM490'] as const, base.steelGrade);
  out.enablePurlin = typeof raw.enablePurlin === 'boolean' ? raw.enablePurlin : base.enablePurlin;
  out.diagStrut = typeof raw.diagStrut === 'boolean' ? raw.diagStrut : base.diagStrut;
  out.gridBeams = raw.gridBeams === true;
  (['gridX', 'gridY'] as const).forEach((k) => {
    if (raw[k] === undefined) return;
    const bays = Array.isArray(raw[k]) ? raw[k].map(toNum).filter((v) => v >= 0.5 && v <= 40).slice(0, 40) : [];
    if (bays.length) out[k] = bays;
    else issues.push(k);
  });
  if (raw.floorEdits !== undefined) {
    const src = asObj(raw.floorEdits);
    const read = (key: string, size: number) =>
      (Array.isArray(src[key]) ? src[key] : []).slice(0, 300).filter((v): v is number[] => {
        const ok = Array.isArray(v) && v.length === size && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000)
          && (size === 2 || Math.hypot(v[2] - v[0], v[3] - v[1]) > 0.05);
        if (!ok) issues.push('floorEdits');
        return ok;
      });
    const edits = { cut: read('cut', 4), add: read('add', 4), postOff: read('postOff', 2), postOn: read('postOn', 2) } as FloorEdits;
    if (Object.values(edits).some((l) => l.length)) out.floorEdits = edits;
  }
  out.rafterBeam = raw.rafterBeam === true;
  out.purlinUplift = oneOf(raw.purlinUplift, ['lb', 'R'] as const, 'lb');
  out.windByFace = typeof raw.windByFace === 'boolean' ? raw.windByFace : true;
  out.terrain = oneOf(raw.terrain, ['urban', 'open'] as const, 'urban');
  out.sections = readSections(raw.sections, DEFAULT_ROOF_SECS, issues);
  out.base = readBase(raw.base, issues);

  out.memberOverrides = {};
  for (const [id, sec] of Object.entries(asObj(raw.memberOverrides))) {
    if (MEMBER_KEY.test(id) && typeof sec === 'string' && Object.hasOwn(SEC_MAP, sec)) out.memberOverrides[id] = sec;
    else issues.push('memberOverrides');
  }

  out.supportMode = oneOf(raw.supportMode, ['pin', 'roller', 'spring'] as const, 'pin');
  out.supportOverrides = {};
  for (const [key, type] of Object.entries(asObj(raw.supportOverrides))) {
    const ok = SUPPORT_TYPES.find((t) => t === type);
    if (/^C@-?\d{1,7},-?\d{1,7}$/.test(key) && ok) out.supportOverrides[key] = ok;
    else issues.push('supportOverrides');
  }

  const inPlan = (n: number) => Number.isFinite(n) && Math.abs(n) <= 1e5;
  const origin = asObj(raw.planOrigin);
  if (inPlan(toNum(origin.x)) && inPlan(toNum(origin.y))) {
    out.planOrigin = { x: toNum(origin.x), y: toNum(origin.y), ...(typeof origin.z === 'number' && inPlan(origin.z) && { z: origin.z }) };
  }
  if (Array.isArray(raw.customSupports)) {
    const cols = raw.customSupports.slice(0, 500).map(asObj);
    const good = cols.filter((c) => inPlan(toNum(c.x)) && inPlan(toNum(c.y)));
    if (good.length !== raw.customSupports.length) issues.push('customSupports');
    out.customSupports = good.map((c, i) => ({
      id: text(c.id, `C${i + 1}`, 40),
      label: text(c.label, text(c.id, `C${i + 1}`, 40), 40),
      x: toNum(c.x),
      y: toNum(c.y),
    }));
    out.importedFromLabel = text(raw.importedFromLabel, '');
  }
  return out;
}

/** A section that has to be one of a list, such as the angles and round bars of the bracing */
function pickSection(v: unknown, list: ReadonlyArray<{ id: string }>, fallback: string, name: string, issues: string[]): string {
  if (list.some((s) => s.id === v)) return v as string;
  issues.push(name);
  return fallback;
}

function readPurlins(v: unknown, issues: string[]): TrussPurlins | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const raw = asObj(v);
  return {
    ...readNumbers(raw, DEFAULT_PURLINS, PURLIN_LIMITS, issues),
    sec: pickSection(raw.sec, PURLIN_SECTIONS, DEFAULT_PURLINS.sec, 'purlins.sec', issues),
    rod: pickSection(raw.rod, RODS_ROUND, DEFAULT_PURLINS.rod, 'purlins.rod', issues),
    rafterSec: pickSection(raw.rafterSec, RAFTER_SECTIONS, DEFAULT_PURLINS.rafterSec, 'purlins.rafterSec', issues),
    uplift: raw.uplift === 'R' ? 'R' : 'lb',
  };
}

function readBracing(v: unknown, issues: string[]): TrussBracing | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const raw = asObj(v);
  return {
    ...readNumbers(raw, DEFAULT_BRACING, BRACING_LIMITS, issues),
    dg: pickSection(raw.dg, isRod(String(raw.dg)) ? RODS_ROUND : BRACE_SECTIONS, DEFAULT_BRACING.dg, 'bracing.dg', issues),
    strut: pickSection(raw.strut, STRUT_SECTIONS, DEFAULT_BRACING.strut, 'bracing.strut', issues),
    vertical: raw.vertical === true,
  };
}

function readCantilever(v: unknown, issues: string[]): TrussCantilever | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const c = readNumbers(asObj(v), DEFAULT_CANTILEVER, CANTILEVER_LIMITS, issues);
  return c.left || c.right ? c : undefined;
}

function readSecondary(v: unknown, issues: string[]): SecondaryTruss | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const raw = asObj(v);
  return {
    ...readNumbers(raw, DEFAULT_SECONDARY, SECONDARY_LIMITS, issues),
    type: oneOf(raw.type, ['pratt', 'howe', 'warren', 'fink'] as const, DEFAULT_SECONDARY.type),
    sections: readSections(raw.sections, DEFAULT_SECONDARY.sections, issues),
  };
}

export function sanitizeTrussInputs(rawIn: unknown, issues: string[] = []): TrussInputs {
  const raw = asObj(rawIn);
  const base = INITIAL_TRUSS;
  const out = readNumbers(raw, base, TRUSS_LIMITS, issues);
  out.projectName = text(raw.projectName, base.projectName ?? '');
  out.engineer = text(raw.engineer, '');
  out.licenseNo = text(raw.licenseNo, '');
  out.type = oneOf(
    raw.type,
    ['pratt', 'howe', 'warren', 'fink', 'flat-pratt', 'mono', 'arch', 'scissors'] as const,
    base.type
  );
  out.modelMode = oneOf(raw.modelMode, ['truss', 'frame'] as const, base.modelMode);
  out.support = oneOf(raw.support, ['pin-roller', 'pin-pin'] as const, base.support);
  out.method = oneOf(raw.method, ['LRFD', 'ASD'] as const, base.method);
  out.loadCode = oneOf(raw.loadCode, ['thai2566', 'aisc', 'both'] as const, base.loadCode);
  out.steelGrade = oneOf(raw.steelGrade, ['SS400', 'A36', 'SS490', 'SM490'] as const, base.steelGrade);
  out.windByFace = typeof raw.windByFace === 'boolean' ? raw.windByFace : true;
  out.terrain = oneOf(raw.terrain, ['urban', 'open'] as const, 'urban');
  out.sections = readSections(raw.sections, DEFAULT_TRUSS_SECS, issues);
  out.cantilever = readCantilever(raw.cantilever, issues);
  out.secondary = readSecondary(raw.secondary, issues);
  out.purlins = readPurlins(raw.purlins, issues);
  out.bracing = readBracing(raw.bracing, issues);
  out.base = readBase(raw.base, issues);
  return out;
}

/** Upper-bound member count, computed without building the model. */
export function estimateRoofMembers(inp: RoofInputs): number {
  const wing = inp.roofType === 'L' || inp.roofType === 'T' ? ((inp.wingW ?? 4) + 2 * inp.oh) * (inp.wingL ?? 5) : 0;
  // A free outline: its own area and a strip of overhang all round
  const own = inp.roofType === 'free' && inp.outline ? inp.outline : null;
  const ring = own ? own.reduce((s, p, i) => {
    const q = own[(i + 1) % own.length];
    return { area: s.area + (p.x * q.y - q.x * p.y) / 2, around: s.around + Math.hypot(q.x - p.x, q.y - p.y) };
  }, { area: 0, around: 0 }) : null;
  const area = ring ? Math.abs(ring.area) + (ring.around + 4 * inp.oh) * inp.oh : (inp.W + 2 * inp.oh) * (inp.L + 2 * inp.oh) + wing;
  const cos = Math.cos((inp.slopeDeg * Math.PI) / 180);
  const cell = Math.max(0.6, inp.rafSp) * (inp.enablePurlin ? inp.purSp * cos : 2);
  return Math.round((2.5 * area) / cell);
}

/** Random identity for a new project */
export const newProjectId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

export interface ParsedProject {
  state: SuiteProjectState;
  /** Fields that were invalid or out of range and have been replaced */
  issues: string[];
  /** The project was last calculated by an engine revision with different results */
  needsRecheck: boolean;
}

export function parseProjectState(rawIn: unknown): ParsedProject {
  const raw = asObj(rawIn);
  const issues: string[] = [];
  const book = readBookSetup(raw.book);
  const roofInp = sanitizeRoofInputs(raw.roofInp, issues);
  if (estimateRoofMembers(roofInp) > MAX_ROOF_MEMBERS) {
    throw new Error(say('แบบจำลองหลังคาใหญ่เกินไป กรุณาเพิ่มระยะจันทันหรือระยะแปในไฟล์ก่อนเปิด', 'The roof model is too large. Widen the rafter or purlin spacing in the file first'));
  }
  return {
    state: {
      version: APP_VERSION,
      projectId: typeof raw.projectId === 'string' && /^[\w-]{8,64}$/.test(raw.projectId) ? raw.projectId : newProjectId(),
      engineRev: ENGINE_REV,
      module: raw.module === 'truss' ? 'truss' : 'roof',
      roofInp,
      trussInp: sanitizeTrussInputs(raw.trussInp, issues),
      ...(book && { book }),
    },
    issues: [...new Set(issues)],
    needsRecheck: raw.engineRev !== ENGINE_REV,
  };
}
