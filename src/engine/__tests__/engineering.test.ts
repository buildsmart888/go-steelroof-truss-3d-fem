import { describe, expect, it } from 'vitest';
import { checkAISC360 } from '../aisc360';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM, type RoofModel } from '../fem3dSolver';
import { DEFAULT_ROOF_SECS, DEFAULT_TRUSS_SECS, SEC_MAP, STEEL_GRADES } from '../sections';
import { buildTrussModel, exportTrussReactionsV1, solve2DTruss } from '../truss2dSolver';
import type { RoofInputs, TrussInputs } from '../../types/steel';

const BASE_ROOF_INPUT: RoofInputs = {
  projectName: 'Benchmark Gable 8x12m',
  roofType: 'gable',
  W: 8.0,
  L: 12.0,
  slopeDeg: 25,
  oh: 0.8,
  rafSp: 1.2,
  colSp: 4.0,
  enablePurlin: true,
  purSp: 1.0,
  diagStrut: false,
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 30,
  wl: 50,
  sections: { ...DEFAULT_ROOF_SECS },
};

const BASE_TRUSS_INPUT: TrussInputs = {
  projectName: 'Benchmark Pratt 12m',
  type: 'pratt',
  modelMode: 'frame',
  support: 'pin-roller',
  span: 12.0,
  rise: 2.0,
  edgeH: 0.5,
  curveTop: 0,
  curveBot: 0,
  panels: 8,
  oh: 0.5,
  spacing: 4.0,
  nBays: 3,
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 30,
  wl: 50,
  ptTop: 0,
  ptBot: 0,
  sections: { ...DEFAULT_TRUSS_SECS },
};

describe('AISC 360-22 Design Checks (LTB, Local Buckling, Cold-Formed, Pipe Shear)', () => {
  it('reduces flexural capacity Mn via LTB when unbraced length Lb > Lp on open H-beam', () => {
    const sec = SEC_MAP['H-200x100x5.5x8'];
    const grade = STEEL_GRADES.SS400;
    const forces = { Pu: 0, Mux: 1000, Muy: 0, Vu: 100, M1: 0, M2: 0 };

    const braced = checkAISC360({ group: 'rafter', L: 6.0, unbracedLbM: 0.5 }, sec, forces, grade, 'LRFD', 0);
    const unbraced = checkAISC360({ group: 'rafter', L: 6.0, unbracedLbM: 6.0 }, sec, forces, grade, 'LRFD', 0);

    expect(braced.MnLTBReduction).toBeCloseTo(1.0, 2);
    expect(unbraced.MnLTBReduction).toBeLessThan(0.75);
    expect(unbraced.Mcx).toBeLessThan(braced.Mcx);
  });

  it('applies conservative AISI S100 effective-section reduction for G450 cold-formed purlins', () => {
    const sec = SEC_MAP['GC-100x50x15x1.2'];
    const grade = STEEL_GRADES.SS400;
    const forces = { Pu: 0, Mux: 100, Muy: 0, Vu: 50, M1: 0, M2: 0 };
    const fullPlasticMcx = (0.9 * (sec.FyOvr || grade.Fy) * sec.Zx) / 100;
    const chk = checkAISC360({ group: 'purlin', L: 4.0, unbracedLbM: 0 }, sec, forces, grade, 'LRFD', 0);

    expect(chk.Mcx).toBeLessThan(fullPlasticMcx);
  });

  it('uses 0.5*Ag shear area for circular PIPE sections (AISC G6)', () => {
    const sec = SEC_MAP['PIPE-114.3x3.6'];
    const grade = STEEL_GRADES.SS400;
    const chk = checkAISC360(
      { group: 'king', L: 3.0 },
      sec,
      { Pu: -500, Mux: 0, Muy: 0, Vu: 100, M1: 0, M2: 0 },
      grade,
      'LRFD',
      0
    );
    const expectedVc = 0.9 * 0.6 * grade.Fy * (0.5 * sec.A);
    expect(chk.Vc).toBeCloseTo(expectedVc, 1);
  });
});

describe('3D Space Frame FEM Solver Verification', () => {
  it('matches analytical midspan deflection 5*w*L^4 / (384*E*I) for a simply-supported single-element beam', () => {
    const sec = SEC_MAP['BOX-100x50x3.2'];
    const L = 4.0;
    const model: RoofModel = {
      inp: { ...BASE_ROOF_INPUT, dlRoof: 0, dlCeil: 0, ll: 0, wl: 0 },
      nodes: [
        { id: 0, x: 0, y: 0, z: 0 },
        { id: 1, x: L, y: 0, z: 0 },
      ],
      supports: [
        { id: 'S1', nodeId: 0, x: 0, y: 0, z: 0, fixRx: true },
        { id: 'S2', nodeId: 1, x: L, y: 0, z: 0 },
      ],
      elems: [
        { id: 'B1', group: 'eave', n1: 0, n2: 1, L, secId: sec.id, tribW: 0, designSpan: L },
      ],
    };

    const res = solve3DFEM(model);
    expect(res.stability.isStable).toBe(true);

    // Analytical midspan deflection under self-weight w (kg/m)
    const E = STEEL_GRADES.SS400.E * 1e4; // kg/m^2
    const I = sec.Ix * 1e-8;              // m^4
    const expectedDeflCm = ((5 * sec.w * Math.pow(L, 4)) / (384 * E * I)) * 100;
    const actualDeflCm = res.elemResults[0].chk.deflCm;
    expect(actualDeflCm).toBeCloseTo(expectedDeflCm, 3);

    // Analytical simply-supported midspan moment w*L^2 / 8
    const expectedMidM = (sec.w * L * L) / 8;
    expect(res.elemResults[0].byCase['DL'].Mux).toBeCloseTo(expectedMidM, 1);
  });

  it('detects unstable mechanism when supports are missing', () => {
    const model = buildRoofModel(BASE_ROOF_INPUT);
    model.supports = []; // Remove all supports -> rigid body mechanism
    const res = solve3DFEM(model);
    expect(res.stability.isStable).toBe(false);
    expect(res.stability.singularDofCount).toBeGreaterThan(0);
    expect(res.stability.warnings.length).toBeGreaterThan(0);
  });

  it('generates horizontal wind thrust on sloped lean-to roof under normal wind pressure', () => {
    const model = buildRoofModel({ ...BASE_ROOF_INPUT, roofType: 'leanto', slopeDeg: 30, wl: 60 });
    const res = solve3DFEM(model);
    expect(res.stability.isStable).toBe(true);

    const sumRxWp = Object.values(res.reactionsByCase['Wp']).reduce((s, r) => s + r.Rx, 0);
    expect(Math.abs(sumRxWp)).toBeGreaterThan(50);
  });

  it('exports valid buildsmart.roof-reactions.v1 JSON matching total vertical equilibrium', () => {
    const model = buildRoofModel(BASE_ROOF_INPUT);
    const res = solve3DFEM(model);
    const exported = exportRoofReactionsV1(model, res);

    expect(exported.schema).toBe('buildsmart.roof-reactions.v1');
    expect(exported.supports.length).toBe(model.supports.length);
    expect(exported.totals.totalServiceDownKgf).toBeGreaterThan(res.totalWeightKg);
  });
});

describe('2D Truss & Frame Solver Verification', () => {
  it('captures local top-chord bending moment in frame mode and satisfies vertical equilibrium', () => {
    const model = buildTrussModel(BASE_TRUSS_INPUT);
    const res = solve2DTruss(model);

    expect(res.stability.isStable).toBe(true);
    const maxTopChordM = Math.max(
      ...res.memberResults.filter((m) => m.group === 'tc').map((m) => m.M)
    );
    expect(maxTopChordM).toBeGreaterThan(10);

    const exported = exportTrussReactionsV1(model, res);
    expect(exported.schema).toBe('buildsmart.roof-reactions.v1');
    expect(exported.supports.length).toBe(BASE_TRUSS_INPUT.nBays * 2);
    expect(exported.totals.totalServiceDownKgf).toBeGreaterThan(res.weightTotal);
  });
});

describe('DXF & BOQ Exporters Verification', () => {
  it('generates AutoCAD R12 DXF with LAYER table, labels, and support callouts', async () => {
    const { buildRoofDXF, buildTrussDXF } = await import('../dxfExporter');
    const roofModel = buildRoofModel(BASE_ROOF_INPUT);
    const roofRes = solve3DFEM(roofModel);
    const dxf2d = buildRoofDXF(roofModel, roofRes, false);

    expect(dxf2d).toContain('AC1009');
    expect(dxf2d).toContain('S_RAFTER');
    expect(dxf2d).toContain('S_SUPPORTS');
    expect(dxf2d).toContain('Rz=');
    expect(dxf2d).toContain('EOF');

    const trussModel = buildTrussModel(BASE_TRUSS_INPUT);
    const trussRes = solve2DTruss(trussModel);
    const trussDxf = buildTrussDXF(trussModel, trussRes, false);
    expect(trussDxf).toContain('S_TRUSS_TOP_CHORD');
    expect(trussDxf).toContain('RL=');
  });

  it('cuts every piece from 6 m bars and writes valid CSV', async () => {
    const { computeRoofBOQ, buildBoqCSV } = await import('../boqEngine');
    const roofModel = buildRoofModel(BASE_ROOF_INPUT);
    const roofRes = solve3DFEM(roofModel);
    const boq = computeRoofBOQ(roofModel, roofRes);

    expect(boq.rows.length).toBeGreaterThan(0);
    // Nothing is lost or added: pieces add up to the model, and to the cutting plan
    expect(boq.totalNetLengthM).toBeCloseTo(roofRes.elemResults.reduce((s, e) => s + e.L, 0), 6);
    boq.rows.forEach((r) => {
      expect(r.plan.reduce((s, p) => s + p.count * p.cuts.reduce((a, c) => a + c, 0), 0)).toBeCloseTo(r.netLengthM, 6);
      r.plan.forEach((p) => expect(p.cuts.reduce((a, c) => a + c, 0)).toBeLessThanOrEqual(6 + 1e-5));
      expect(r.estCostThb).toBeCloseTo(r.bars6m * 6 * r.sec.w * r.sec.priceKg, 6);
    });
    expect(boq.totalBars6m).toBeGreaterThan(0);

    const csv = buildBoqCSV(boq);
    expect(csv).toContain('Section,Groups,Pieces,NetLength_m,Bars6m');
    expect(csv).toContain('"TOTAL"');
  });

  it('counts bars by piece: four 3.5 m rafters need four bars, not three', async () => {
    const { cutBars, splitRun, computeTrussBOQ } = await import('../boqEngine');
    expect(cutBars([3.5, 3.5, 3.5, 3.5])).toEqual([{ count: 4, cuts: [3.5] }]);
    expect(cutBars([2, 4, 2, 4])).toEqual([{ count: 2, cuts: [4, 2] }]);
    // A 12 m eave on columns every 4 m is joined over the columns, a 14 m rafter wherever the bar ends
    expect(splitRun({ stations: [0, 4, 8, 12], joints: [true, true, true, true] })).toEqual({ pieces: [4, 4, 4], splices: 0 });
    expect(splitRun({ stations: [0, 14], joints: [false, false] })).toEqual({ pieces: [6, 6, 2], splices: 2 });
    const tm = buildTrussModel(BASE_TRUSS_INPUT);
    const tr = solve2DTruss(tm);
    const boq = computeTrussBOQ(tm, tr);
    expect(boq.totalNetLengthM).toBeCloseTo(tr.memberResults.reduce((s, m) => s + m.L, 0) * tm.inp.nBays, 6);
  });

  it('imports buildsmart.rc-columns.v1 and exports reactions back at exact RC world coordinates', async () => {
    const { parseRcTopColumnsJSON } = await import('../rcColumnsImport');
    const raw = JSON.stringify({
      schema: 'buildsmart.rc-columns.v1',
      exportedAt: '2026-12-25T10:00:00.000Z',
      sourceApp: 'rc-floorfem-aci318-25',
      projectName: '2-Storey House',
      storeyId: 'ST_2F',
      storeyName: 'ชั้น 2',
      elevationM: 3.2,
      units: { length: 'm' },
      planBounds: { minX: 2, minY: 3, maxX: 10, maxY: 13 },
      columns: [
        { id: 'C1', label: 'C1', x: 2, y: 3 },
        { id: 'C2', label: 'C2', x: 10, y: 3 },
        { id: 'C3', label: 'C3', x: 2, y: 8 },
        { id: 'C4', label: 'C4', x: 10, y: 8 },
        { id: 'C5', label: 'C5', x: 2, y: 13 },
        { id: 'C6', label: 'C6', x: 10, y: 13 },
      ],
    });
    const parsed = parseRcTopColumnsJSON(raw);
    const { minX, minY, maxX, maxY } = parsed.planBounds;
    const model = buildRoofModel({
      ...BASE_ROOF_INPUT,
      W: maxX - minX,
      L: maxY - minY,
      planOrigin: { x: minX, y: minY },
      customSupports: parsed.columns.map((c) => ({
        id: c.id,
        label: c.label,
        x: c.x - minX,
        y: c.y - minY,
      })),
    });
    const res = solve3DFEM(model);
    expect(res.stability.isStable).toBe(true);
    expect(model.supports.length).toBe(6);

    const exported = exportRoofReactionsV1(model, res);
    expect(exported.planBounds.minX).toBeCloseTo(2, 3);
    expect(exported.planBounds.minY).toBeCloseTo(3, 3);
    expect(exported.planBounds.maxX).toBeCloseTo(10, 3);
    expect(exported.planBounds.maxY).toBeCloseTo(13, 3);
    expect(exported.supports.some((s) => s.label === 'C3' && Math.abs(s.x - 2) < 0.01 && Math.abs(s.y - 8) < 0.01)).toBe(true);
  });
});

describe('Parity: All 6 Roof Shapes, 3D Purlins, Auto-Pass & IFC4 BIM', () => {
  it('builds complete Hip roof with end/side jack rafters and 3D purlins cleanly connected and stable', () => {
    const model = buildRoofModel({ ...BASE_ROOF_INPUT, roofType: 'hip', enablePurlin: true, purSp: 1.0 });
    const res = solve3DFEM(model);

    expect(res.stability.isStable).toBe(true);
    const purlins = model.elems.filter((e) => e.group === 'purlin');
    const hips = model.elems.filter((e) => e.group === 'hip');
    const rafters = model.elems.filter((e) => e.group === 'rafter');
    expect(purlins.length).toBeGreaterThan(8);
    expect(hips.length).toBeGreaterThanOrEqual(4);
    expect(rafters.length).toBeGreaterThan(16);
  });

  it('builds and solves Manila, L-Shape, and T-Shape roofs with full 3D stability', () => {
    for (const shape of ['manila', 'L', 'T'] as const) {
      const model = buildRoofModel({
        ...BASE_ROOF_INPUT,
        roofType: shape,
        wingW: 4.0,
        wingL: 5.0,
        manilaRatio: 60,
        enablePurlin: true,
      });
      const res = solve3DFEM(model);
      expect(res.stability.isStable, `Shape ${shape} should be stable`).toBe(true);
      expect(res.elemResults.length).toBeGreaterThan(20);
      if (shape === 'L' || shape === 'T') {
        expect(model.elems.some((e) => e.group === 'valley')).toBe(true);
      }
    }
  });

  it('auto-optimizes under-designed roof and truss sections to pass AISC 360-22', async () => {
    const { autoOptimizeRoofSections } = await import('../fem3dSolver');
    const { autoOptimizeTrussSections } = await import('../truss2dSolver');

    const weakRoof: RoofInputs = {
      ...BASE_ROOF_INPUT,
      roofType: 'hip',
      dlRoof: 45,
      ll: 50,
      sections: {
        ...DEFAULT_ROOF_SECS,
        eave: 'C-100x50x20x2.3',
        rafter: 'C-75x45x15x2.3',
        hip: 'C-100x50x20x2.3',
      },
    };
    const roofOpt = autoOptimizeRoofSections(weakRoof);
    expect(roofOpt.maxDC).toBeLessThanOrEqual(1.0);
    expect(roofOpt.changedGroups.length).toBeGreaterThan(0);

    const weakTruss: TrussInputs = {
      ...BASE_TRUSS_INPUT,
      span: 14,
      sections: {
        tc: 'BOX-50x50x2.3',
        bc: 'BOX-50x50x2.3',
        vt: 'L-50x50x4',
        dg: 'L-50x50x4',
      },
    };
    const trussOpt = autoOptimizeTrussSections(weakTruss);
    expect(trussOpt.maxDC).toBeLessThanOrEqual(1.0);
    expect(trussOpt.changedGroups.length).toBeGreaterThan(0);
  });

  it('generates valid openBIM IFC4 STEP (.ifc) file for both Roof and Truss', async () => {
    const { generateSteelIFC4 } = await import('../ifcExporter');
    const roofModel = buildRoofModel({ ...BASE_ROOF_INPUT, roofType: 'hip' });
    const roofRes = solve3DFEM(roofModel);
    const roofIfc = generateSteelIFC4({ mode: 'roof', roofModel, roofResult: roofRes });

    expect(roofIfc).toContain('ISO-10303-21;');
    expect(roofIfc).toContain("FILE_SCHEMA(('IFC4'))");
    expect(roofIfc).toContain('IFCBEAM(');
    expect(roofIfc).toContain('IFCCOLUMN(');
    expect(roofIfc).toContain('END-ISO-10303-21;');

    const trussModel = buildTrussModel(BASE_TRUSS_INPUT);
    const trussRes = solve2DTruss(trussModel);
    const trussIfc = generateSteelIFC4({ mode: 'truss', trussModel, trussResult: trussRes });
    expect(trussIfc).toContain('IFCBEAM(');
    expect(trussIfc).toContain('IFCCOLUMN(');
  });

  it('extends Hip roof overhangs on all 4 sides & corners with continuous 360-degree purlins', () => {
    const inp: RoofInputs = { ...BASE_ROOF_INPUT, roofType: 'hip', W: 8, L: 12, oh: 0.8, enablePurlin: true };
    const model = buildRoofModel(inp);
    const res = solve3DFEM(model);
    expect(res.stability.isStable).toBe(true);
    expect(res.maxDC).toBeLessThanOrEqual(1.0);

    // Verify all 4 outer hip overhang corner nodes exist at (-oh, -oh), (W+oh, -oh), (-oh, L+oh), (W+oh, L+oh)
    const hasCorner = (cx: number, cy: number) =>
      model.nodes.some((n) => Math.abs(n.x - cx) < 0.02 && Math.abs(n.y - cy) < 0.02);
    expect(hasCorner(-0.8, -0.8)).toBe(true);
    expect(hasCorner(8.8, -0.8)).toBe(true);
    expect(hasCorner(-0.8, 12.8)).toBe(true);
    expect(hasCorner(8.8, 12.8)).toBe(true);

    // Verify front & rear fascia purlins exist at y = -0.8 and y = 12.8
    const purlins = model.elems.filter((e) => e.group === 'purlin');
    const hasFrontFascia = purlins.some((e) => Math.abs(model.nodes[e.n1].y + 0.8) < 0.02 && Math.abs(model.nodes[e.n2].y + 0.8) < 0.02);
    const hasRearFascia = purlins.some((e) => Math.abs(model.nodes[e.n1].y - 12.8) < 0.02 && Math.abs(model.nodes[e.n2].y - 12.8) < 0.02);
    expect(hasFrontFascia).toBe(true);
    expect(hasRearFascia).toBe(true);
  });

  it('generates full KaTeX step-by-step calculation book with equation substitution for every group', async () => {
    const { buildSteelFullCalcReportHTML } = await import('../steelReportGenerator');
    const model = buildRoofModel({ ...BASE_ROOF_INPUT, roofType: 'hip' });
    const res = solve3DFEM(model);
    const ex = exportRoofReactionsV1(model, res);
    const html = buildSteelFullCalcReportHTML({
      mode: 'roof',
      roofModel: model,
      roofResult: res,
      exchange: ex,
      detailed: true,
    });

    expect(html).toContain('katex');
    expect(html).toContain('AISC Eq. H1-1');
    expect(html).toContain('แปหลังคา (Purlin)');
    expect(html).toContain('จันทัน');
    expect(html).toContain('ตะเฆ้สัน');
    expect(html).toContain('อกไก่');
  });
});


