import type { RoofModel } from './fem3dSolver';
import type { RoofAnalysisResult, TrussAnalysisResult, TrussModel } from '../types/steel';

function isoTimestamp(): string {
  return new Date().toISOString().replace(/\.\d+Z$/, '');
}

/**
 * Generates an openBIM IFC4 STEP (.ifc) model of 3D steel roof or multi-bay truss members
 * compatible with SketchUp Pro, Revit, Tekla Structures, and BlenderBIM.
 */
export function generateSteelIFC4(params: {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
}): string {
  const { mode, roofModel, roofResult, trussModel, trussResult } = params;
  const projectName =
    mode === 'roof'
      ? roofModel?.inp.projectName || 'GO SteelRoof 3D'
      : trussModel?.inp.projectName || 'GO SteelTruss 3D';

  let nextId = 100;
  const lines: string[] = [];
  const add = (entity: string): number => {
    const id = nextId++;
    lines.push(`#${id}=${entity};`);
    return id;
  };

  const pOrigin = add('IFCCARTESIANPOINT((0.,0.,0.))');
  const dirZ = add('IFCDIRECTION((0.,0.,1.))');
  const dirX = add('IFCDIRECTION((1.,0.,0.))');
  const worldAx = add(`IFCAXIS2PLACEMENT3D(#${pOrigin},#${dirZ},#${dirX})`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldAx},$)`);
  const subCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${ctx},$,.MODEL_VIEW.,$)`);

  const lenUnit = add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)');
  const areaUnit = add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)');
  const volUnit = add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)');
  const unitAssign = add(`IFCUNITASSIGNMENT((#${lenUnit},#${areaUnit},#${volUnit}))`);

  const ownerHist = add('IFCOWNERHISTORY($,$,$,.NOCHANGE.,$,$,$,0)');
  const project = add(`IFCPROJECT('0GOSTEELROOF0000000001',#${ownerHist},'${projectName.replace(/'/g, '')}',$,$,$,$,(#${ctx}),#${unitAssign})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,#${worldAx})`);
  const site = add(`IFCSITE('0GOSTEELROOF0000000002',#${ownerHist},'Site',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldgPl = add(`IFCLOCALPLACEMENT(#${sitePl},#${worldAx})`);
  const bldg = add(`IFCBUILDING('0GOSTEELROOF0000000003',#${ownerHist},'Steel Structure',$,$,#${bldgPl},$,$,.ELEMENT.,$,$,$)`);
  const storeyPl = add(`IFCLOCALPLACEMENT(#${bldgPl},#${worldAx})`);
  const storey = add(`IFCBUILDINGSTOREY('0GOSTEELROOF0000000004',#${ownerHist},'Roof Level',$,$,#${storeyPl},$,$,.ELEMENT.,0.)`);

  add(`IFCRELAGGREGATES('0GOSTEELROOF0000000005',#${ownerHist},$,$,#${project},(#${site}))`);
  add(`IFCRELAGGREGATES('0GOSTEELROOF0000000006',#${ownerHist},$,$,#${site},(#${bldg}))`);
  add(`IFCRELAGGREGATES('0GOSTEELROOF0000000007',#${ownerHist},$,$,#${bldg},(#${storey}))`);

  const memberIds: number[] = [];
  let guidCounter = 10;
  const makeGuid = () => `0GOSTEEL${String(guidCounter++).padStart(14, '0')}`;

  const emitMember = (
    name: string,
    secName: string,
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    bMm: number,
    dMm: number,
    isVertical: boolean
  ) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const L = Math.hypot(dx, dy, dz);
    if (L < 0.02) return;

    const ex = [dx / L, dy / L, dz / L];
    const ref = Math.abs(ex[2]) > 0.92 ? [1, 0, 0] : [0, 0, 1];
    let ey = [
      ref[1] * ex[2] - ref[2] * ex[1],
      ref[2] * ex[0] - ref[0] * ex[2],
      ref[0] * ex[1] - ref[1] * ex[0],
    ];
    const eyl = Math.hypot(ey[0], ey[1], ey[2]);
    ey = [ey[0] / eyl, ey[1] / eyl, ey[2] / eyl];

    const pt = add(`IFCCARTESIANPOINT((${x1.toFixed(4)},${y1.toFixed(4)},${z1.toFixed(4)}))`);
    const axis = add(`IFCDIRECTION((${ex[0].toFixed(5)},${ex[1].toFixed(5)},${ex[2].toFixed(5)}))`);
    const refDir = add(`IFCDIRECTION((${ey[0].toFixed(5)},${ey[1].toFixed(5)},${ey[2].toFixed(5)}))`);
    const ax3d = add(`IFCAXIS2PLACEMENT3D(#${pt},#${axis},#${refDir})`);
    const localPl = add(`IFCLOCALPLACEMENT(#${storeyPl},#${ax3d})`);

    const prof = add(
      `IFCRECTANGLEPROFILEDEF(.AREA.,'${secName.replace(/'/g, '')}',$,${(bMm / 1000).toFixed(4)},${(dMm / 1000).toFixed(4)})`
    );
    const extrDir = add('IFCDIRECTION((0.,0.,1.))');
    const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldAx},#${extrDir},${L.toFixed(4)})`);
    const shapeRep = add(`IFCSHAPEREPRESENTATION(#${subCtx},'Body','SweptSolid',(#${solid}))`);
    const prodShape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRep}))`);

    const ifcType = isVertical ? 'IFCCOLUMN' : 'IFCBEAM';
    const elemId = add(
      `${ifcType}('${makeGuid()}',#${ownerHist},'${name.replace(/'/g, '')}','${secName.replace(/'/g, '')}',$,#${localPl},#${prodShape},$,.NOTDEFINED.)`
    );
    memberIds.push(elemId);
  };

  if (mode === 'roof' && roofModel && roofResult) {
    roofResult.elemResults.forEach((e) => {
      const a = roofModel.nodes[e.n1];
      const b = roofModel.nodes[e.n2];
      emitMember(e.id, e.secId, a.x, a.y, a.z, b.x, b.y, b.z, e.sec.b, e.sec.d, e.group === 'king');
    });
  } else if (mode === 'truss' && trussModel && trussResult) {
    for (let bay = 0; bay < trussModel.inp.nBays; bay++) {
      const yOff = bay * trussModel.inp.spacing;
      trussResult.memberResults.forEach((m) => {
        const a = trussModel.nodes[m.n1];
        const b = trussModel.nodes[m.n2];
        emitMember(
          `B${bay + 1}_${m.id}`,
          m.secId,
          a.x,
          yOff,
          a.z,
          b.x,
          yOff,
          b.z,
          m.sec.b,
          m.sec.d,
          m.group === 'vt'
        );
      });
    }
  }

  if (memberIds.length > 0) {
    add(
      `IFCRELCONTAINEDINSPATIALSTRUCTURE('0GOSTEELROOF0000000008',#${ownerHist},$,$,(${memberIds.map((id) => `#${id}`).join(',')}),#${storey})`
    );
  }

  return [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');`,
    `FILE_NAME('${projectName.replace(/'/g, '')}.ifc','${isoTimestamp()}',('BuildSmart Engineer'),('BuildSmart Suite'),'GO SteelRoof 3D FEM','GO SteelRoof 3D FEM','');`,
    `FILE_SCHEMA(('IFC4'));`,
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
}
