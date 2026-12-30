import type { ComponentDefinitionBuilder, Point3 } from 'openskp';
import type { RoofAnalysisResult, TrussAnalysisResult, TrussModel } from '../types/steel';
import { APP_VERSION } from '../version';
import { designRoofBase } from './baseConnection';
import { rodPositions, roofPlateDetail, trussSupportDetails, type PlateDetail } from './supportDetail';
import type { RoofModel } from './roofGeometry';
import { sectionOutline, type Pt } from './sectionOutline';
import { GROUP_INFO, GROUP_ORDER, placePiece, roofPieces, sectionMarks, trussPieces, type SteelGroup, type SteelPiece } from './steelPieces';

const IN = 1 / 0.0254;
const DICT = 'GO_SteelRoof';
const inch = (x: number, y: number, z: number): Point3 => [x * IN, y * IN, z * IN];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export interface SkpExportInput {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
}
export interface SkpExportResult {
  bytes: Uint8Array;
  tags: string[];
  groups: string[];
  pieces: number;
  components: number;
}

/** Closed prism of a section outline along z, with its hollow open at both ends */
function prism(def: ComponentDefinitionBuilder, outer: Pt[], hole: Pt[] | undefined, z0: number, z1: number, material: number, round: boolean) {
  const paint = { material, backMaterial: material };
  const area = outer.reduce((s, [x, y], i) => s + x * outer[(i + 1) % outer.length][1] - outer[(i + 1) % outer.length][0] * y, 0);
  const ring = area < 0 ? [...outer].reverse() : outer;
  const at = (p: Pt[], z: number) => p.map(([x, y]) => inch(x, y, z));
  const wall = (p: Pt[], inward: boolean) =>
    p.forEach((a, i) => {
      const b = p[(i + 1) % p.length];
      const quad = [inch(...a, z0), inch(...b, z0), inch(...b, z1), inch(...a, z1)];
      def.addFace(inward ? quad.reverse() : quad, { ...paint, ...(round && { softEdges: true, smoothEdges: true }) });
    });
  def.addFace(at(ring, z1), { ...paint, ...(hole && { holes: [at(hole, z1)] }) });
  def.addFace(at([...ring].reverse(), z0), { ...paint, ...(hole && { holes: [at([...hole].reverse(), z0)] }) });
  wall(ring, false);
  if (hole) wall(hole, true);
}

/** Tag of a member group: numbered from 01 for a roof and for a truss, so the tag list in SketchUp keeps this order */
export const skpTag = (g: SteelGroup): string => `${String(GROUP_ORDER.indexOf(g) - (GROUP_ORDER.indexOf(g) >= GROUP_ORDER.indexOf('bc') ? GROUP_ORDER.indexOf('bc') : 0) + 1).padStart(2, '0')}_${GROUP_INFO[g].th}_${GROUP_INFO[g].en}`;
const PLATE_TAG = '20_แผ่นเหล็กหัวเสา_Base plate';

/**
 * Native SketchUp file (2017 format, opens in every later version).
 * Every whole member is one component instance with its own name, on the tag of its member group. Roof members are
 * collected in one SketchUp group per member type, trusses in one group per truss.
 */
export async function generateSkp(input: SkpExportInput): Promise<SkpExportResult> {
  const { create } = await import('openskp');
  const { mode, roofModel, roofResult, trussModel, trussResult } = input;
  const roof = mode === 'roof' && roofModel && roofResult ? { model: roofModel, result: roofResult } : null;
  const inp = roof ? roof.model.inp : trussModel?.inp;
  const pieces: SteelPiece[] = roof ? roofPieces(roof.model, roof.result) : trussModel && trussResult ? trussPieces(trussModel, trussResult) : [];
  if (!inp || !pieces.length) throw new Error('No members to export');

  const doc = create({
    attributeDictName: DICT,
    attributes: { app_version: APP_VERSION, project_name: inp.projectName || 'GO SteelRoof', engineer: inp.engineer || '', design_method: inp.method, steel_grade: inp.steelGrade },
  });
  doc.setDocumentOptions({ lengthUnit: 4, lengthPrecision: 3 });

  // The file format wants every material, then every tag, then the definitions
  const used = GROUP_ORDER.filter((g) => pieces.some((p) => p.group === g));
  /** Plates to place: the kind of plate, the depth of the steel on it, and where */
  const heads: Array<{ detail: PlateDetail; footCm: number; name: string; at: Point3 }> = [];
  if (inp.base && roof) {
    const d = designRoofBase(roof.model, roof.result);
    const detail = roofPlateDetail(d);
    roof.model.supports.forEach((s) => heads.push({ detail, footCm: d.foot.d / 10, name: s.label ?? s.id, at: [s.x, s.y, s.z] }));
  } else if (inp.base && trussModel && trussResult) {
    const both = trussSupportDetails(trussModel, trussResult);
    for (let i = 0; i < trussModel.inp.nBays; i++) both.forEach((d) => {
      const n = trussModel.nodes[d.side === 'L' ? trussModel.supLeftId : trussModel.supRightId];
      heads.push({ detail: d, footCm: d.design.foot.d / 10, name: `${d.side}${i + 1} ${d.slides ? 'Roller' : 'Pin'}`, at: [n.x, i * trussModel.inp.spacing, n.z] });
    });
  }
  const base = heads.length > 0;
  const paint = Object.fromEntries(used.map((g) => [g, doc.addMaterial(`Steel_${GROUP_INFO[g].en.replace(/ /g, '_')}`, rgb(GROUP_INFO[g].color))])) as Record<SteelGroup, number>;
  const platePaint = base ? doc.addMaterial('Steel_Base_plate', [71, 85, 105]) : 0;
  const tag = Object.fromEntries(used.map((g) => [g, doc.addLayer(skpTag(g), { color: rgb(GROUP_INFO[g].color) })])) as Record<SteelGroup, number>;
  const plateTag = base ? doc.addLayer(PLATE_TAG, { color: [71, 85, 105] }) : 0;

  const marks = sectionMarks(pieces);
  const markOf = (p: SteelPiece) => marks.get(`${p.group}|${p.sec.id}`)!.mark;
  const shapes = new Map<string, ComponentDefinitionBuilder>();
  const shapeOf = (p: SteelPiece): ComponentDefinitionBuilder => {
    const mm = Math.round(p.L * 1000);
    const key = `${p.group}|${p.sec.id}|${mm}`;
    let def = shapes.get(key);
    if (!def) {
      def = doc.addComponentDefinition(`${markOf(p)} ${p.sec.id} L=${mm}`, (d) => {
        sectionOutline(p.sec).forEach(({ outer, hole }) => prism(d, outer, hole, 0, p.L, paint[p.group], p.sec.type === 'PIPE'));
      });
      shapes.set(key, def);
    }
    return def;
  };
  const place = (into: ComponentDefinitionBuilder, p: SteelPiece, def: ComponentDefinitionBuilder) => {
    const { x, y, z, start } = placePiece(p);
    into.addInstance(def, {
      name: `${p.mark} · ${markOf(p)} · ${p.sec.id} · ${p.L.toFixed(3)} m`,
      translation: inch(...start),
      matrix3x3: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]],
      layer: tag[p.group],
      attributeDictName: DICT,
      attributes: {
        mark: p.mark, drawing_mark: markOf(p), category: GROUP_INFO[p.group].en, category_th: GROUP_INFO[p.group].th, section: p.sec.id,
        length_m: Number(p.L.toFixed(3)), unit_weight_kg_m: p.sec.w, weight_kg: Number((p.L * p.sec.w).toFixed(2)),
        dc_ratio: Number(p.dc.toFixed(3)), design_pass: p.pass ? 'PASS' : 'FAIL',
      },
    });
  };

  const sets: Array<{ name: string; list: SteelPiece[]; layer?: number }> = roof
    ? used.map((g) => ({ name: `${GROUP_INFO[g].th} (${GROUP_INFO[g].en})`, list: pieces.filter((p) => p.group === g), layer: tag[g] }))
    : [
        ...Array.from({ length: trussModel!.inp.nBays }, (_, i) => ({ name: `โครงถัก T${i + 1}`, list: pieces.filter((p) => p.truss === i + 1) })),
        ...[...new Set(pieces.flatMap((p) => p.secondary ?? []))].map((n) => ({ name: `โครงถักรอง ${n}`, list: pieces.filter((p) => p.secondary === n) })),
        ...used.map((g) => ({ name: `${GROUP_INFO[g].th} (${GROUP_INFO[g].en})`, list: pieces.filter((p) => p.group === g && !p.truss && !p.secondary), layer: tag[g] })).filter((s) => s.list.length),
      ];
  const placed = sets.map(({ name, list, layer }) => {
    const defs = list.map(shapeOf);
    return { name, layer, def: doc.addComponentDefinition(name, (d) => list.forEach((p, i) => place(d, p, defs[i])), { isGroup: true }) };
  });
  const plates = new Map<PlateDetail, ComponentDefinitionBuilder>();
  if (base) {
    heads.forEach(({ detail }) => {
      if (plates.has(detail)) return;
      const g = detail.inp;
      // A truss runs along X, so its plate length lies along X as well; a roof plate keeps B along X
      const [w, h] = roof ? [g.plateB, g.plateN] : [detail.plateN, g.plateB];
      const slot = detail.slides ? ` SLOT ${detail.hole.w}x${detail.hole.l}` : '';
      plates.set(detail, doc.addComponentDefinition(`PL ${g.plateB}x${detail.plateN}x${g.plateT} ${g.nBolts}-M${g.boltD}${slot}`, (d) => {
        const [b, n, t, r] = [w / 200, h / 200, g.plateT / 1000, g.boltD / 2000];
        const circle = (cx: number, cy: number): Pt[] => Array.from({ length: 12 }, (_, i): Pt => [cx + r * Math.cos((i * Math.PI) / 6), cy + r * Math.sin((i * Math.PI) / 6)]);
        prism(d, [[-b, -n], [b, -n], [b, n], [-b, n]], undefined, -t, 0, platePaint, false);
        rodPositions(g).forEach(({ u, v }) => {
          const rod = roof ? circle(u / 100, v / 100) : circle(v / 100, u / 100);
          prism(d, rod, undefined, -t - g.hef / 100, -t, platePaint, true);
          prism(d, rod, undefined, 0, 0.03, platePaint, true);
        });
      }));
    });
    placed.push({
      name: 'แผ่นเหล็กหัวเสา (Base plates)', layer: plateTag,
      def: doc.addComponentDefinition('แผ่นเหล็กหัวเสา (Base plates)', (d) => heads.forEach((s) =>
        d.addInstance(plates.get(s.detail)!, { name: `${s.name} · PL ${s.detail.inp.plateT} mm`, translation: inch(s.at[0], s.at[1], s.at[2] - s.footCm / 200), layer: plateTag })), { isGroup: true }),
    });
  }

  // On imported RC columns the roof lands where RC-FloorFEM has them
  const o = roof?.model.inp.planOrigin;
  const origin: [number, number, number] = [o?.x ?? 0, o?.y ?? 0, o?.z ?? 0];
  placed.forEach(({ name, layer, def }) => doc.addGroupInstance(def, { name, layer, translation: inch(...origin) }));

  const pts = pieces.flatMap((p) => [p.from, p.to]);
  const range = [0, 1, 2].map((k) => [Math.min(...pts.map((p) => p[k])) + origin[k], Math.max(...pts.map((p) => p[k])) + origin[k]]);
  const [cx, cy, cz] = range.map(([a, b]) => (a + b) / 2);
  const span = Math.max(6, Math.hypot(...range.map(([a, b]) => b - a)));
  const eye = inch(cx + span * 1.05, cy - span * 1.15, cz + span * 0.85);
  doc.addScene('01 ทั้งหมด', eye, inch(cx, cy, cz), [0, 0, 1], { hiddenLayers: [] });
  if (used.includes('purlin')) doc.addScene('02 ไม่แสดงแป', eye, inch(cx, cy, cz), [0, 0, 1], { hiddenLayers: [tag.purlin] });
  doc.addScene('03 แปลน', inch(cx, cy, cz + span * 1.9), inch(cx, cy, cz), [0, 1, 0], { hiddenLayers: [] });

  return {
    bytes: doc.toBytes(), tags: [...used.map(skpTag), ...(base ? [PLATE_TAG] : [])], groups: placed.map((p) => p.name),
    pieces: pieces.length, components: shapes.size + plates.size,
  };
}
