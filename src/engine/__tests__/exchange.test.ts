import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRoofDXF, buildTrussDXF } from '../dxfExporter';
import { dxfText, wrapText } from '../dxfWriter';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from '../fem3dSolver';
import { generateSteelIFC4 } from '../ifcExporter';
import { ifcGuid, stepText } from '../ifcGuid';
import { roofRuns } from '../memberRuns';
import { INITIAL_ROOF, INITIAL_TRUSS, parseProjectState } from '../projectSchema';
import { parseRcTopColumnsJSON, roofOnColumns } from '../rcColumnsImport';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';
import type { RoofInputs, TrussInputs } from '../../types/steel';

const solved = (over: Partial<RoofInputs> = {}) => {
  const model = buildRoofModel({ ...INITIAL_ROOF, ...over });
  return { model, result: solve3DFEM(model) };
};
const solvedTruss = (over: Partial<TrussInputs> = {}) => {
  const model = buildTrussModel({ ...INITIAL_TRUSS, ...over });
  return { model, result: solve2DTruss(model) };
};
const roofIfc = (over: Partial<RoofInputs> = {}, projectId = 'project-a') => {
  const { model, result } = solved(over);
  return { model, result, ifc: generateSteelIFC4({ mode: 'roof', roofModel: model, roofResult: result, projectId, now: new Date('2026-12-29T00:00:00Z') }) };
};
/** Attribute lists of every entity of one type */
const entities = (ifc: string, type: string) => [...ifc.matchAll(new RegExp(`^#(\\d+)=${type}\\((.*)\\);$`, 'gm'))].map((m) => ({ id: m[1], args: m[2] }));
const guids = (ifc: string) => [...ifc.matchAll(/^#\d+=IFC[A-Z0-9]+\('([0-9A-Za-z_$]{22})',#\d+,/gm)].map((m) => m[1]);

describe('IFC ids and text', () => {
  it('makes 22-character ids that repeat for the same text and differ otherwise', () => {
    const ids = Array.from({ length: 5000 }, (_, i) => ifcGuid(`project-a:member:${i}`));
    expect(new Set(ids).size).toBe(5000);
    ids.forEach((g) => expect(g).toMatch(/^[0-3][0-9A-Za-z_$]{21}$/));
    expect(ifcGuid('project-a:member:7')).toBe(ids[7]);
  });

  it('writes Thai, quotes and backslashes the way STEP asks', () => {
    expect(stepText('แป')).toBe('\\X2\\0E410E1B\\X0\\');
    expect(stepText("a'b\\c\nd")).toBe("a''b\\\\c d");
  });
});

describe('IFC4 export', () => {
  it('is plain ASCII, closed, and never refers to a missing entity', () => {
    const { ifc } = roofIfc({ projectName: "บ้านคุณสมชาย's (ก\\ข)" });
    // eslint-disable-next-line no-control-regex
    expect(ifc).toMatch(/^[\x0A\x0D\x20-\x7E]*$/);
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'))");
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
    const defined = new Set([...ifc.matchAll(/^#(\d+)=/gm)].map((m) => m[1]));
    const used = [...ifc.replace(/'(?:[^']|'')*'/g, "''").matchAll(/#(\d+)/g)].map((m) => m[1]);
    expect(used.filter((id) => !defined.has(id))).toEqual([]);
  });

  it('keeps every id between two exports, and shares none between projects', () => {
    const a = guids(roofIfc().ifc);
    expect(a.length).toBeGreaterThan(100);
    expect(new Set(a).size).toBe(a.length);
    expect(guids(roofIfc().ifc)).toEqual(a);
    const b = new Set(guids(roofIfc({}, 'project-b').ifc));
    expect(a.filter((g) => b.has(g))).toEqual([]);
  });

  it('writes one element for each whole member, as a beam or a member and never as a column', () => {
    for (const roofType of ['hip', 'gable', 'L'] as const) {
      const { model, result, ifc } = roofIfc({ roofType });
      expect(entities(ifc, 'IFCBEAM').length + entities(ifc, 'IFCMEMBER').length).toBe(roofRuns(model, result).length);
      expect(entities(ifc, 'IFCCOLUMN')).toEqual([]);
    }
  });

  it('gives the weight of the calculation in the quantities, with real section profiles', () => {
    const { result, ifc } = roofIfc({ enablePurlin: true });
    const kg = entities(ifc, 'IFCQUANTITYWEIGHT').reduce((q, e) => q + Number(e.args.split(',')[3]), 0);
    expect(Math.abs(kg / result.totalWeightKg - 1)).toBeLessThan(0.005);
    expect(ifc).toMatch(/IFC(RECTANGLEHOLLOW|CSHAPE|ISHAPE|LSHAPE|ZSHAPE|USHAPE|CIRCLEHOLLOW)PROFILEDEF\(/);
  });

  it('places the roof at the position and level of the RC columns', () => {
    const at = (ifc: string) => entities(ifc, 'IFCCARTESIANPOINT').map((e) => e.args);
    const moved = roofIfc({ planOrigin: { x: 2, y: 3, z: 6.5 } }).ifc;
    expect(at(moved)).toContain('(2.,3.,6.5)');
    expect(at(roofIfc().ifc)).not.toContain('(2.,3.,6.5)');
  });

  it('exports the truss as one assembly for each bay', () => {
    const { model, result } = solvedTruss();
    const ifc = generateSteelIFC4({ mode: 'truss', trussModel: model, trussResult: result, projectId: 't' });
    expect(entities(ifc, 'IFCELEMENTASSEMBLY')).toHaveLength(model.inp.nBays);
    expect(new Set(guids(ifc)).size).toBe(guids(ifc).length);
  });
});

/** Group codes and values of an ASCII DXF */
const pairs = (dxf: string): [number, string][] => {
  const l = dxf.split('\n');
  return Array.from({ length: Math.floor(l.length / 2) }, (_, i) => [Number(l[2 * i]), l[2 * i + 1]]);
};
const objects = (dxf: string, type: string) => {
  const p = pairs(dxf);
  return p.flatMap(([c, v], i) => {
    if (c !== 0 || v !== type) return [];
    const end = p.findIndex(([d], j) => j > i && d === 0);
    return [new Map(p.slice(i + 1, end))];
  });
};
const thai = (s: string) => s.replace(/\\U\+([0-9A-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

describe('DXF export', () => {
  it('keeps Thai readable on any machine and every value within the R12 limit', () => {
    const { model, result } = solved({ projectName: 'บ้านคุณสมชาย '.repeat(30) });
    const truss = solvedTruss();
    for (const dxf of [buildRoofDXF(model, result, false), buildRoofDXF(model, result, true), buildTrussDXF(truss.model, truss.result, false)]) {
      // eslint-disable-next-line no-control-regex
      expect(dxf).toMatch(/^[\x0A\x20-\x7E]*$/);
      expect(Math.max(...pairs(dxf).map(([, v]) => v.length))).toBeLessThanOrEqual(255);
      expect(pairs(dxf).every(([c]) => Number.isInteger(c))).toBe(true);
    }
    expect(thai(buildRoofDXF(model, result, false))).toContain('บ้านคุณสมชาย');
    expect(thai(buildTrussDXF(truss.model, truss.result, false))).toMatch(/[\u0E00-\u0E7F]{4}/);
  });

  it('dimensions the plan with real DIMENSION entities that read the true size', () => {
    const { model, result } = solved({ W: 9.3, L: 13.7 });
    const dims = objects(buildRoofDXF(model, result, false), 'DIMENSION');
    const value = (d: Map<number, string>) =>
      Number(d.get(50)) === 90 ? Math.abs(Number(d.get(24)) - Number(d.get(23))) : Math.abs(Number(d.get(14)) - Number(d.get(13)));
    const values = dims.map(value);
    expect(values.some((v) => Math.abs(v - 9.3) < 1e-6)).toBe(true);
    expect(values.some((v) => Math.abs(v - 13.7) < 1e-6)).toBe(true);
  });

  it('puts every entity on a layer that is defined', () => {
    const { model, result } = solved();
    const dxf = buildRoofDXF(model, result, false);
    const layers = new Set(objects(dxf, 'LAYER').map((l) => l.get(2)));
    const used = new Set(['LINE', 'TEXT', 'CIRCLE', 'DIMENSION'].flatMap((t) => objects(dxf, t).map((e) => e.get(8))));
    expect([...used].filter((l) => !layers.has(l))).toEqual([]);
  });

  it('escapes text and wraps Thai without splitting a vowel from its consonant', () => {
    expect(dxfText('แป 1^2')).toBe('\\U+0E41\\U+0E1B 1^ 2');
    const lines = wrapText('น้ำหนักบรรทุกที่กระทำต่อโครงหลังคา'.repeat(4), 20);
    expect(lines.join('')).toBe('น้ำหนักบรรทุกที่กระทำต่อโครงหลังคา'.repeat(4));
    lines.forEach((l) => expect(l).not.toMatch(/^[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/));
  });
});

describe('round trip with RC-FloorFEM', () => {
  // Both files are the real exports of the two apps for the two-storey example; RC-FloorFEM keeps the same pair
  const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
  const rc = parseRcTopColumnsJSON(fixture('rc-columns.v1.json'));
  const model = buildRoofModel(roofOnColumns(INITIAL_ROOF, rc));
  const out = exportRoofReactionsV1(model, solve3DFEM(model));

  it('gives one reaction at the exact position, name and level of each column', () => {
    expect(out.supports.map((s) => [s.label, s.x, s.y, s.z])).toEqual(rc.columns.map((c) => [c.label, c.x, c.y, rc.elevationM]));
  });

  it('writes the file that RC-FloorFEM tests its import with', () => {
    const saved = JSON.parse(fixture('roof-reactions.v1.json')) as typeof out;
    expect(out.schema).toBe(saved.schema);
    expect(out.units).toEqual(saved.units);
    expect(out.supports).toHaveLength(saved.supports.length);
    out.supports.forEach((s, i) => {
      const t = saved.supports[i];
      expect(s).toMatchObject({ id: t.id, label: t.label, x: t.x, y: t.y, z: t.z });
      expect(Object.keys(s.unfactored)).toEqual(Object.keys(t.unfactored));
      expect(s.unfactored.DL.fzDownKgf).toBeCloseTo(t.unfactored.DL.fzDownKgf, 1);
      expect(s.unfactored.Lr.fzDownKgf).toBeCloseTo(t.unfactored.Lr.fzDownKgf, 1);
    });
  });

  it('keeps the wing out of the width of an L roof', () => {
    expect(roofOnColumns({ ...INITIAL_ROOF, roofType: 'L', wingL: 4 }, rc).W).toBeCloseTo(rc.planBounds.maxX - rc.planBounds.minX - 4, 6);
  });
});

describe('project id', () => {
  it('stays with a saved project and is made for one that has none', () => {
    const state = { module: 'roof', roofInp: INITIAL_ROOF, trussInp: INITIAL_TRUSS };
    expect(parseProjectState({ ...state, projectId: 'project-1' }).state.projectId).toBe('project-1');
    const [a, b] = [parseProjectState(state), parseProjectState(state)].map((p) => p.state.projectId);
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });
});
