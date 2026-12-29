export interface ForceAction3D {
  /** Horizontal thrust on supporting RC structure along global +X (kgf) */
  fxKgf: number;
  /** Horizontal thrust on supporting RC structure along global +Y (kgf) */
  fyKgf: number;
  /** Vertical action on supporting RC structure: + = downward compression, - = uplift (kgf) */
  fzDownKgf: number;
}

export interface SupportReactionExport {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  /** Horizontal restraint assumed at this support */
  restraint?: 'pin' | 'rollerX' | 'rollerY' | 'rollerXY' | 'spring';
  unfactored: {
    DL: ForceAction3D;
    Lr: ForceAction3D;
    Wp: ForceAction3D;
    Wm: ForceAction3D;
    /** Directional wind cases (X+d, X+u, …) at the input wind pressure; absent when only uniform wind is used */
    windCases?: Record<string, ForceAction3D>;
  };
  envelope: {
    serviceDownKgf: number;
    maxFactoredDownKgf: number;
    maxFactoredUpliftKgf: number;
    maxHorizontalKgf: number;
  };
}

export interface RoofReactionsV1 {
  schema: 'buildsmart.roof-reactions.v1';
  exportedAt: string;
  sourceApp: 'go-steelroof-truss-3d-fem';
  sourceVersion: string;
  module: 'roof' | 'truss';
  projectName: string;
  designStandard: {
    method: 'LRFD' | 'ASD';
    loadCode: 'thai2566' | 'aisc' | 'both';
    steelGrade: string;
  };
  units: {
    length: 'm';
    force: 'kgf';
  };
  planBounds: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  supports: SupportReactionExport[];
  totals: {
    totalSteelWeightKg: number;
    totalServiceDownKgf: number;
    supportCount: number;
  };
}
