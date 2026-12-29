import type { RoofAnalysisResult, RoofMemberGroup, SteelSection, TrussAnalysisResult, TrussMemberGroup, TrussModel } from '../types/steel';
import { APP_VERSION } from '../version';
import type { RoofModel } from './fem3dSolver';
import { GROUP_COLOR } from './figures';
import { ifcGuid, stepText } from './ifcGuid';
import { roofRuns, trussRuns, type Run } from './memberRuns';
import { barAxes, sectionOutline, type V3 } from './sectionOutline';
import { STEEL_GRADES } from './sections';

export const STEEL_DENSITY = 7850; // kg/m³

type Group = RoofMemberGroup | TrussMemberGroup;
const KIND: Record<Group, { entity: 'IFCBEAM' | 'IFCMEMBER'; type: string; name: string; color: string }> = {
  eave: { entity: 'IFCBEAM', type: 'BEAM', name: 'อะเส', color: GROUP_COLOR.eave },
  ridge: { entity: 'IFCBEAM', type: 'BEAM', name: 'อกไก่', color: GROUP_COLOR.ridge },
  rafter: { entity: 'IFCMEMBER', type: 'RAFTER', name: 'จันทัน', color: GROUP_COLOR.rafter },
  hip: { entity: 'IFCMEMBER', type: 'RAFTER', name: 'ตะเฆ้สัน', color: GROUP_COLOR.hip },
  valley: { entity: 'IFCMEMBER', type: 'RAFTER', name: 'ตะเฆ้ราง', color: GROUP_COLOR.valley },
  purlin: { entity: 'IFCMEMBER', type: 'PURLIN', name: 'แป', color: GROUP_COLOR.purlin },
  king: { entity: 'IFCMEMBER', type: 'POST', name: 'ดั้ง', color: GROUP_COLOR.king },
  strut: { entity: 'IFCMEMBER', type: 'STRUT', name: 'ค้ำยัน', color: GROUP_COLOR.strut },
  tc: { entity: 'IFCMEMBER', type: 'CHORD', name: 'คอร์ดบน', color: '#e11d48' },
  bc: { entity: 'IFCMEMBER', type: 'CHORD', name: 'คอร์ดล่าง', color: '#2563eb' },
  vt: { entity: 'IFCMEMBER', type: 'POST', name: 'ท่อนตั้ง', color: '#059669' },
  dg: { entity: 'IFCMEMBER', type: 'BRACE', name: 'ท่อนทแยง', color: '#d97706' },
};

/** STEP real: always with a decimal point */
export const real = (v: number, places = 6): string => {
  const s = (Math.abs(v) < 0.5 * 10 ** -places ? 0 : v).toFixed(places).replace(/0+$/, '');
  return s;
};
const areaOf = (p: Array<[number, number]>) => Math.abs(p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) / 2);

/** Corner radii (m) that bring the sharp outline to the catalogue area; 0 when it is already there */
export function cornerRadius(sec: SteelSection): number {
  const sharp = sectionOutline(sec).reduce((s, p) => s + areaOf(p.outer) - (p.hole ? areaOf(p.hole) : 0), 0);
  const [cat, t, q] = [sec.A / 1e4, sec.t / 1000, 4 - Math.PI];
  if (sec.type === 'H') return Math.sqrt(Math.max(0, cat - sharp) / q);
  if (sec.type !== 'BOX' && sec.type !== 'C' && sec.type !== '2C') return 0;
  // Four bends per profile, outer radius = inner + wall: area lost is (4 − π)(2·ri·t + t²)
  const lost = (sharp - cat) / (sec.type === '2C' ? 2 : 1);
  const limit = Math.max(0, Math.min(2.5 * t, ((sec.c ?? sec.b) / 1000) / 2 - t));
  return Math.min(limit, Math.max(0, (lost / q - t * t) / (2 * t)));
}

/**
 * openBIM IFC4 (.ifc) model of the roof or the trusses for Revit, Tekla, SketchUp and BlenderBIM.
 * Members are whole pieces with their real profile, turned the way the 3D view shows them.
 */
export function generateSteelIFC4(params: {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  /** Identity of the project; GlobalIds are made from it */
  projectId?: string;
  now?: Date;
}): string {
  const { mode, roofModel, roofResult, trussModel, trussResult, now = new Date() } = params;
  const inp = mode === 'roof' ? roofModel?.inp : trussModel?.inp;
  const projectName = inp?.projectName || (mode === 'roof' ? 'GO SteelRoof 3D' : 'GO SteelTruss 3D');
  const seed = `${params.projectId ?? projectName}|${mode}`;

  let nextId = 1;
  const lines: string[] = [];
  const add = (entity: string): number => {
    lines.push(`#${nextId}=${entity};`);
    return nextId++;
  };
  /** Shares entities with equal content */
  const shared = new Map<string, number>();
  const once = (entity: string): number => {
    const old = shared.get(entity);
    if (old) return old;
    const id = add(entity);
    shared.set(entity, id);
    return id;
  };
  const str = (s: string) => `'${stepText(s)}'`;
  const label = (s: string) => str(s.slice(0, 255));
  const used = new Set<string>();
  const guid = (key: string) => {
    let g = ifcGuid(`${seed}|${key}`);
    for (let k = 2; used.has(g); k++) g = ifcGuid(`${seed}|${key}|${k}`);
    used.add(g);
    return `'${g}'`;
  };
  const point = (p: V3) => once(`IFCCARTESIANPOINT((${p.map((v) => real(v)).join(',')}))`);
  const dir = (p: number[]) => once(`IFCDIRECTION((${p.map((v) => real(v, 9)).join(',')}))`);

  const zAxis = dir([0, 0, 1]);
  const worldAx = add(`IFCAXIS2PLACEMENT3D(#${point([0, 0, 0])},#${zAxis},#${dir([1, 0, 0])})`);
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldAx},$)`);
  const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${ctx},$,.MODEL_VIEW.,$)`);
  const units = [
    'IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)', 'IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)', 'IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)',
    'IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)', 'IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.)',
  ].map((u) => `#${add(u)}`);
  const unitAssign = add(`IFCUNITASSIGNMENT((${units.join(',')}))`);

  const person = add(`IFCPERSON($,${label(inp?.engineer || 'Engineer')},$,$,$,$,$,$)`);
  const org = add("IFCORGANIZATION($,'BuildSmart',$,$,$)");
  const owner = add(`IFCPERSONANDORGANIZATION(#${person},#${org},$)`);
  const app = add(`IFCAPPLICATION(#${org},'${APP_VERSION}','GO SteelRoof & SteelTruss 3D FEM','GO_STEELROOF')`);
  const oh = add(`IFCOWNERHISTORY(#${owner},#${app},$,.NOCHANGE.,$,$,$,${Math.floor(now.getTime() / 1000)})`);

  const project = add(`IFCPROJECT(${guid('project')},#${oh},${label(projectName)},$,$,$,$,(#${ctx}),#${unitAssign})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,#${worldAx})`);
  const site = add(`IFCSITE(${guid('site')},#${oh},'Site',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const bldgPl = add(`IFCLOCALPLACEMENT(#${sitePl},#${worldAx})`);
  const bldg = add(`IFCBUILDING(${guid('building')},#${oh},${label(projectName)},$,$,#${bldgPl},$,$,.ELEMENT.,$,$,$)`);
  // A roof on imported RC columns lands on them: the same plan origin and column-head level as RC-FloorFEM
  const origin = (mode === 'roof' && roofModel?.inp.planOrigin) || { x: 0, y: 0 };
  const level = origin.z ?? 0;
  const storeyPl = add(`IFCLOCALPLACEMENT(#${bldgPl},#${once(`IFCAXIS2PLACEMENT3D(#${point([origin.x, origin.y, level])},$,$)`)})`);
  const storeyName = (mode === 'roof' && roofModel?.inp.importedFromLabel) || 'Roof';
  const storey = add(`IFCBUILDINGSTOREY(${guid('storey')},#${oh},${label(storeyName)},$,$,#${storeyPl},$,$,.ELEMENT.,${real(level)})`);
  const aggregate = (key: string, parent: number, parts: number[]) =>
    add(`IFCRELAGGREGATES(${guid(`agg:${key}`)},#${oh},$,$,#${parent},(${parts.map((i) => `#${i}`).join(',')}))`);
  aggregate('project', project, [site]);
  aggregate('site', site, [bldg]);
  aggregate('building', bldg, [storey]);

  // Profiles, one set per section; two channels or angles are two solids, which every viewer can read
  const profiles = new Map<string, number[]>();
  const axis2 = (x: number, y: number, ref?: [number, number]) =>
    once(`IFCAXIS2PLACEMENT2D(#${once(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`)},${ref ? `#${dir(ref)}` : '$'})`);
  const profileOf = (sec: SteelSection): number[] => {
    const old = profiles.get(sec.id);
    if (old) return old;
    const [d, b, t, c] = [sec.d / 1000, sec.b / 1000, sec.t / 1000, Math.max(sec.c ?? 0, sec.t) / 1000];
    const r = cornerRadius(sec);
    const rad = (v: number) => (v > 1e-5 ? real(v) : '$');
    const head = (at: number) => `.AREA.,${label(sec.name)},#${at}`;
    const mid = axis2(0, 0);
    const cee = (width: number, at: number) => add(`IFCCSHAPEPROFILEDEF(${head(at)},${real(d)},${real(width)},${real(t)},${real(c)},${rad(r)})`);
    const ell = (leg: number, at: number) => add(`IFCLSHAPEPROFILEDEF(${head(at)},${real(leg)},${real(leg)},${real(t)},$,$,$)`);
    let ids: number[];
    switch (sec.type) {
      case 'BOX':
        ids = [add(`IFCRECTANGLEHOLLOWPROFILEDEF(${head(mid)},${real(b)},${real(d)},${real(t)},${rad(r)},${r > 1e-5 ? real(r + t) : '$'})`)];
        break;
      case 'PIPE':
        ids = [add(`IFCCIRCLEHOLLOWPROFILEDEF(${head(mid)},${real(d / 2)},${real(t)})`)];
        break;
      case 'H':
        ids = [add(`IFCISHAPEPROFILEDEF(${head(mid)},${real(b)},${real(d)},${real((sec.tw ?? sec.t) / 1000)},${real((sec.tf ?? sec.t) / 1000)},${rad(r)},$,$)`)];
        break;
      case 'C':
        ids = [cee(b, mid)];
        break;
      case '2C':
        ids = [cee(b / 2, axis2(-b / 4, 0)), cee(b / 2, axis2(b / 4, 0, [-1, 0]))];
        break;
      case 'L':
        // The IFC angle has its corner bottom left; a quarter turn puts it top left as drawn
        ids = [ell(d, axis2(0, 0, [0, -1]))];
        break;
      case '2L': {
        const x = b / 2 - Math.min(d, b / 2) / 2;
        ids = [ell(d, axis2(x, 0, [0, -1])), ell(d, axis2(-x, 0, [-1, 0]))];
        break;
      }
      default:
        ids = sectionOutline(sec).map(({ outer }) => {
          const pts = outer.map(([x, y]) => `#${once(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`)}`);
          return add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,${label(sec.name)},#${add(`IFCPOLYLINE((${[...pts, pts[0]].join(',')}))`)})`);
        });
    }
    profiles.set(sec.id, ids);
    return ids;
  };

  const styleOf = (group: Group) => {
    const { color, name } = KIND[group];
    const rgb = [1, 3, 5].map((i) => real(parseInt(color.slice(i, i + 2), 16) / 255, 4));
    return once(`IFCSURFACESTYLE(${str(name)},.BOTH.,(#${once(`IFCSURFACESTYLERENDERING(#${once(`IFCCOLOURRGB($,${rgb.join(',')})`)},0.,$,$,$,$,$,$,.NOTDEFINED.)`)}))`);
  };

  const materials = new Map<string, number[]>();
  const prop = (name: string, value: string) => `#${once(`IFCPROPERTYSINGLEVALUE('${name}',$,${value},$)`)}`;
  const pset = (key: string, elem: number, name: string, props: string[]) =>
    add(`IFCRELDEFINESBYPROPERTIES(${guid(`${key}|rel|${name}`)},#${oh},$,$,(#${elem}),#${add(`IFCPROPERTYSET(${guid(`${key}|${name}`)},#${oh},'${name}',$,(${props.join(',')}))`)})`);

  interface Piece {
    /** Key that stays the same between exports, made from the position */
    key: string;
    mark: string;
    group: Group;
    sec: SteelSection;
    from: V3;
    to: V3;
    up?: V3;
    open?: V3;
    lift?: number;
    dc: number;
    pass: boolean;
    combo: string;
  }
  const emit = (p: Piece): number | undefined => {
    const L = Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1], p.to[2] - p.from[2]);
    if (L < 0.02) return undefined;
    const { x, y, z, flip } = barAxes(p.from, p.to, p.up ?? [0, 0, 1], p.open);
    const start = (flip ? p.to : p.from).map((v, i) => v + y[i] * (p.lift ?? 0)) as V3;
    const place = add(`IFCLOCALPLACEMENT(#${storeyPl},#${add(`IFCAXIS2PLACEMENT3D(#${point(start)},#${dir(z)},#${dir(x)})`)})`);
    const solids = profileOf(p.sec).map((prof) => add(`IFCEXTRUDEDAREASOLID(#${prof},$,#${zAxis},${real(L)})`));
    solids.forEach((s) => add(`IFCSTYLEDITEM(#${s},(#${styleOf(p.group)}),$)`));
    const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${add(`IFCSHAPEREPRESENTATION(#${body},'Body','SweptSolid',(${solids.map((s) => `#${s}`).join(',')}))`)}))`);
    const kind = KIND[p.group];
    const elem = add(`${kind.entity}(${guid(p.key)},#${oh},${label(`${kind.name} ${p.mark}`)},${label(p.sec.name)},${label(p.sec.id)},#${place},#${shape},${label(p.mark)},.${kind.type}.)`);

    const gradeId = p.sec.FyOvr ? `G${Math.round((p.sec.FyOvr * 0.0980665) / 10) * 10}` : STEEL_GRADES[inp!.steelGrade].name;
    materials.set(gradeId, [...(materials.get(gradeId) ?? []), elem]);
    const beam = kind.entity === 'IFCBEAM';
    pset(p.key, elem, beam ? 'Pset_BeamCommon' : 'Pset_MemberCommon', [
      prop('Reference', `IFCIDENTIFIER(${label(p.sec.id)})`), prop('Span', `IFCPOSITIVELENGTHMEASURE(${real(L, 4)})`), prop('LoadBearing', 'IFCBOOLEAN(.T.)'),
    ]);
    pset(p.key, elem, 'GO_SteelRoof_Design', [
      prop('Section', `IFCLABEL(${label(p.sec.name)})`), prop('Grade', `IFCLABEL(${label(gradeId)})`), prop('UnitWeight_kg_per_m', `IFCREAL(${real(p.sec.w, 3)})`),
      prop('DesignMethod', `IFCLABEL('${inp!.method}')`), prop('DemandCapacityRatio', `IFCREAL(${real(p.dc, 3)})`),
      prop('GoverningCombination', `IFCLABEL(${label(p.combo)})`), prop('DesignPass', `IFCBOOLEAN(${p.pass ? '.T.' : '.F.'})`),
    ]);
    const qto = beam ? 'Qto_BeamBaseQuantities' : 'Qto_MemberBaseQuantities';
    const quantities = add(
      `IFCELEMENTQUANTITY(${guid(`${p.key}|qto`)},#${oh},'${qto}',$,$,(${[
        `IFCQUANTITYLENGTH('Length',$,$,${real(L, 4)},$)`, `IFCQUANTITYAREA('CrossSectionArea',$,$,${real(p.sec.A / 1e4, 8)},$)`, `IFCQUANTITYWEIGHT('NetWeight',$,$,${real(L * p.sec.w, 3)},$)`,
      ].map((q) => `#${add(q)}`).join(',')}))`
    );
    add(`IFCRELDEFINESBYPROPERTIES(${guid(`${p.key}|qto|rel`)},#${oh},$,$,(#${elem}),#${quantities})`);
    return elem;
  };

  /** Ends, worst ratio and position key of a whole member */
  const whole = (run: Run, pt: (n: number) => V3) => {
    const [from, to] = [pt(run.nodes[0]), pt(run.nodes[run.nodes.length - 1])];
    const key = `${run.bar.group}@${from.map((v, i) => Math.round(((v + to[i]) / 2) * 100)).join(',')}`;
    return { from, to, key, mark: run.bar.id, sec: run.bar.sec };
  };
  const placed: number[] = [];
  if (mode === 'roof' && roofModel && roofResult) {
    const { nodes } = roofModel;
    const rafterD = (roofResult.elemResults.find((e) => e.group === 'rafter')?.sec.d ?? 0) / 1000;
    roofRuns(roofModel, roofResult).forEach((run) => {
      const worst = run.bars.reduce((a, b) => (b.dc > a.dc ? b : a));
      const n = run.bar.group === 'purlin' ? run.bar.roofNormal : undefined;
      const id = emit({
        ...whole(run, (i) => [nodes[i].x, nodes[i].y, nodes[i].z]), group: run.bar.group,
        dc: worst.dc, combo: worst.govCombo.name, pass: run.bars.every((b) => b.pass),
        // Purlins lie on the rafters and open up the slope
        ...(n && { up: n, open: [-n[0], -n[1], 0] as V3, lift: (rafterD + run.bar.sec.d / 1000) / 2 }),
      });
      if (id) placed.push(id);
    });
  } else if (mode === 'truss' && trussModel && trussResult) {
    const { nodes } = trussModel;
    const runs = trussRuns(trussModel, trussResult);
    for (let bay = 0; bay < trussModel.inp.nBays; bay++) {
      const y = bay * trussModel.inp.spacing;
      const parts = runs.flatMap((run) => {
        const worst = run.bars.reduce((a, b) => (b.dc > a.dc ? b : a));
        const w = whole(run, (i) => [nodes[i].x, y, nodes[i].z]);
        const id = emit({ ...w, key: `T${bay + 1}|${w.key}`, mark: `T${bay + 1}-${w.mark}`, group: run.bar.group, dc: worst.dc, combo: worst.govCombo.name, pass: run.bars.every((b) => b.pass) });
        return id ? [id] : [];
      });
      if (!parts.length) continue;
      const at = add(`IFCLOCALPLACEMENT(#${storeyPl},#${once(`IFCAXIS2PLACEMENT3D(#${point([0, 0, 0])},$,$)`)})`);
      const truss = add(`IFCELEMENTASSEMBLY(${guid(`truss${bay + 1}`)},#${oh},${label(`โครงถัก T${bay + 1}`)},$,${label(trussModel.inp.type)},#${at},$,'T${bay + 1}',.FACTORY.,.TRUSS.)`);
      aggregate(`truss${bay + 1}`, truss, parts);
      placed.push(truss);
    }
  }

  materials.forEach((elems, name) => {
    const mat = add(`IFCMATERIAL(${label(name)},$,'steel')`);
    add(`IFCMATERIALPROPERTIES('Pset_MaterialCommon',$,(#${add(`IFCPROPERTYSINGLEVALUE('MassDensity',$,IFCMASSDENSITYMEASURE(${real(STEEL_DENSITY)}),$)`)}),#${mat})`);
    add(`IFCRELASSOCIATESMATERIAL(${guid(`material|${name}`)},#${oh},$,$,(${elems.map((i) => `#${i}`).join(',')}),#${mat})`);
  });
  if (placed.length > 0) {
    add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid('contained')},#${oh},$,$,(${placed.map((id) => `#${id}`).join(',')}),#${storey})`);
  }

  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView_V1.0]'),'2;1');",
    `FILE_NAME(${str(`${projectName}.ifc`)},'${now.toISOString().slice(0, 19)}',(${label(inp?.engineer || 'Engineer')}),('BuildSmart'),'GO SteelRoof ${APP_VERSION}','GO SteelRoof & SteelTruss 3D FEM','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
}
