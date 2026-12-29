import type { RoofReactionsV1 } from '../types/roofReactions';
import type {
  AiscCheckResult, LoadCombination, MemberForces, RoofAnalysisResult, RoofMemberGroup, SteelSection, SupportType,
  TrussAnalysisResult, TrussMemberGroup, TrussModel,
} from '../types/steel';
import { APP_VERSION } from '../version';
import { PURLIN_BEARING } from './aisc360';
import {
  designRoofBase, designTrussBase, roofMemberWelds, trussMemberWelds, type BaseDesign, type BaseGroup, type MemberWeld,
} from './baseConnection';
import { BOOK_CSS, estimate, pageHtml, paginate, type Block, type HtmlBlock, type Size } from './bookLayout';
import { computeRoofBOQ, computeTrussBOQ, type BoqSummary } from './boqEngine';
import { memberSteps, type StepGroup } from './calcSteps';
import { roofHOverL, type RoofModel } from './fem3dSolver';
import {
  baseFigure, GROUP_COLOR, memberDiagrams, roofPlanFigure, roofSectionElems, roofSectionFigure, sectionDiagram, trussFigure,
} from './figures';
import { esc } from './html';
import { getLoadWarnings } from './loadLimits';
import { KATEX_PRINT_CSS_LINK, tex } from './mathTex';
import { chainDiagram, memberChains, type MemberChain } from './memberLines';
import { DEFAULT_SUPPORT_K, SUPPORT_TYPE_LABEL } from './roofSupports';
import { sectionProps } from './sectionProps';
import { digits, type CalcStep } from './stepWriter';
import { roofPlan, roofSlopes, slopeText } from './roofPlanes';
import { trussHOverL } from './truss2dSolver';
import { externalCp, facing, GCPI, GUST, netCoefficient, ROOF_WIND_CASES, TRUSS_WIND_CASES, UNIFORM_PRESSURE, UNIFORM_SUCTION } from './wind';

export type BookLang = 'th' | 'en';

const GROUP_LABELS: Record<RoofMemberGroup | TrussMemberGroup, { th: string; en: string }> = {
  purlin: { th: 'แปหลังคา (Purlin)', en: 'Purlins' },
  rafter: { th: 'จันทัน / จันทันตัด (Rafter / Jack Rafter)', en: 'Common and jack rafters' },
  hip: { th: 'ตะเฆ้สัน (Hip Rafter)', en: 'Hip rafters' },
  valley: { th: 'ตะเฆ้ราง (Valley Rafter)', en: 'Valley rafters' },
  ridge: { th: 'อกไก่ (Ridge Beam)', en: 'Ridge beam' },
  bridge: { th: 'สะพานรับจันทัน (Rafter Beam)', en: 'Beams under rafters' },
  eave: { th: 'อเส / คานรัดรอบ (Eave & Tie Beam)', en: 'Eave and tie beams' },
  king: { th: 'เสาดั้ง (King Post)', en: 'King posts' },
  strut: { th: 'ค้ำยันทแยง (Diagonal Strut)', en: 'Diagonal struts' },
  tc: { th: 'คอร์ดบน (Top Chord)', en: 'Top chord' },
  bc: { th: 'คอร์ดล่าง (Bottom Chord)', en: 'Bottom chord' },
  vt: { th: 'ชิ้นส่วนแนวดิ่ง (Vertical Web)', en: 'Vertical webs' },
  dg: { th: 'ชิ้นส่วนแนวทแยง (Diagonal Web)', en: 'Diagonal webs' },
};

const STEP_LABELS: Record<StepGroup, { th: string; en: string }> = {
  local: { th: 'ความชะลูดของหน้าตัด', en: 'Local slenderness of the section' },
  axial: { th: 'กำลังรับแรงตามแนวแกน', en: 'Axial strength' },
  flex: { th: 'กำลังรับโมเมนต์แกนหลัก', en: 'Strong-axis flexural strength' },
  weak: { th: 'กำลังรับโมเมนต์แกนรอง', en: 'Weak-axis flexural strength' },
  shear: { th: 'กำลังรับแรงเฉือน', en: 'Shear strength' },
  bearing: { th: 'เอวแปยุบที่จุดรองรับ (Web crippling)', en: 'Web crippling at the support' },
  inter: { th: 'แรงร่วมและการแอ่นตัว', en: 'Combined forces and deflection' },
};
const BASE_LABELS: Record<BaseGroup, { th: string; en: string }> = {
  bearing: { th: 'คอนกรีตรับแรงแบกทาน', en: 'Bearing on concrete' },
  plate: { th: 'ความหนาแผ่นเหล็ก', en: 'Plate thickness' },
  tension: { th: 'โบลต์สมอรับแรงดึง', en: 'Anchor rods in tension' },
  shear: { th: 'โบลต์สมอรับแรงเฉือน', en: 'Anchor rods in shear' },
  both: { th: 'แรงดึงร่วมกับแรงเฉือน', en: 'Tension with shear' },
  weld: { th: 'รอยเชื่อมกับแผ่นเหล็ก', en: 'Weld to the plate' },
};

const badge = (pass: boolean, ok = 'PASS', ng = 'FAIL') => `<span class="${pass ? 'calc-badge-ok' : 'calc-badge-ng'}">${pass ? ok : ng}</span>`;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const int = (v: number) => (Math.round(v) + 0).toLocaleString('en-US');

/** A failing member represents its group even when a passing member has a higher D/C. */
function pickWorst<T extends { pass: boolean; dc: number }>(items: T[]): T {
  return items.reduce((w, e) => ((!e.pass && w.pass) || (e.pass === w.pass && e.dc > w.dc) ? e : w), items[0]);
}

export interface BookParams {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  exchange: RoofReactionsV1;
  /** Adds the calculation of the governing member of each group and of the column-head plate */
  detailed: boolean;
  lang?: BookLang;
}

export interface Book {
  lang: BookLang;
  project: string;
  date: string;
  cover: (pages: number) => string;
  blocks: Block[];
}

/** One member as the book needs it, whichever module it comes from */
interface Item {
  index: number;
  id: string;
  group: RoofMemberGroup | TrussMemberGroup;
  sec: SteelSection;
  L: number;
  forces: Pick<MemberForces, 'Pu' | 'Mux' | 'Muy' | 'Vu'>;
  gov: LoadCombination;
  chk: AiscCheckResult;
  dc: number;
  pass: boolean;
}

export function buildBook(params: BookParams): Book {
  const { mode, roofModel, roofResult, trussModel, trussResult, exchange, detailed, lang = 'th' } = params;
  const L = (th: string, en: string) => (lang === 'en' ? en : th);
  const isRoof = mode === 'roof' && Boolean(roofModel && roofResult);
  const roof = isRoof ? { model: roofModel!, result: roofResult! } : undefined;
  const truss = isRoof ? undefined : { model: trussModel!, result: trussResult! };
  const inp = roof ? roof.model.inp : truss!.model.inp;
  const res = roof ? roof.result : truss!.result;
  const { grade, combos, stability } = res;
  const copies = truss ? truss.model.inp.nBays : 1;
  const date = new Date().toLocaleDateString(lang === 'en' ? 'en-GB' : 'th-TH', { year: 'numeric', month: 'long', day: 'numeric' });

  const sectionName = (n: string) => (lang === 'en' ? n.replace('แปกัลวาไนซ์', 'Galvanised purlin') : n);

  const items: Item[] = roof
    ? roof.result.elemResults.map((e, index) => ({ index, id: e.id, group: e.group, sec: e.sec, L: e.L, forces: e.forces, gov: e.govCombo, chk: e.chk, dc: e.dc, pass: e.pass }))
    : truss!.result.memberResults.map((m, index) => ({ index, id: m.id, group: m.group, sec: m.sec, L: m.L, forces: { Pu: m.P, Mux: m.M, Muy: 0, Vu: m.V }, gov: m.govCombo, chk: m.chk, dc: m.dc, pass: m.pass }));
  const order = roof ? (['purlin', 'rafter', 'hip', 'valley', 'ridge', 'bridge', 'eave', 'king', 'strut'] as const) : (['tc', 'bc', 'vt', 'dg'] as const);
  const groups = order.map((g) => ({ g, all: items.filter((e) => e.group === g) })).filter((x) => x.all.length > 0);

  const base: BaseDesign = roof ? designRoofBase(roof.model, roof.result) : designTrussBase(truss!.model, truss!.result);
  const welds: MemberWeld[] = roof ? roofMemberWelds(roof.model, roof.result) : trussMemberWelds(truss!.model, truss!.result);
  const boq: BoqSummary = roof ? computeRoofBOQ(roof.model, roof.result) : computeTrussBOQ(truss!.model, truss!.result);

  const failCount = items.filter((e) => !e.pass).length;
  const failNotes = [
    ...(lang === 'th' ? stability.warnings : stability.warnings.length ? ['The model is unstable or not connected; the results must not be used'] : []),
    ...(failCount > 0 ? [L(`ไม่ผ่าน ${failCount} ชิ้น (กำลัง ความชะลูด หรือการแอ่นตัว)`, `${failCount} members fail strength, slenderness or deflection`)] : []),
    ...(truss && !truss.result.deflPass ? [L('โครงถักแอ่นตัวเกินเกณฑ์', 'Truss deflection exceeds the limit')] : []),
  ];

  // ── Block helpers ─────────────────────────────────────────────────────────────────────────────
  const blocks: Block[] = [];
  const html = (h: string, est: number, o: Partial<HtmlBlock> = {}) => void blocks.push({ kind: 'html', html: h, est, ...o });
  let chapter = 0;
  const title = (th: string, en: string) => {
    const text = `${++chapter}. ${L(th, en)}`;
    html(`<div class="a4-sec-title">${esc(text)}</div>`, 40, { keep: true, toc: { level: 1, text } });
  };
  const sub = (text: string, toc = false) => html(`<div class="a4-sub-title">${esc(text)}</div>`, 30, { keep: true, ...(toc && { toc: { level: 2 as const, text } }) });
  /** `content` is HTML and must already be escaped */
  const para = (content: string, keep = false) => html(`<p>${content}</p>`, 18 * Math.ceil(content.length / 105) + 8, { keep });
  const eq = (latex: string, ref = '', keep = false) =>
    html(`<div class="calc-eq-line"><span>${tex(latex)}</span>${ref ? `<span class="calc-ref">${esc(ref)}</span>` : ''}</div>`, 27, { keep });
  const head = (cells: Array<string | [string]>) => `<tr>${cells.map((c) => (Array.isArray(c) ? `<th class="num">${esc(c[0])}</th>` : `<th>${esc(c)}</th>`)).join('')}</tr>`;
  /** Text cells are escaped here; `raw` marks a cell that is already HTML, a number array cell is right-aligned */
  type Cell = string | [string] | { raw: string };
  const row = (cells: Cell[], cls = '') =>
    `<tr${cls ? ` class="${cls}"` : ''}>${cells.map((c) => (Array.isArray(c) ? `<td class="num">${esc(c[0])}</td>` : typeof c === 'string' ? `<td>${esc(c)}</td>` : `<td>${c.raw}</td>`)).join('')}</tr>`;
  const table = (cols: number[], heads: Array<string | [string]> | undefined, rows: string[], estRow = 22, cls = '') =>
    void blocks.push({ kind: 'table', cols, head: heads && head(heads), rows, estRow, cls });
  const facts = (rows: Array<[string, string]>) => table([26, 74], undefined, rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`), 38);

  // ── 1. Design basis ───────────────────────────────────────────────────────────────────────────
  title('เกณฑ์การออกแบบและวัสดุ', 'Design basis and materials');
  const codeName = { thai2566: L('กฎกระทรวง พ.ศ. 2566', 'Ministerial Regulation B.E. 2566 (Thailand)'), aisc: 'ASCE 7', both: L('กฎกระทรวง พ.ศ. 2566 และ ASCE 7', 'Ministerial Regulation B.E. 2566 (Thailand) and ASCE 7') }[inp.loadCode];
  const maxThrust = Math.max(0, ...exchange.supports.map((s) => s.envelope.maxHorizontalKgf)).toFixed(0);
  const supportBasis = roof
    ? (() => {
        const types = roof.model.supports.map((s) => s.type ?? 'pin');
        const mix = (Object.keys(SUPPORT_TYPE_LABEL) as SupportType[])
          .map((t) => [t, types.filter((x) => x === t).length] as const)
          .filter(([, n]) => n > 0)
          .map(([t, n]) => L(`${esc(SUPPORT_TYPE_LABEL[t].th)} ${n} ต้น`, `${esc(SUPPORT_TYPE_LABEL[t].en)}: ${n} columns`))
          .join(' · ');
        const k = types.includes('spring') ? ` · k = ${num(roof.model.inp.supportK ?? DEFAULT_SUPPORT_K)} ${L('kgf/ซม. ต่อต้น', 'kgf/cm per column')}` : '';
        const note = types.includes('pin')
          ? L('เสาที่ยึดแบบ Pin ต้องออกแบบรับแรงถีบนี้', 'Pinned columns must be designed for this thrust')
          : L('รายละเอียดหัวเสาต้องเลื่อนหรือยืดหยุ่นได้ตามที่กำหนด', 'The column heads must slide or flex as stated');
        return `${mix}${k} · ${L('แรงถีบราบออกแบบสูงสุด', 'largest design thrust')} <strong>${maxThrust} kgf ${L('ต่อต้น', 'per column')}</strong> ${note}`;
      })()
    : `${truss!.model.inp.support === 'pin-pin' ? 'Pin - Pin' : 'Pin - Roller'} · ${
        (truss!.model.inp.bcBraceM ?? 0) > 0
          ? L(`คอร์ดล่างต้องมีค้ำข้างไม่ห่างกว่า <strong>${num(truss!.model.inp.bcBraceM)} ม.</strong> (ใช้เป็นความยาวโก่งเดาะนอกระนาบเมื่อลมยก)`,
              `lateral braces on the bottom chord not more than <strong>${num(truss!.model.inp.bcBraceM)} m</strong> apart (out-of-plane buckling length in uplift)`)
          : L('คอร์ดล่างไม่มีค้ำข้าง ใช้ความยาวโก่งเดาะนอกระนาบเท่าช่วงพาด', 'the bottom chord has no lateral brace, so its out-of-plane buckling length is the span')
      }`;
  const size = roof
    ? L(`ทรงหลังคา <strong>${esc(roof.model.inp.roofType === 'free' ? 'กำหนดขอบเขตเอง' : roof.model.inp.roofType.toUpperCase())}</strong> · กว้าง × ยาว <strong>${num(roof.model.inp.W)} × ${num(roof.model.inp.L)} ม.</strong> · ความชัน ${slopeText(roof.model.inp)}° · ชายคา ${num(roof.model.inp.oh)} ม. · ระยะจันทัน ${num(roof.model.inp.rafSp)} ม. · ระยะแป ${num(roof.model.inp.purSp)} ม. · ${roof.model.nodes.length} โหนด ${roof.model.elems.length} ชิ้นส่วน ${roof.model.supports.length} หัวเสา`,
        `<strong>${esc(roof.model.inp.roofType === 'free' ? 'Free outline' : roof.model.inp.roofType.toUpperCase())}</strong> roof · width × length <strong>${num(roof.model.inp.W)} × ${num(roof.model.inp.L)} m</strong> · slope ${slopeText(roof.model.inp)}° · overhang ${num(roof.model.inp.oh)} m · rafters at ${num(roof.model.inp.rafSp)} m · purlins at ${num(roof.model.inp.purSp)} m · ${roof.model.nodes.length} nodes, ${roof.model.elems.length} elements, ${roof.model.supports.length} columns`)
    : L(`โครงถัก <strong>${esc(truss!.model.inp.type.toUpperCase())}</strong> (${esc(truss!.model.inp.modelMode)}) · ช่วงพาด <strong>${num(truss!.model.inp.span)} ม.</strong> · สูง <strong>${num(truss!.model.inp.rise)} ม.</strong> · ชายคา ${num(truss!.model.inp.oh)} ม. · ${num(truss!.model.inp.nBays)} โครง ระยะห่าง ${num(truss!.model.inp.spacing)} ม.`,
        `<strong>${esc(truss!.model.inp.type.toUpperCase())}</strong> truss (${esc(truss!.model.inp.modelMode)}) · span <strong>${num(truss!.model.inp.span)} m</strong> · rise <strong>${num(truss!.model.inp.rise)} m</strong> · overhang ${num(truss!.model.inp.oh)} m · ${num(truss!.model.inp.nBays)} trusses at ${num(truss!.model.inp.spacing)} m`);
  const basis: Array<[string, string]> = [
    [L('มาตรฐานออกแบบเหล็ก', 'Steel design'), L(`AISC 360-22 (${esc(inp.method)}) และ AISI S100-16 สำหรับเหล็กขึ้นรูปเย็น (ตัวซี ตัวแซด และ 2C)`, `AISC 360-22 (${esc(inp.method)}), and AISI S100-16 for cold-formed C, Z and boxed 2C sections`)],
    [L('น้ำหนักบรรทุก', 'Loads'), esc(codeName)],
    [L('แผ่นเหล็กและโบลต์สมอ', 'Base plates and anchors'), 'AISC Design Guide 1 (3rd ed.), ACI 318 Chapter 17, AISC 360-22 Chapter J'],
    [L('คุณสมบัติเหล็ก', 'Steel'), `<strong>${esc(grade.name)}</strong> ${tex(`F_y = ${grade.Fy}\\text{ ksc},\\; F_u = ${grade.Fu}\\text{ ksc},\\; E = 2.04 \\times 10^6\\text{ ksc},\\; G = 7.80 \\times 10^5\\text{ ksc}`)}`],
    [L('มิติและระบบโครงสร้าง', 'Structure'), size],
    [L('วิธีวิเคราะห์', 'Analysis'), roof
      ? L('โครงข้อแข็ง 3 มิติ อีลาสติกเชิงเส้น 6 องศาอิสระต่อโหนด น้ำหนักเหล็กคิดจากหน้าตัดจริง', '3D linear elastic space frame, 6 degrees of freedom per node, self-weight from the real sections')
      : L('โครงระนาบ อีลาสติกเชิงเส้น น้ำหนักเหล็กคิดจากหน้าตัดจริง', 'Linear elastic plane frame, self-weight from the real sections')],
    [L('จุดรองรับ', 'Supports'), supportBasis],
  ];
  if (roof) {
    const rods = roof.model.inp.sagRods ?? 0;
    basis.push([L('แป', 'Purlins'), L(
      `ปีกบนยึดกับแผ่นหลังคาตลอดความยาว · sag rod ${rods} แถวต่อช่วง${rods > 0 ? ' โดยต้องยึดปีกล่างของแปไม่ให้เคลื่อนด้านข้าง' : ''} · แรงลมยกตรวจด้วย${roof.model.inp.purlinUplift === 'R' ? ' R-factor (AISI S100 I6.2.1 ใช้ได้เมื่อแผ่นและสกรูตรงตามเงื่อนไขของมาตรฐาน)' : ' LTB ของปีกล่างระหว่างจุดยึด'} · ระยะรองรับที่จันทัน ${PURLIN_BEARING} ซม.`,
      `top flange held by the sheeting along its length · ${rods} sag rod rows per span${rods > 0 ? ', which must hold the bottom flange sideways' : ''} · uplift checked with ${roof.model.inp.purlinUplift === 'R' ? 'the R-factor (AISI S100 I6.2.1, only for sheeting and screws that meet its conditions)' : 'LTB of the bottom flange between braces'} · bearing length on rafters ${PURLIN_BEARING} cm`)]);
  }
  basis.push([L('หน่วยและเครื่องหมาย', 'Units and signs'), L('kgf, cm, ksc (kgf/ซม.²) · แรงตามแกนเป็นบวกเมื่อรับแรงดึง · โมเมนต์เป็นบวกเมื่อแอ่นลง', 'kgf, cm, ksc (kgf/cm²) · axial force positive in tension · moment positive when the member sags')]);
  facts(basis);

  // ── 2. Drawings ───────────────────────────────────────────────────────────────────────────────
  title('รูปโครงสร้าง', 'Structural drawings');
  if (roof) {
    const present = new Set(roof.model.elems.map((e) => e.group));
    sub(L('ผังโครงหลังคาและตำแหน่งเสา (หน่วยเมตร)', 'Roof framing plan and columns (m)'));
    html(roofPlanFigure(roof.model, L('ผังโครงหลังคา', 'Roof framing plan')), 530, { keep: true });
    html(`<div class="fig-legend">${order.filter((g) => present.has(g as RoofMemberGroup) && g !== 'king').map((g) => `<span><i style="background:${GROUP_COLOR[g as RoofMemberGroup]}"></i>${esc(L(GROUP_LABELS[g].th, GROUP_LABELS[g].en))}</span>`).join('')}</div>`, 36);
    sub(L('รูปตัดตามขวางกลางหลังคา (หน่วยเมตร)', 'Cross-section at the middle of the roof (m)'));
    html(roofSectionFigure(roof.model, L('รูปตัด', 'Section')), 240);
  } else {
    sub(L('รูปด้านโครงถักและชื่อชิ้นส่วน (หน่วยเมตร)', 'Truss elevation and member names (m)'));
    html(trussFigure(truss!.model, L('รูปด้านโครงถัก', 'Truss elevation')), 270);
  }

  // ── 3. Loads ──────────────────────────────────────────────────────────────────────────────────
  title('น้ำหนักบรรทุก', 'Loads');
  const wD = num(inp.dlRoof) + num(inp.dlCeil);
  sub(L('น้ำหนักคงที่และน้ำหนักจร', 'Dead and roof live load'));
  eq(`w_D = DL_{\\text{roof}} + DL_{\\text{ceiling}} = ${num(inp.dlRoof)} + ${num(inp.dlCeil)} = ${wD.toFixed(1)}\\text{ kg/m}^2`, L('ต่อผิวหลังคา ไม่รวมน้ำหนักเหล็ก', 'per roof surface, steel not included'));
  const slopes = roof
    ? roofSlopes(roof.model.inp)
    : [...new Set(truss!.model.members.filter((m) => m.group === 'tc').map((m) => {
        const [a, b] = [truss!.model.nodes[m.n1], truss!.model.nodes[m.n2]];
        return Number(((Math.atan2(Math.abs(b.z - a.z), Math.abs(b.x - a.x)) * 180) / Math.PI).toFixed(1));
      }))].sort((a, b) => a - b);
  if (slopes.length === 1) {
    eq(`w_{Lr} = L_r\\cos\\theta = ${num(inp.ll)} \\times \\cos(${slopes[0]}^\\circ) = ${(num(inp.ll) * Math.cos((slopes[0] * Math.PI) / 180)).toFixed(1)}\\text{ kg/m}^2`, L('ต่อผิวหลังคา จากค่าบนพื้นราบ', 'per roof surface, from the value on plan'));
  } else {
    eq(`w_{Lr} = L_r\\cos\\theta,\\quad L_r = ${num(inp.ll)}\\text{ kg/m}^2,\\quad \\theta = ${slopes[0]}^\\circ \\text{ to } ${slopes[slopes.length - 1]}^\\circ`, L('ต่อผิวหลังคา จากค่าบนพื้นราบ', 'per roof surface, from the value on plan'));
  }
  if (truss && (truss.model.inp.ptTop > 0 || truss.model.inp.ptBot > 0)) {
    para(L(`น้ำหนักจุดที่จุดต่อ (รวมในน้ำหนักคงที่): คอร์ดบน ${num(truss.model.inp.ptTop)} kg คอร์ดล่าง ${num(truss.model.inp.ptBot)} kg ต่อจุด`, `Point loads at panel points (part of the dead load): top chord ${num(truss.model.inp.ptTop)} kg, bottom chord ${num(truss.model.inp.ptBot)} kg each`));
  }
  getLoadWarnings(inp).forEach((w) => para(`<span class="calc-warn">${L('คำเตือน', 'Warning')}: ${esc(L(w.th, w.en))}</span>`));

  sub(L('แรงลม', 'Wind'));
  const q = num(inp.wl);
  eq(`p_{W+} = ${UNIFORM_PRESSURE.toFixed(2)}\\,q = ${UNIFORM_PRESSURE.toFixed(2)} \\times ${q} = ${(UNIFORM_PRESSURE * q).toFixed(1)}\\text{ kg/m}^2`, L('กดเท่ากันทุกผืน', 'uniform pressure on every slope'));
  eq(`p_{W-} = -${UNIFORM_SUCTION.toFixed(2)}\\,q = -${UNIFORM_SUCTION.toFixed(2)} \\times ${q} = -${(UNIFORM_SUCTION * q).toFixed(1)}\\text{ kg/m}^2`, L('ดูดเท่ากันทุกผืน', 'uniform suction on every slope'));
  const directional = combos.filter((c) => c.wind);
  const windCases = roof ? ROOF_WIND_CASES : TRUSS_WIND_CASES;
  if (directional.length) {
    const hL = roof ? roofHOverL(roof.model) : trussHOverL(truss!.model);
    eq(`p = q\\,(G\\,C_p - GC_{pi}),\\quad G = ${GUST},\\; GC_{pi} = \\pm ${GCPI}`, 'ASCE 7 Fig. 27.3-1');
    eq(`\\frac{h}{L} = ${hL([1, 0]).toFixed(3)}\\text{ (X)},\\quad ${hL([0, 1]).toFixed(3)}\\text{ (Y)}`, L(`ชายคาสูง ${num(inp.eaveH ?? 4)} ม. จากพื้น`, `eaves ${num(inp.eaveH ?? 4)} m above ground`));
    const normals = new Map<string, readonly number[]>();
    const addN = (n: readonly number[]) => normals.set(n.map((v) => v.toFixed(3)).join(), n);
    if (roof) roof.model.elems.forEach((e) => [...(e.roofNormal ? [e.roofNormal] : []), ...(e.windNormals ?? [])].forEach(addN));
    else truss!.model.members.filter((m) => m.group === 'tc').forEach((m) => {
      const [a, b] = [truss!.model.nodes[m.n1], truss!.model.nodes[m.n2]];
      const s = b.x >= a.x ? 1 : -1;
      addN([(-s * (b.z - a.z)) / m.L, 0, (s * (b.x - a.x)) / m.L]);
    });
    const faceName = { windward: L('ต้านลม', 'windward'), leeward: L('ท้ายลม', 'leeward'), side: L('ข้างลม', 'side') };
    const rows: string[] = [];
    windCases.forEach((c) => {
      const seen = new Set<string>();
      normals.forEach((n) => {
        const theta = (Math.atan2(Math.hypot(n[0], n[1]), Math.abs(n[2])) * 180) / Math.PI;
        const face = facing(n, c.dir);
        const key = `${face}|${theta.toFixed(1)}`;
        if (seen.has(key)) return;
        seen.add(key);
        const C = netCoefficient(n, c, hL(c.dir));
        rows.push(row([c.id, L(c.th, `Wind towards ${c.id.slice(0, 2)}, largest ${c.effect === 'down' ? 'pressure' : 'suction'}`), faceName[face], [theta.toFixed(1)], [externalCp(face, theta, hL(c.dir), c.effect).toFixed(3)], [c.effect === 'down' ? `−${GCPI}` : `+${GCPI}`], [C.toFixed(3)], [(q * C).toFixed(1)]]));
      });
    });
    table([8, 30, 13, 10, 10, 10, 9, 10], [L('กรณี', 'Case'), L('ทิศลม', 'Wind'), L('ผืนหลังคา', 'Slope'), ['θ (°)'], ['Cp'], ['GCpi'], [L('สัมประสิทธิ์', 'Net')], ['p (kg/m²)']], rows);
  }

  sub(L('น้ำหนักรวมที่กระทำแต่ละกรณี', 'Total applied load of each case'));
  const caseName = (c: LoadCombination) => (lang === 'th' ? c.name : c.name
    .replace(/ \(น้ำหนัก[^)]*\)/, '').replace(' (+W กดลม)', '').replace(' (−W แรงยก)', '').replace('(ใช้งาน)', '(service)')
    .replace(/ลม (\S+) กดสูงสุด/, 'wind $1, largest pressure').replace(/ลม (\S+) ดูดสูงสุด/, 'wind $1, largest suction'));
  const unitCases = res.displayCases.filter((c) => !combos.some((k) => k.id === c.id));
  const applied = (id: string) => {
    const a = res.appliedByCase[id] as { Fx: number; Fy?: number; Fz: number };
    return { Fx: a.Fx, Fy: a.Fy ?? 0, Fz: a.Fz };
  };
  table([12, 43, 15, 15, 15], [L('กรณี', 'Case'), L('คำอธิบาย', 'Description'), ['ΣFx (kgf)'], ['ΣFy (kgf)'], [L('ΣFz ลง (kgf)', 'ΣFz down (kgf)')]],
    unitCases.map((c) => {
      const a = applied(c.id);
      return row([c.id, caseName(c), [int(a.Fx)], [int(a.Fy)], [int(-a.Fz)]]);
    }));
  if (truss) para(L('ค่าต่อโครงถัก 1 โครง', 'Values for one truss'));

  sub(L('การรวมน้ำหนักบรรทุก', 'Load combinations'));
  const signed = (v: number) => (v > 0 ? `+${v.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}` : v.toFixed(3).replace(/0+$/, '').replace(/\.$/, ''));
  table([10, 48, 10, 10, 10, 12], [L('รหัส', 'ID'), L('สมการ', 'Combination'), ['D'], ['Lr'], ['W'], L('ใช้ตรวจ', 'For')],
    combos.filter((c) => !c.wind).map((c) => row([{ raw: `<strong>${esc(c.id)}</strong>` }, caseName(c), [signed(c.D).replace('+', '')], [signed(c.Lr).replace('+', '')], [signed(c.W)], c.isStrength ? L('กำลัง', 'Strength') : L('แอ่นตัว', 'Deflection')])));
  if (directional.length) {
    para(L(`สมการที่มีลมทุกสมการคำนวณซ้ำกับลมแยกผืนตามทิศ ${windCases.length} กรณีข้างต้น รวมเพิ่ม ${directional.length} สมการ ชื่อสมการต่อท้ายด้วยรหัสกรณีลม`, `Every combination with wind is repeated with the ${windCases.length} directional cases above, ${directional.length} more combinations in all. Their names end with the wind case.`));
  }

  // ── 4. Results ────────────────────────────────────────────────────────────────────────────────
  title('สรุปผลการออกแบบ', 'Summary of results');
  html(`<p>${badge(stability.isStable, 'STABLE', 'UNSTABLE')} Max D/C = <strong>${res.maxDC.toFixed(2)}</strong> ${badge(res.allPass)}${failNotes.length ? ` <strong>${esc(failNotes.join(' · '))}</strong>` : ''}</p>`, 26);
  html(`<p>${L('แผ่นเหล็กหัวเสาและโบลต์สมอ', 'Column-head plate and anchor rods')}: D/C <strong>${base.dc.toFixed(2)}</strong> ${badge(base.pass)} · ${L('น้ำหนักเหล็กรวม', 'Total steel weight')} <strong>${int(exchange.totals.totalSteelWeightKg)} kg</strong> · ${L('แรงลงหัวเสารวมใช้งาน', 'Total service load on columns')} <strong>${int(exchange.totals.totalServiceDownKgf)} kgf</strong></p>`, 42);
  table([25, 7, 9, 10, 17, 9, 10, 8, 5.5, 8], [L('กลุ่ม', 'Group'), [L('จำนวน', 'No.')], [L('ยาวรวม (ม.)', 'Length (m)')], L('ชิ้นวิกฤต', 'Governing'), L('หน้าตัด', 'Section'), ['P (kgf)'], ['Mx (kg-m)'], [L('แอ่น (ซม.)', 'Δ (cm)')], ['D/C'], L('ผล', 'Result')],
    groups.map(({ g, all }) => {
      const w = pickWorst(all);
      const pass = all.every((e) => e.pass) && (!truss || truss.result.deflPass || (g !== 'tc' && g !== 'bc'));
      const defl = truss ? truss.result.deflCm : w.chk.deflCm;
      return row([{ raw: `<strong>${esc(L(GROUP_LABELS[g].th, GROUP_LABELS[g].en))}</strong>` }, [String(all.length * copies)], [(all.reduce((s, e) => s + e.L, 0) * copies).toFixed(1)], w.id, w.sec.id, [int(w.forces.Pu)], [w.forces.Mux.toFixed(1)], [defl.toFixed(2)], [w.dc.toFixed(2)], { raw: badge(pass) }]);
    }), 36);
  const labelOf = (key: 'N' | 'V' | 'M') => ({ N: L('แรงตามแกน N (kgf)', 'Axial N (kgf)'), V: L('แรงเฉือน V (kgf)', 'Shear V (kgf)'), M: L('โมเมนต์ M (kgf-m)', 'Moment M (kgf-m)') })[key];
  const geo = roof
    ? { pts: roof.model.nodes.map((n): [number, number] => [n.x, n.z]), bars: roofSectionElems(roof.model).map((i) => ({ i, ...roof.model.elems[i] })) }
    : { pts: truss!.model.nodes.map((n): [number, number] => [n.x, n.z]), bars: truss!.model.members.map((m, i) => ({ i, n1: m.n1, n2: m.n2, L: m.L })) };
  // Combination with the largest moment, or axial force in a truss, on this frame
  const drawn = geo.bars.length ? geo.bars.map((b) => items[b.i]).reduce((a, e) => (e.dc > a.dc ? e : a)).gov : undefined;
  if (drawn && res.lineByCase[drawn.id]) {
    sub(L(`ไดอะแกรมแรงภายในของ${roof ? 'โครงกลางหลังคา' : 'โครงถัก'} สมการ ${drawn.id}: ${caseName(drawn)}`, `Internal forces of ${roof ? 'the middle frame' : 'the truss'}, combination ${drawn.id}: ${caseName(drawn)}`));
    (['N', 'V', 'M'] as const).forEach((k) => html(sectionDiagram(geo, res.lineByCase[drawn.id], k, labelOf(k), Boolean(truss)), 200));
  }

  // ── 5. Members ────────────────────────────────────────────────────────────────────────────────
  if (detailed) {
    title('รายการคำนวณชิ้นส่วน', 'Member calculations');
    para(L('แสดงชิ้นวิกฤตของแต่ละกลุ่ม ทุกบรรทัดแทนค่าด้วยตัวเลขที่พิมพ์ คำนวณซ้ำด้วยมือได้ค่าเดียวกันในช่วงการปัดเศษ', 'The governing member of each group. Every line can be repeated by hand from the printed numbers, within rounding.'), true);
    const chains: MemberChain[] = roof ? memberChains(roof.model) : [];
    const elemsOf = roof ? roof.model.elems : truss!.model.members;
    groups.forEach(({ g, all }, gi) => {
      const w = pickWorst(all);
      const { sec, chk, forces } = w;
      const p = sectionProps(sec);
      const name = L(GROUP_LABELS[g].th, GROUP_LABELS[g].en);
      html(`<div class="calc-member-head"><div><div class="calc-member-title">${chapter}.${gi + 1} ${esc(name)}: ${esc(w.id)}</div><div class="calc-member-sub">${esc(sectionName(sec.name))} · ${esc(w.gov.id)}: ${esc(caseName(w.gov))} · ${all.length * copies} ${L('ชิ้นในกลุ่ม', 'members in the group')}</div></div>${badge(w.pass, `PASS · D/C ${chk.dc.toFixed(2)}`, `FAIL · D/C ${chk.dc.toFixed(2)}`)}</div>`,
        62, { keep: true, toc: { level: 2, text: `${chapter}.${gi + 1} ${name}` } });
      const prop = (sym: string, v: number, unit: string) => tex(`${sym} = ${digits(v)}\\text{ ${unit}}`);
      html(`<div class="calc-props-strip">${[
        prop('A', sec.A, 'cm²'), prop('I_x', sec.Ix, 'cm⁴'), prop('I_y', sec.Iy, 'cm⁴'), prop('S_x', sec.Sx, 'cm³'), prop('S_y', sec.Sy, 'cm³'), prop('Z_x', sec.Zx, 'cm³'),
        prop('r_x', sec.rx, 'cm'), prop('r_y', sec.ry, 'cm'), prop('J', p.J, 'cm⁴'), prop('C_w', p.Cw, 'cm⁶'), prop('F_y', chk.Fy, 'ksc'), prop('L', w.L, 'm'),
        prop('L_x', chk.Lbx, 'cm'), prop('L_y', chk.Lby, 'cm'), prop('L_b', chk.Lb, 'cm'), prop('C_b', chk.Cb, ''),
      ].join(' &ensp; ')}<br>${[prop('P', forces.Pu, 'kgf'), prop('M_x', forces.Mux, 'kg-m'), prop('M_y', forces.Muy, 'kg-m'), prop('V', forces.Vu, 'kgf')].join(' &ensp; ')}</div>`, 88, { keep: true });
      const chain = chains.find((c) => c.elems.includes(w.index)) ?? { elems: [w.index], nodes: [elemsOf[w.index].n1, elemsOf[w.index].n2], stations: [0, w.L] };
      const line = res.lineByCase[w.gov.id];
      if (line) html(memberDiagrams(chainDiagram(chain, elemsOf, line), { N: labelOf('N'), V: labelOf('V'), M: labelOf('M') }), 116);
      const steps = memberSteps(sec, chk, forces);
      let no = 0;
      printSteps(steps, (k) => `${++no}) ${L(STEP_LABELS[k].th, STEP_LABELS[k].en)}`);
      eq(`\\Delta = ${chk.deflCm.toFixed(2)}\\text{ cm} ${chk.deflPass ? '\\le' : '>'} \\frac{L}{${chk.deflLimitRatio}} = \\frac{${(chk.deflSpanM * 100).toFixed(0)}}{${chk.deflLimitRatio}} = ${chk.deflAllowCm.toFixed(2)}\\text{ cm}`, L('น้ำหนักใช้งาน D + Lr', 'service load D + Lr'));
      html(`<div class="calc-eq-line"><span>${badge(chk.dcInt <= 1, 'INTERACTION OK', 'INTERACTION NG')} ${badge(chk.rV <= 1, 'SHEAR OK', 'SHEAR NG')} ${badge(chk.deflPass, 'DEFLECTION OK', 'DEFLECTION NG')}</span>${w.pass ? '' : `<span class="calc-warn">${esc(L(chk.reason, chk.reasonEn))}</span>`}</div>`, 26);
    });
  }

  function printSteps<G extends string>(steps: CalcStep<G>[], label: (g: G) => string) {
    let at: G | undefined;
    steps.forEach((s) => {
      if (s.group !== at) {
        at = s.group;
        html(`<div class="calc-step-label">${esc(label(s.group))}</div>`, 24, { keep: true });
      }
      eq(s.latex, s.ref);
    });
  }

  // ── 6. Equilibrium ────────────────────────────────────────────────────────────────────────────
  title('ตรวจสอบสมดุลแรง', 'Equilibrium check');
  const reaction = (id: string): [number, number, number] => {
    if (!roof) {
      const r = truss!.result.reactByCase[id];
      return [r.left.Rx + r.right.Rx, 0, r.left.Rz + r.right.Rz];
    }
    return Object.values(roof.result.reactionsByCase[id]).reduce<[number, number, number]>((s, r) => [s[0] + r.Rx, s[1] + r.Ry, s[2] + r.Rz], [0, 0, 0]);
  };
  const errorOf = (id: string) => {
    const a = applied(id);
    const r = reaction(id);
    const whole = Math.max(1, Math.hypot(a.Fx, a.Fy, a.Fz));
    return (100 * Math.hypot(a.Fx + r[0], a.Fy + r[1], a.Fz + r[2])) / whole;
  };
  para(L('แรงที่กระทำรวมจากแบบจำลองต้องเท่ากับแรงปฏิกิริยารวมทุกทิศทางและทุกกรณี', 'In every case the sum of the applied loads must equal the sum of the reactions in each direction.'), true);
  table([16, 12, 12, 13, 12, 12, 13, 10], [L('กรณี', 'Case'), ['ΣFx'], ['ΣFy'], ['ΣFz'], ['ΣRx'], ['ΣRy'], ['ΣRz'], [L('ต่าง (%)', 'Diff. (%)')]],
    [...unitCases, ...combos.filter((c) => !c.wind)].map((c) => {
      const a = applied(c.id);
      const r = reaction(c.id);
      return row([c.id, [int(a.Fx)], [int(a.Fy)], [int(a.Fz)], [int(r[0])], [int(r[1])], [int(r[2])], [errorOf(c.id).toFixed(3)]]);
    }));
  const worstErr = Math.max(...res.displayCases.map((c) => errorOf(c.id)));
  html(`<p>${L(`ผลต่างมากที่สุดจากทั้งหมด ${res.displayCases.length} กรณี`, `Largest difference over all ${res.displayCases.length} cases`)}: <strong>${worstErr.toFixed(3)}%</strong> ${badge(worstErr < 0.1, 'OK', 'NG')}</p>`, 24);
  sub(L('ตรวจน้ำหนักรวมด้วยมือ', 'Hand check of the total load'));
  const weightOne = exchange.totals.totalSteelWeightKg / copies;
  const area = roof
    ? (() => {
        const i = roof.model.inp;
        if (i.roofType === 'free') return { latex: 'A = \\textstyle\\sum A_{\\text{slope}}\\cos\\theta', plan: roofPlan(i).area };
        const wing = i.roofType === 'L' || i.roofType === 'T' ? (num(i.wingW ?? 4) + 2 * num(i.oh)) * num(i.wingL ?? 5) : 0;
        return { latex: `A = (${num(i.W)} + 2 \\times ${num(i.oh)})(${num(i.L)} + 2 \\times ${num(i.oh)})${wing ? ` + (${num(i.wingW ?? 4)} + 2 \\times ${num(i.oh)})(${num(i.wingL ?? 5)})` : ''}`, plan: (num(i.W) + 2 * num(i.oh)) * (num(i.L) + 2 * num(i.oh)) + wing };
      })()
    : { latex: `A = (${num(truss!.model.inp.span)} + 2 \\times ${num(truss!.model.inp.oh)})(${num(truss!.model.inp.spacing)})`, plan: (num(truss!.model.inp.span) + 2 * num(truss!.model.inp.oh)) * num(truss!.model.inp.spacing) };
  const free = roof?.model.inp.roofType === 'free' ? roofPlan(roof.model.inp) : null;
  const surface = free
    ? free.surface
    : roof
    ? area.plan / Math.cos((slopes[0] * Math.PI) / 180)
    : truss!.model.members.filter((m) => m.group === 'tc').reduce((s, m) => s + m.L, 0) * num(truss!.model.inp.spacing);
  const points = truss ? truss.model.inp.ptTop * Math.max(0, truss.model.topIds.length - 2) + truss.model.inp.ptBot * Math.max(0, truss.model.botIds.length - 2) : 0;
  const compare = (byHand: number, fem: number) => `${byHand > 0 ? (100 * (fem / byHand - 1)).toFixed(1) : '0.0'}\\%`;
  const feL = -applied('Lr').Fz;
  const feD = -applied('DL').Fz;
  eq(`${area.latex} = ${area.plan.toFixed(2)}\\text{ m}^2`, L('พื้นที่บนพื้นราบ', 'plan area'));
  eq(`A_s = ${free ? '\\textstyle\\sum A_{\\text{slope}}' : roof ? `\\frac{A}{\\cos\\theta} = \\frac{${area.plan.toFixed(2)}}{\\cos(${slopes[0]}^\\circ)}` : '\\textstyle\\sum L_{tc} \\times s'} = ${surface.toFixed(2)}\\text{ m}^2`, L('พื้นที่ผิวหลังคา', 'roof surface'));
  const handL = num(inp.ll) * area.plan;
  const handD = wD * surface + weightOne + points;
  eq(`W_{Lr} = ${num(inp.ll)} \\times ${area.plan.toFixed(2)} = ${digits(handL)}\\text{ kgf},\\quad \\text{FEM} = ${digits(feL)}\\text{ kgf}\\;(${compare(handL, feL)})`);
  eq(`W_D = ${wD} \\times ${surface.toFixed(2)} + ${digits(weightOne)}_{\\text{steel}}${points ? ` + ${points}` : ''} = ${digits(handD)}\\text{ kgf},\\quad \\text{FEM} = ${digits(feD)}\\text{ kgf}\\;(${compare(handD, feD)})`);

  // ── 7. Reactions ──────────────────────────────────────────────────────────────────────────────
  title('แรงที่ถ่ายลงหัวเสา', 'Forces on the columns');
  para(L('บวกคือกดลงบนเสา ลบคือยกขึ้น ค่าใช้งานคือ D + Lr ค่าออกแบบเป็นค่าสูงสุดจากทุกสมการกำลัง ใช้ออกแบบเสาและฐานรากต่อได้', 'Positive presses on the column, negative lifts it. Service is D + Lr; design values are the largest over all strength combinations.'), true);
  table([9, 8, 8, 14, 9, 8, 8, 9, 9, 9, 9], [L('เสา', 'Column'), [L('X (ม.)', 'X (m)')], [L('Y (ม.)', 'Y (m)')], L('การยึดแนวราบ', 'Restraint'), ['D'], ['Lr'], ['W+'], [L('ใช้งาน', 'Service')], [L('กดออกแบบ', 'Design down')], [L('ยกออกแบบ', 'Design uplift')], [L('ราบออกแบบ', 'Design horiz.')]],
    exchange.supports.map((s) => row([{ raw: `<strong>${esc(s.label)}</strong>` }, [s.x.toFixed(2)], [s.y.toFixed(2)], L(SUPPORT_TYPE_LABEL[s.restraint ?? 'pin'].th, SUPPORT_TYPE_LABEL[s.restraint ?? 'pin'].en), [int(s.unfactored.DL.fzDownKgf)], [int(s.unfactored.Lr.fzDownKgf)], [int(s.unfactored.Wp.fzDownKgf)], [int(s.envelope.serviceDownKgf)], [int(s.envelope.maxFactoredDownKgf)], [int(Math.min(0, s.envelope.maxFactoredUpliftKgf))], [int(s.envelope.maxHorizontalKgf)]])), 24);

  // ── 8. Base plate ─────────────────────────────────────────────────────────────────────────────
  title('แผ่นเหล็กหัวเสา โบลต์สมอ และรอยเชื่อม', 'Column-head plates, anchor rods and welds');
  const g = base.inp;
  if (base.isDefault) para(`<span class="calc-warn">${L('ขนาดในหัวข้อนี้โปรแกรมเสนอให้บนเสา 25 × 25 ซม. ผู้ออกแบบยังไม่ได้ยืนยันขนาดหัวเสาและคอนกรีตของงานจริง', 'The program proposed this detail for a 25 × 25 cm column. The designer has not yet confirmed the real column and concrete.')}</span>`, true);
  html(baseFigure(base, L('แผ่นเหล็กหัวเสา', 'Column-head plate')), 258);
  facts([
    [L('แผ่นเหล็ก', 'Plate'), `${g.plateB} × ${g.plateN} ${L('ซม.', 'cm')} ${L('หนา', 'thick')} ${g.plateT} ${L('มม.', 'mm')} (SS400) ${L('บนหัวเสา', 'on a column')} ${g.colB} × ${g.colN} ${L('ซม.', 'cm')} f'c ${g.fc} ksc`],
    [L('โบลต์สมอ', 'Anchor rods'), `${g.nBolts}-M${g.boltD} ${L('เกรด', 'grade')} ${esc(g.boltGrade)} ${L('ฝังลึก', 'embedded')} ${g.hef} ${L('ซม. ปลายใส่น็อต (ไม่ใช่งอขอ)', 'cm, with a nut at the end (not a hook)')}`],
    [L('รอยเชื่อม', 'Weld'), `${L('เชื่อมมุมรอบหน้าตัด ขา', 'fillet around the section, leg')} ${g.weldLeg} ${L('มม. ลวดเชื่อม E70', 'mm, E70 electrodes')}`],
    [L('สมมติฐาน', 'Assumptions'), L('แรงลงกลางแผ่น ไม่มีโมเมนต์ที่ฐาน คอนกรีตแตกร้าวได้ ไม่นับแรงเสียดทาน เฉพาะโบลต์แถวใกล้ขอบรับแรงเฉือน', 'Load at the middle of the plate, no base moment, cracked concrete, friction ignored, only the rods next to the edge take shear')],
    ...(base.reinf ? [[L('เหล็กเสริมรับแรงสมอ', 'Anchor reinforcement'), L(`เหล็กยืนหัวเสาต้องผ่านระนาบแตกและฝังพอทั้งสองด้าน พื้นที่ไม่น้อยกว่า <strong>${base.reinf.tension.toFixed(2)} ซม.²</strong> ปลอกหัวเสารับแรงเฉือนไม่น้อยกว่า <strong>${base.reinf.shear.toFixed(2)} ซม.²</strong> (SD40)`,
      `Column bars developed on both sides of the breakout surface, at least <strong>${base.reinf.tension.toFixed(2)} cm²</strong>, and ties at the column head for shear, at least <strong>${base.reinf.shear.toFixed(2)} cm²</strong> (SD40)`)] as [string, string]] : []),
  ]);
  base.issues.forEach((i) => para(`<span class="${i.fatal ? 'calc-warn' : ''}">${i.fatal ? '✕' : '•'} ${esc(L(i.th, i.en))}</span>`));
  table([42, 14, 14, 10, 12, 8], [L('รายการตรวจ', 'Check'), [L('แรงที่ต้องการ', 'Required')], [L('กำลัง', 'Available')], ['D/C'], L('เสา / สมการ', 'Column / comb.'), L('ผล', 'Result')],
    base.checks.map((c) => row([L(c.th, c.en), [c.demand < 100 ? c.demand.toFixed(2) : int(c.demand)], [c.capacity < 100 ? c.capacity.toFixed(2) : int(c.capacity)], [c.ratio.toFixed(2)], `${c.from.support} / ${c.from.combo}`, { raw: badge(c.ratio <= 1) }])));
  para(L('หน่วย kgf ยกเว้นความหนาแผ่นเหล็กเป็น มม. และรอยเชื่อมเป็น kgf/ซม.', 'Values in kgf, except plate thickness in mm and the weld in kgf/cm.'));
  if (detailed) {
    sub(L('รายการคำนวณแผ่นเหล็กและโบลต์สมอ', 'Plate and anchor rod calculations'), true);
    para(L(`แรงออกแบบสูงสุด: กด P = ${int(base.maxN.value)} kgf (${esc(base.maxN.support)}, ${esc(base.maxN.combo)}) · ดึง T = ${int(base.maxT.value)} kgf (${esc(base.maxT.support)}, ${esc(base.maxT.combo)}) · เฉือน V = ${int(base.maxV.value)} kgf (${esc(base.maxV.support)}, ${esc(base.maxV.combo)})`,
      `Largest design forces: compression P = ${int(base.maxN.value)} kgf (${esc(base.maxN.support)}, ${esc(base.maxN.combo)}) · tension T = ${int(base.maxT.value)} kgf (${esc(base.maxT.support)}, ${esc(base.maxT.combo)}) · shear V = ${int(base.maxV.value)} kgf (${esc(base.maxV.support)}, ${esc(base.maxV.combo)})`));
    printSteps(base.steps, (k) => L(BASE_LABELS[k].th, BASE_LABELS[k].en));
  }
  sub(L('รอยเชื่อมปลายชิ้นส่วน', 'Welds at member ends'), true);
  eq(`q = \\sqrt{\\left(\\left(\\frac{P}{A}+\\frac{M_x}{S_x}\\right)t\\right)^2+\\left(\\frac{V}{d_w}\\right)^2},\\qquad w_{req} = \\frac{q}{${inp.method === 'LRFD' ? '0.75' : '0.50'} \\times 0.6 \\times 4920 \\times 0.707}`, 'AISC J2.4');
  table([34, 22, 11, 13, 10, 10], [L('กลุ่ม', 'Group'), L('หน้าตัด', 'Section'), L('ชิ้น', 'Member'), L('สมการ', 'Comb.'), ['q (kgf/cm)'], [L('ขา (มม.)', 'Leg (mm)')]],
    welds.map((w) => row([L(GROUP_LABELS[w.group].th, GROUP_LABELS[w.group].en), w.sec.id, w.memberId, w.combo, [int(w.q)], [`${w.leg}${w.cjp ? ' *' : ''}`]])));
  para(L('เชื่อมมุมรอบหน้าตัดด้วยลวด E70 ขนาดไม่น้อยกว่าค่าต่ำสุดใน AISC Table J2.4', 'Fillet welds around the section with E70 electrodes, not less than AISC Table J2.4') + (welds.some((w) => w.cjp) ? L(' · * ขาเชื่อมใหญ่เมื่อเทียบกับผนังเหล็ก แนะนำเชื่อมร่องเต็มหนา', ' · * the leg is large for the wall, a full-penetration groove weld is better') : ''));

  // ── 9. Quantities ─────────────────────────────────────────────────────────────────────────────
  title('ปริมาณเหล็กรูปพรรณ', 'Steel quantities');
  table([33, 9, 12, 11, 9, 13, 13], [L('หน้าตัด', 'Section'), [L('ท่อน', 'Pieces')], [L('ยาวสุทธิ (ม.)', 'Net length (m)')], [L('เส้น 6 ม.', '6 m bars')], [L('เศษ (%)', 'Offcut (%)')], [L('น้ำหนักสุทธิ (kg)', 'Net weight (kg)')], [L('น้ำหนักซื้อ (kg)', 'Weight to buy (kg)')]],
    [...boq.rows.map((r) => row([sectionName(r.sec.name), [int(r.pieces)], [r.netLengthM.toFixed(1)], [int(r.bars6m)], [r.wastePct.toFixed(1)], [int(r.netWeightKg)], [int(r.weightKg)]])),
      row([L('รวม', 'Total'), [int(boq.totalPieces)], [boq.totalNetLengthM.toFixed(1)], [int(boq.totalBars6m)], [boq.wastePct.toFixed(1)], [int(boq.totalNetWeightKg)], [int(boq.totalWeightKg)]], 'sum')]);
  para(L('ตัดจากเหล็กเส้นละ 6 ม. ตามความยาวแนวศูนย์กลาง ไม่รวมแผ่นเหล็ก โบลต์ และลวดเชื่อม', 'Cut from 6 m bars by centreline length, without plates, rods and welding.'));

  // ── 10. Signatures ────────────────────────────────────────────────────────────────────────────
  title('ลงนาม', 'Signatures');
  const dots = '.'.repeat(56);
  html(`<div class="a4-sign-grid"><div class="a4-sign-box"><strong>${L('ผู้คำนวณ / ออกแบบโครงสร้าง', 'Structural engineer')}</strong><div class="a4-sign-line"></div><div>${L('ชื่อ-สกุล', 'Name')}: ${esc(inp.engineer || dots)}</div><div>${L('เลขที่ใบอนุญาต', 'Licence no.')}: ${esc(inp.licenseNo || dots)}</div></div><div class="a4-sign-box"><strong>${L('ผู้ตรวจสอบ', 'Checked by')}</strong><div class="a4-sign-line"></div><div>${L('ชื่อ-สกุล', 'Name')}: ${dots}</div><div>${L('วันที่', 'Date')}: ${dots}</div></div></div>`, 150);

  const project = exchange.projectName;
  const picture = roof ? roofSectionFigure(roof.model, L('รูปตัด', 'Section')) : trussFigure(truss!.model, L('รูปด้าน', 'Elevation'));
  const cover = (pages: number) => `<div class="book-cover"><h1>${L('รายการคำนวณโครงสร้างเหล็ก', 'Structural Steel Calculations')}</h1><h2>${roof ? L('โครงหลังคาเหล็ก', 'Steel roof frame') : L('โครงถักเหล็ก', 'Steel truss')}</h2><div class="cover-project">${esc(project)}</div>${picture}<table class="a4-table"><colgroup><col style="width:32%"><col style="width:68%"></colgroup><tbody>${[
    [L('วิศวกรผู้ออกแบบ', 'Structural engineer'), esc(inp.engineer || '-')],
    [L('เลขที่ใบอนุญาต', 'Licence no.'), esc(inp.licenseNo || '-')],
    [L('มาตรฐาน', 'Standards'), `AISC 360-22 (${esc(inp.method)}), AISI S100-16, ACI 318, ${esc(codeName)}`],
    [L('ผลชิ้นส่วนเหล็ก', 'Steel members'), `Max D/C = ${res.maxDC.toFixed(2)} ${badge(res.allPass)}`],
    [L('ผลแผ่นเหล็กและโบลต์สมอ', 'Plates and anchor rods'), `D/C = ${base.dc.toFixed(2)} ${badge(base.pass)}${base.isDefault ? ` ${L('รอยืนยันขนาดหัวเสา', 'column size to be confirmed')}` : ''}`],
    [L('วันที่', 'Date'), esc(date)],
    [L('จำนวนหน้า', 'Pages'), L(`${pages} หน้า`, String(pages))],
  ].map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</tbody></table></div>`;
  return { lang, project, date, cover, blocks };
}

/** Pages of the book. `sizes` are measured heights; without them the breaks are estimated. */
export function renderBook(book: Book, sizes: Size[] = book.blocks.map(estimate)): { html: string; pages: number } {
  const L = (th: string, en: string) => (book.lang === 'en' ? en : th);
  const { pages: body, toc } = paginate(book.blocks, sizes);
  const total = body.length + 2;
  const page = (n: number, html: string) => pageHtml({
    left: `<strong>${esc(book.project)}</strong>`, right: L('รายการคำนวณโครงสร้างเหล็ก', 'Structural steel calculations'),
    body: html, footer: `GO SteelRoof & SteelTruss 3D FEM ${APP_VERSION} · ${book.date}`, pageLabel: L(`หน้า ${n} / ${total}`, `Page ${n} / ${total}`),
  });
  const contents = `<div class="a4-sec-title">${L('สารบัญ', 'Contents')}</div><ul class="book-toc">${toc.map((t) => `<li class="l${t.level}"><span>${esc(t.text)}</span><span class="dots"></span><span>${t.page + 3}</span></li>`).join('')}</ul>`;
  return { html: [`<div class="a4-page">${book.cover(total)}</div>`, page(2, contents), ...body.map((b, i) => page(i + 3, b))].join(''), pages: total };
}

export function buildSteelFullCalcReportHTML(params: BookParams): string {
  return renderBook(buildBook(params)).html;
}

/** Wraps the calculation book in a standalone, printable HTML document. */
export function buildStandaloneReportDocument(bodyHtml: string, title: string, lang: BookLang = 'th'): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=840" />
  <title>${esc(title)} — Calculation Book</title>
  ${KATEX_PRINT_CSS_LINK}
  <style>
    body { margin: 0; padding: 14px; background: #e5e7eb; }
    @media print { body { padding: 0; background: #fff; } }
    ${BOOK_CSS}
  </style>
</head>
<body>${bodyHtml}</body>
</html>`;
}
