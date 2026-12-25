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

  it('computes BOQ with 7% cutting waste, 6m bar count, and valid CSV output', async () => {
    const { computeRoofBOQ, buildBoqCSV } = await import('../boqEngine');
    const roofModel = buildRoofModel(BASE_ROOF_INPUT);
    const roofRes = solve3DFEM(roofModel);
    const boq = computeRoofBOQ(roofRes);

    expect(boq.rows.length).toBeGreaterThan(0);
    expect(boq.totalWithWasteM).toBeCloseTo(boq.totalNetLengthM * 1.07, 2);
    expect(boq.totalBars6m).toBeGreaterThan(0);

    const csv = buildBoqCSV(boq);
    expect(csv).toContain('Section,Groups,NetLength_m');
    expect(csv).toContain('"TOTAL"');
  });
});

