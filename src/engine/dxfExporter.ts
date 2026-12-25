import type { RoofModel } from './fem3dSolver';
import type {
  RoofAnalysisResult,
  RoofMemberGroup,
  TrussAnalysisResult,
  TrussMemberGroup,
  TrussModel,
} from '../types/steel';

const ROOF_LAYER_META: Record<RoofMemberGroup, { layer: string; aci: number }> = {
  eave: { layer: 'S_EAVE_BEAM', aci: 5 },      // Blue
  rafter: { layer: 'S_RAFTER', aci: 3 },       // Green
  king: { layer: 'S_KING_POST', aci: 2 },      // Yellow
  ridge: { layer: 'S_RIDGE_BEAM', aci: 6 },    // Magenta
  hip: { layer: 'S_HIP_RAFTER', aci: 1 },      // Red
  valley: { layer: 'S_VALLEY_RAFTER', aci: 4 },// Cyan
  purlin: { layer: 'S_PURLIN', aci: 8 },       // Gray
  strut: { layer: 'S_WEB_STRUT', aci: 6 },     // Magenta
};

const TRUSS_LAYER_META: Record<TrussMemberGroup, { layer: string; aci: number }> = {
  tc: { layer: 'S_TRUSS_TOP_CHORD', aci: 5 },
  bc: { layer: 'S_TRUSS_BOT_CHORD', aci: 3 },
  vt: { layer: 'S_TRUSS_VERTICAL', aci: 2 },
  dg: { layer: 'S_TRUSS_DIAGONAL', aci: 1 },
};

function dxfHeaderAndTables(layers: Array<{ layer: string; aci: number }>): string {
  const unique = new Map<string, number>();
  layers.forEach((l) => unique.set(l.layer, l.aci));
  unique.set('S_LABELS', 7);
  unique.set('S_SUPPORTS', 1);
  unique.set('S_TITLE', 7);

  let out = '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n';
  out += '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n' + unique.size + '\n';
  unique.forEach((aci, name) => {
    out += `0\nLAYER\n2\n${name}\n70\n0\n62\n${aci}\n6\nCONTINUOUS\n`;
  });
  out += '0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
  return out;
}

function dxfLine(
  layer: string,
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number
): string {
  return `0\nLINE\n8\n${layer}\n10\n${x1.toFixed(4)}\n20\n${y1.toFixed(4)}\n30\n${z1.toFixed(4)}\n11\n${x2.toFixed(4)}\n21\n${y2.toFixed(4)}\n31\n${z2.toFixed(4)}\n`;
}

function dxfCircle(layer: string, cx: number, cy: number, cz: number, r: number): string {
  return `0\nCIRCLE\n8\n${layer}\n10\n${cx.toFixed(4)}\n20\n${cy.toFixed(4)}\n30\n${cz.toFixed(4)}\n40\n${r.toFixed(4)}\n`;
}

function dxfText(
  layer: string,
  x: number,
  y: number,
  z: number,
  height: number,
  text: string
): string {
  return `0\nTEXT\n8\n${layer}\n10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n30\n${z.toFixed(4)}\n40\n${height.toFixed(3)}\n1\n${text}\n`;
}

/**
 * Upgraded AutoCAD R12 DXF Exporter for 3D Roof (2D Plan or 3D Wireframe)
 * Includes proper LAYER table with ACI colors, member ID + section labels,
 * column support symbols with SLS reaction callouts, and title annotation.
 */
export function buildRoofDXF(
  model: RoofModel,
  result: RoofAnalysisResult,
  is3D = false
): string {
  let dxf = dxfHeaderAndTables(Object.values(ROOF_LAYER_META));
  const { nodes, supports, inp } = model;

  result.elemResults.forEach((e) => {
    const a = nodes[e.n1];
    const b = nodes[e.n2];
    const meta = ROOF_LAYER_META[e.group];
    const z1 = is3D ? a.z : 0;
    const z2 = is3D ? b.z : 0;
    dxf += dxfLine(meta.layer, a.x, a.y, z1, b.x, b.y, z2);

    if (!is3D) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      dxf += dxfText('S_LABELS', mx + 0.05, my + 0.05, 0, 0.14, `${e.id} ${e.secId}`);
    }
  });

  // Column support markers + SLS downward reaction labels
  supports.forEach((s) => {
    const rSls = result.reactionsByCase['SLS']?.[s.id]?.Rz ?? 0;
    dxf += dxfCircle('S_SUPPORTS', s.x, s.y, is3D ? s.z : 0, 0.18);
    if (!is3D) {
      dxf += dxfText(
        'S_SUPPORTS',
        s.x + 0.22,
        s.y - 0.18,
        0,
        0.16,
        `${s.label || s.id} Rz=${Math.round(rSls)}kg`
      );
    }
  });

  if (!is3D) {
    dxf += dxfText(
      'S_TITLE',
      0,
      -1.2,
      0,
      0.28,
      `GO STEELROOF 3D FEM - ${inp.roofType.toUpperCase()} ${inp.W}x${inp.L}m (${inp.method}/${inp.steelGrade}) WT=${Math.round(result.totalWeightKg)}kg`
    );
  }

  dxf += '0\nENDSEC\n0\nEOF\n';
  return dxf;
}

/**
 * Upgraded AutoCAD R12 DXF Exporter for 2D/3D Steel Truss
 */
export function buildTrussDXF(
  model: TrussModel,
  result: TrussAnalysisResult,
  is3D = false
): string {
  let dxf = dxfHeaderAndTables(Object.values(TRUSS_LAYER_META));
  const { nodes, inp } = model;
  const nBays = is3D ? inp.nBays : 1;

  for (let b = 0; b < nBays; b++) {
    const yOff = b * inp.spacing;
    result.memberResults.forEach((m) => {
      const a = nodes[m.n1];
      const c = nodes[m.n2];
      const meta = TRUSS_LAYER_META[m.group];
      if (is3D) {
        dxf += dxfLine(meta.layer, a.x, yOff, a.z, c.x, yOff, c.z);
      } else {
        dxf += dxfLine(meta.layer, a.x, a.z, 0, c.x, c.z, 0);
        const mx = (a.x + c.x) / 2;
        const mz = (a.z + c.z) / 2;
        dxf += dxfText('S_LABELS', mx, mz + 0.06, 0, 0.12, `${m.id} (${m.secId})`);
      }
    });
  }

  if (!is3D) {
    const supL = nodes[model.supLeftId];
    const supR = nodes[model.supRightId];
    const rSls = result.reactByCase['SLS'];
    dxf += dxfCircle('S_SUPPORTS', supL.x, supL.z, 0, 0.18);
    dxf += dxfCircle('S_SUPPORTS', supR.x, supR.z, 0, 0.18);
    dxf += dxfText('S_SUPPORTS', supL.x - 0.3, supL.z - 0.4, 0, 0.16, `RL=${Math.round(rSls.left.Rz)}kg`);
    dxf += dxfText('S_SUPPORTS', supR.x - 0.3, supR.z - 0.4, 0, 0.16, `RR=${Math.round(rSls.right.Rz)}kg`);
    dxf += dxfText(
      'S_TITLE',
      0,
      -1.1,
      0,
      0.26,
      `GO STEELTRUSS - ${inp.type.toUpperCase()} SPAN=${inp.span}m RISE=${inp.rise}m (${inp.method}/${inp.steelGrade}) WT=${Math.round(result.weightOne)}kg/truss`
    );
  }

  dxf += '0\nENDSEC\n0\nEOF\n';
  return dxf;
}
