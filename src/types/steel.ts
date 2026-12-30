import type { BookSetup } from '../engine/bookSetup';
export type DesignMethod = 'LRFD' | 'ASD';
export type LoadCode = 'thai2566' | 'aisc' | 'both';
export type SteelGradeId = 'SS400' | 'A36' | 'SS490' | 'SM490';
export type SectionType = 'C' | 'Z' | '2C' | 'BOX' | 'H' | 'L' | '2L' | 'PIPE';
export type RoofType = 'leanto' | 'gable' | 'hip' | 'manila' | 'L' | 'T' | 'free';

/** Corner of a free outline with the settings of the edge that starts there (corners run counter-clockwise) */
export interface RoofEdge {
  x: number;
  y: number;
  /** Vertical gable wall instead of a slope */
  gable?: boolean;
  /** Own slope of this side (degrees); the slope of the whole roof when absent */
  slopeDeg?: number;
}
export type ViewMode3D = 'shaded' | 'hidden' | 'wireframe';
export type ColorMode3D = 'group' | 'section' | 'dc';
export type SaveState = 'local' | 'dirty' | 'saving' | 'saved';

export interface ToastMessage {
  id: number;
  text: string;
  type: 'info' | 'success' | 'warn' | 'error';
}

export type RoofMemberGroup =
  | 'eave'
  | 'rafter'
  | 'king'
  | 'ridge'
  | 'bridge'
  | 'hip'
  | 'valley'
  | 'purlin'
  | 'strut';

export type TrussMemberGroup = 'tc' | 'bc' | 'vt' | 'dg';

export interface SteelGrade {
  name: string;
  Fy: number; // kgf/cm^2 (ksc)
  Fu: number; // kgf/cm^2 (ksc)
  E: number;  // kgf/cm^2 (ksc)
}

export interface SteelSection {
  id: string;
  name: string;
  type: SectionType;
  d: number;   // depth (mm)
  b: number;   // width (mm)
  c?: number;  // lip (mm)
  t: number;   // wall/flange thickness (mm)
  tw?: number; // web thickness (mm)
  tf?: number; // flange thickness (mm)
  A: number;   // area (cm^2)
  Ix: number;  // strong-axis moment of inertia (cm^4)
  Iy: number;  // weak-axis moment of inertia (cm^4)
  Sx: number;  // elastic section modulus x (cm^3)
  Sy: number;  // elastic section modulus y (cm^3)
  Zx: number;  // plastic section modulus x (cm^3)
  Zy: number;  // plastic section modulus y (cm^3)
  rx: number;  // radius of gyration x (cm)
  ry: number;  // radius of gyration y (cm)
  J?: number;  // torsional constant (cm^4)
  Cw?: number; // warping constant (cm^6)
  w: number;   // unit weight (kg/m)
  priceKg: number;
  FyOvr?: number; // override Fy for G450 cold-formed purlins (ksc)
  isColdFormed?: boolean;
}

export interface LoadCombination {
  id: string;
  name: string;
  D: number;
  Lr: number;
  W: number;
  isStrength: boolean;
  /** Key of the wind case when the coefficients differ between slopes; absent for uniform pressure or suction */
  wind?: string;
}

export interface Node3D {
  id: number;
  x: number;
  y: number;
  z: number;
  label?: string;
}

export interface Support3D {
  id: string;
  nodeId: number;
  x: number;
  y: number;
  z: number;
  label?: string;
  fixRx?: boolean;
  fixRy?: boolean;
  fixRz?: boolean;
  /** Horizontal restraint; the vertical direction is always held. Defaults to pin. */
  type?: SupportType;
  /** Horizontal spring stiffness (kgf/cm), used when type is 'spring' */
  k?: number;
  /** Position-based key used to store a setting for this column */
  key?: string;
  /** Real position of an imported column when it differs from the beam line (m) */
  srcX?: number;
  srcY?: number;
  /** Direction this column releases when the far side of the roof is on rollers */
  farRelease?: SupportType;
}

export type SupportType = 'pin' | 'rollerX' | 'rollerY' | 'rollerXY' | 'spring';
/** Setting for all columns: every head pinned, far side on rollers, or every head on springs */
export type SupportMode = 'pin' | 'roller' | 'spring';

export interface ModelIssue {
  /** An error means the model does not represent the input, so the roof cannot be reported as passing */
  level: 'error' | 'info';
  th: string;
  en: string;
}

export interface RoofElement {
  id: string;
  group: RoofMemberGroup;
  n1: number;
  n2: number;
  L: number;
  secId: string;
  tribW: number;
  designSpan?: number;
  isOverhang?: boolean;
  /** Unbraced length about weak axis in meters (e.g., purlin spacing on rafters) */
  unbracedLbM?: number;
  /** Unbraced length of the bottom flange, which the roof does not hold when wind lifts it (m) */
  lbBottomM?: number;
  /** Length over which service deflection is measured (m): whole member between real supports */
  deflSpanM?: number;
  /** Optional roof slope surface normal unit vector for normal wind pressure */
  roofNormal?: [number, number, number];
  /** Normals of the slopes whose edge an eave or ridge beam carries; the load strip is shared equally between them */
  windNormals?: Array<[number, number, number]>;
  /** Position-based key used to store a section for this member */
  key?: string;
  isOverridden?: boolean;
}

/** Plate and anchor rods on top of the concrete columns; all supports share one detail */
export interface BaseInputs {
  /** Cylinder strength of the column concrete (ksc) */
  fc: number;
  /** Column head (cm): B along the width of the steel section, N along its depth */
  colB: number;
  colN: number;
  plateB: number;
  plateN: number;
  plateT: number; // mm
  boltD: 12 | 16 | 20 | 24 | 30; // mm
  nBolts: 2 | 4;
  boltGrade: 'SS400' | '8.8';
  /** Effective embedment (cm) */
  hef: number;
  /** Rod centre to plate edge (cm) */
  boltEdge: number;
  weldLeg: number; // mm
  /** Column bars and ties carry the breakout cone instead of plain concrete */
  anchorReinf: boolean;
}

/** Changes made by hand to the level beams inside the walls and the king posts, by position on the plan (m) */
export interface FloorEdits {
  /** Beam lines taken out and drawn: x1, y1, x2, y2 */
  cut: Array<[number, number, number, number]>;
  add: Array<[number, number, number, number]>;
  postOff: Array<[number, number]>;
  postOn: Array<[number, number]>;
}

export interface RoofInputs {
  projectName?: string;
  engineer?: string;
  licenseNo?: string;
  roofType: RoofType;
  W: number;
  L: number;
  wingW?: number;
  wingL?: number;
  /** Outline of a free roof (roofType 'free'); W and L then hold the size of the box around it */
  outline?: RoofEdge[];
  manilaRatio?: number; // % (30..80)
  slopeDeg: number;
  oh: number;
  rafSp: number;
  colSp: number;
  /** Columns on a grid, inside the house too, with level beams along every line both ways */
  gridBeams?: boolean;
  /** Bays of the grid from the first line (m); equal bays of colSp when absent. The last line is always the far wall */
  gridX?: number[];
  gridY?: number[];
  floorEdits?: FloorEdits;
  enablePurlin: boolean;
  purSp: number;
  diagStrut: boolean;
  /** Beams under long rafters, so that no rafter spans more than rafterMax (m, along the slope) */
  rafterBeam?: boolean;
  rafterMax?: number;
  /** Rows of sag rods between rafters: 0, 1 or 2 */
  sagRods?: number;
  /** How the free bottom flange of a purlin is checked under uplift: LTB between sag rods, or the AISI R factor */
  purlinUplift?: 'lb' | 'R';
  /** Adds wind cases with separate windward, leeward and side coefficients to the uniform ones */
  windByFace?: boolean;
  /** Height of the eave above ground (m) and exposure, used for h/L and the legal minimum pressure */
  eaveH?: number;
  terrain?: 'urban' | 'open';
  method: DesignMethod;
  loadCode: LoadCode;
  steelGrade: SteelGradeId;
  dlRoof: number;  // kg/m^2
  dlCeil: number;  // kg/m^2
  ll: number;      // kg/m^2
  wl: number;      // kg/m^2 (basic design wind pressure)
  sections: Record<Exclude<RoofMemberGroup, 'strut'>, string>;
  /** Column-head plate; absent until the user confirms it */
  base?: BaseInputs;
  supportMode?: SupportMode;
  /** Horizontal stiffness of one column head (kgf/cm) for spring supports */
  supportK?: number;
  /** Restraint of single columns, keyed by position (see supportKey) */
  supportOverrides?: Record<string, SupportType>;
  /** Optional per-member section overrides keyed by position (see memberKey) */
  memberOverrides?: Record<string, string>;
  /** Optional world origin (m) from RC-FloorFEM rc-columns.v1.json for zero-offset round-trip export; z is the column-head level */
  planOrigin?: { x: number; y: number; z?: number };
  /** Optional exact RC column coordinates relative to planOrigin */
  customSupports?: Array<{ id: string; label: string; x: number; y: number }>;
  /** Metadata label of imported RC storey */
  importedFromLabel?: string;
}

export interface MemberForces {
  Pu: number;  // kgf (+ tension, - compression)
  Mux: number; // kgf-m (strong axis)
  Muy: number; // kgf-m (weak axis)
  Vu: number;  // kgf (shear)
  M1: number;
  M2: number;
  /** Largest strong-axis moment that compresses the top flange, and the bottom flange (kgf-m, both ≥ 0) */
  Mpos?: number;
  Mneg?: number;
  /** Moment gradient factors (AISC F1-1) that go with Mpos and Mneg; 1.0 when absent */
  CbPos?: number;
  CbNeg?: number;
  /** End reaction pulls the member off its support, so web crippling does not apply */
  uplift?: boolean;
}

export type FlexureLimit =
  | 'yield' | 'plastic' | 'flb' | 'wlb' | 'ltb-inelastic' | 'ltb-elastic' | 'ltb' | 'distortional' | 'rfactor';
export type CompressionMode = 'flexural' | 'torsional' | 'angle-e5' | 'distortional';

export interface AiscCheckResult {
  /** Specification used: cold-formed C, Z and 2C go to AISI S100, everything else to AISC 360 */
  code: 'AISC' | 'AISI';
  /** Design factors actually applied (φ, or 1/Ω for ASD) */
  phiP: number;
  phiB: number;
  phiV: number;
  /** Effective area at the buckling stress (cm²) */
  Ae: number;
  Mnx: number; // nominal strong-axis strength, kgf-m
  Lb: number; // unbraced length of the compression flange that governs bending, cm
  Cb: number;
  flexLimit: FlexureLimit;
  /** True when bending that compresses the bottom flange governs */
  bottomFlange: boolean;
  compMode: CompressionMode;
  Aw: number; // cm²
  Cv: number;
  Mny: number; // nominal weak-axis strength, kgf-m
  /** Unbraced length for twisting (cm) */
  Lz: number;
  /** Bending with shear in a cold-formed web (S100 H2); 0 where it does not apply */
  rMV: number;
  /** The free leg of an angle is on the compression side */
  stemComp: boolean;
  /** Web crippling ratio at the end bearing, purlins only */
  rW: number;
  inter: 'H1-1a' | 'H1-1b' | 'AISI H1';
  Fy: number;
  E: number;
  Kx: number;
  Lbx: number; // cm
  Lby: number; // cm
  Lspan: number; // m
  deflSpanM: number; // m
  compact: 'Compact' | 'Non-compact' | 'Slender';
  bt: number;
  lp: number;
  lr: number;
  KLrx: number;
  KLry: number;
  KLr: number;
  Fe: number;
  Fcr: number;
  Pc: number;   // kgf
  Mcx: number;  // kgf-m (includes LTB & local buckling reduction!)
  Mcy: number;  // kgf-m
  MnLTBReduction: number; // ratio Mn / Mp (<= 1.0)
  Vc: number;   // kgf
  isComp: boolean;
  rP: number;
  rMx: number;
  rMy: number;
  rV: number;
  dcInt: number;
  dc: number;
  deflCm: number;
  deflAllowCm: number;
  deflLimitRatio: number;
  deflPass: boolean;
  pass: boolean;
  reason: string;
  reasonEn: string;
}

export interface StabilityReport {
  isStable: boolean;
  singularDofCount: number;
  minPivotRatio: number;
  warnings: string[];
  warningsEn: string[];
}

export interface RoofElementResult extends RoofElement {
  sec: SteelSection;
  forces: MemberForces;
  govCombo: LoadCombination;
  chk: AiscCheckResult;
  dc: number;
  pass: boolean;
  /** Forces per combination; the background worker keeps only the governing one */
  byCase: Record<string, MemberForces>;
}

export interface RoofAnalysisResult {
  combos: LoadCombination[];
  displayCases: LoadCombination[];
  grade: SteelGrade;
  stability: StabilityReport;
  elemResults: RoofElementResult[];
  dispByCase: Record<string, Float64Array>;
  reactionsByCase: Record<string, Record<string, { Rx: number; Ry: number; Rz: number }>>;
  /** Internal forces along every element, see memberLines.ts */
  lineByCase: Record<string, Float64Array>;
  /** Resultant of the applied loads (kgf) */
  appliedByCase: Record<string, { Fx: number; Fy: number; Fz: number }>;
  maxDC: number;
  /** Stable, and every member passes strength, slenderness and deflection */
  allPass: boolean;
  totalWeightKg: number;
}

export type TrussType = 'pratt' | 'howe' | 'warren' | 'fink' | 'flat-pratt' | 'mono' | 'arch' | 'scissors';

/** Member groups of the secondary trusses, as they are listed and drawn beside the main ones */
export type SecondaryGroup = `s${TrussMemberGroup}`;

/** Webs of a secondary truss, which has level chords */
export type SecondaryType = 'pratt' | 'howe' | 'warren' | 'fink';

/** Light trusses between the main ones, standing on their panel points and carrying the roof to them */
export interface SecondaryTruss {
  type: SecondaryType;
  /** Height between chord centrelines (m) */
  depth: number;
  panels: number;
  /** One line at every n-th panel point of the main truss, counted from the middle; always one at each support */
  every: number;
  /** Distance between lateral braces of the bottom chord (m); 0 = no brace between the main trusses */
  bcBraceM: number;
  sections: Record<TrussMemberGroup, string>;
}

/** Purlins on the main trusses, with sag rods between them */
export interface TrussPurlins {
  /** Largest distance along the slope (m); one purlin always stands at every panel point */
  spacing: number;
  sec: string;
  /** Rows of sag rods in each purlin span: 0, 1 or 2 */
  sagRods: number;
  /** Round bar used as sag rod, see RODS_ROUND */
  rod: string;
  uplift: 'lb' | 'R';
  /** Rafters that lie across the secondary trusses at their panel points and carry the purlins */
  rafterSec: string;
}

/** X-bracing between the main trusses: tension-only diagonals with struts */
export interface TrussBracing {
  /** Number of braced bays, spread from the first bay to the last */
  bays: number;
  /** Panels of the top chord covered by one X in the roof plane */
  every: number;
  /** Round bar or equal angle of the diagonals */
  dg: string;
  strut: string;
  /** Upright X between the trusses with a tie along the bottom chords, which holds them sideways */
  vertical: boolean;
  vertEvery: number;
}

export type SystemGroup = 'purlin' | 'rafter' | 'sag' | 'xb' | 'xv' | 'bst' | 'btie';

/** Tension check of a round bar or an angle that works as a diagonal or sag rod */
export interface TieCheck {
  T: number;
  /** Available strength at yielding of the gross area (angles) and at rupture or on the thread (kgf) */
  yieldCap?: number;
  cap: number;
  Fy: number;
  Fu: number;
  /** Half the diagonal over the least radius of gyration (angles) */
  slender?: number;
}

/** One kind of member between the main trusses, checked for its worst position and combination */
export interface SystemItem {
  group: SystemGroup;
  sec: SteelSection;
  /** Length of the member that governs (m) */
  L: number;
  parts: Array<{ L: number; count: number }>;
  gov: LoadCombination;
  forces: MemberForces;
  chk?: AiscCheckResult;
  tie?: TieCheck;
  dc: number;
  pass: boolean;
  /** Numbers behind the forces, printed in the calculation book */
  basis: Record<string, number>;
}

export interface SystemResult {
  items: SystemItem[];
  weightTotal: number;
  maxDC: number;
  allPass: boolean;
  /** Largest force that one braced bay brings to each eave line (kgf), for the bracing of the columns */
  eaveForce: number;
}

/** Panels with webs that run on past the supports, counted from each support outwards */
export interface TrussCantilever {
  left: number;
  right: number;
  /** Length of one panel (m) */
  width: number;
}

export interface TrussInputs {
  projectName?: string;
  engineer?: string;
  licenseNo?: string;
  type: TrussType;
  modelMode: 'truss' | 'frame';
  support: 'pin-roller' | 'pin-pin';
  span: number;
  rise: number;
  edgeH: number;
  curveTop: number;
  curveBot: number;
  panels: number;
  oh: number;
  spacing: number;
  nBays: number;
  method: DesignMethod;
  loadCode: LoadCode;
  steelGrade: SteelGradeId;
  dlRoof: number;
  dlCeil: number;
  ll: number;
  wl: number;
  ptTop: number;
  ptBot: number;
  /** Distance between lateral braces of the bottom chord (m); 0 = no brace between supports */
  bcBraceM?: number;
  windByFace?: boolean;
  eaveH?: number;
  terrain?: 'urban' | 'open';
  sections: Record<TrussMemberGroup, string>;
  /** Absent when only the top chord runs past the supports */
  cantilever?: TrussCantilever;
  /** Absent when purlins alone span between the trusses */
  secondary?: SecondaryTruss;
  purlins?: TrussPurlins;
  bracing?: TrussBracing;
  /** Column-head plate; absent until the user confirms it */
  base?: BaseInputs;
}

export interface TrussNode {
  id: number;
  x: number;
  z: number;
  label: string;
  role: 'heel' | 'bot' | 'top' | 'mid';
  sup: 'left' | 'right' | null;
}

export interface TrussMember {
  id: string;
  group: TrussMemberGroup;
  n1: number;
  n2: number;
  L: number;
  tribH: number;
  isOH: boolean;
  secId: string;
}

export interface TrussModel {
  inp: TrussInputs;
  nodes: TrussNode[];
  members: TrussMember[];
  /** Panel points between the supports, both supports included */
  botIds: number[];
  topIds: number[];
  /** Panel points past each support, from the support outwards */
  out: Record<'left' | 'right', { top: number[]; bot: number[] }>;
  supLeftId: number;
  supRightId: number;
}

export interface TrussMemberResult extends TrussMember {
  sec: SteelSection;
  P: number;
  M: number;
  V: number;
  govCombo: LoadCombination;
  chk: AiscCheckResult;
  dc: number;
  pass: boolean;
  byCase: Record<string, { P: number; M: number; V: number }>;
}

/** One line of secondary trusses along the building */
export interface SecondaryLine {
  /** Panel point of the main truss it stands on, counted from the left support */
  panel: number;
  /** Position of its top chord (m) */
  x: number;
  z: number;
  /** Vertical roof load of each unit case per metre of building, upwards positive (kgf/m) */
  q: Record<string, number>;
  result: TrussAnalysisResult;
}

export interface SecondaryResult {
  model: TrussModel;
  lines: SecondaryLine[];
  /** Index of the line with the highest D/C */
  gov: number;
  /** Trusses in all lines together */
  count: number;
  weightTotal: number;
  maxDC: number;
  allPass: boolean;
}

export interface TrussAnalysisResult {
  combos: LoadCombination[];
  displayCases: LoadCombination[];
  grade: SteelGrade;
  stability: StabilityReport;
  memberResults: TrussMemberResult[];
  dispByCase: Record<string, Float64Array>;
  reactByCase: Record<string, { left: { Rx: number; Rz: number }; right: { Rx: number; Rz: number } }>;
  /** Internal forces along every member, see memberLines.ts */
  lineByCase: Record<string, Float64Array>;
  /** Resultant of the applied loads on one truss (kgf) */
  appliedByCase: Record<string, { Fx: number; Fz: number }>;
  maxDC: number;
  /** Stable, every member passes, and truss deflection is within limit; secondary trusses included */
  allPass: boolean;
  weightOne: number;
  /** All main and secondary trusses, purlins and bracing (kg) */
  weightTotal: number;
  deflCm: number;
  deflAllowCm: number;
  deflPass: boolean;
  secondary?: SecondaryResult;
  system?: SystemResult;
}

export interface TrussGroupRecommendation {
  group: TrussMemberGroup | SystemGroup;
  /** Belongs to the secondary trusses */
  secondary?: boolean;
  curSec: SteelSection;
  bestSec: SteelSection;
  worstDC: number;
  bestDC: number;
  status: 'fail' | 'over' | 'optimal';
  diffKg: number;
}

export interface SuiteProjectState {
  version: string;
  /** Identity of the project, kept through every save; IFC GlobalIds are made from it */
  projectId?: string;
  /** Calculation engine revision (see ENGINE_REV); absent in projects saved before it existed */
  engineRev?: number;
  module: 'roof' | 'truss';
  roofInp: RoofInputs;
  trussInp: TrussInputs;
  /** Choices for the calculation book */
  book?: BookSetup;
}
