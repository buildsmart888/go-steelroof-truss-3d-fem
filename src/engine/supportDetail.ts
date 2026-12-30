import type { BaseInputs, TrussAnalysisResult, TrussModel } from '../types/steel';
import { designBase, designTrussBase, trussSupportForces, type BaseDesign } from './baseConnection';

/** Range of temperature a roof steel moves with (°C) and its expansion per °C */
const DELTA_T = 40;
const ALPHA = 1.2e-5;
/** Low-friction sheet under a sliding plate (mm) */
export const PAD_MM = 3;
/** Clearance of a rod hole in the plate (mm); a welded plate washer closes it at a pinned support */
const HOLE_GAP = 6;

export interface PlateDetail {
  inp: BaseInputs;
  /** Plate length along the span: longer than the pinned one, so the slots keep their edge distance (cm) */
  plateN: number;
  slides: boolean;
  /** Travel each way to allow for (mm) */
  move: number;
  /** Rod holes in the plate: width, and length along the span (mm) */
  hole: { w: number; l: number };
}

export interface TrussSupportDetail extends PlateDetail {
  side: 'L' | 'R';
  /** The plate checked against the reactions of this support alone */
  design: BaseDesign;
  /** The longer plate of a sliding support still fits the column head */
  fits: boolean;
}

const plate = (inp: BaseInputs, slides: boolean, move: number): PlateDetail => {
  const w = inp.boltD + HOLE_GAP;
  return { inp, slides, move, plateN: inp.plateN + (slides ? (2 * move) / 10 : 0), hole: { w, l: w + (slides ? 2 * move : 0) } };
};

/** Travel of the sliding support each way: temperature over the span and spreading under load, at least 10 mm, in steps of 5 */
export function rollerTravel(model: TrussModel, result: TrussAnalysisResult): number {
  const dpn = model.inp.modelMode === 'frame' ? 3 : 2;
  const spread = Math.abs(result.dispByCase.SLS?.[model.supRightId * dpn] ?? 0) * 1000;
  const heat = ALPHA * DELTA_T * model.inp.span * 1000;
  return Math.max(10, Math.ceil((heat + spread) / 5 - 1e-6) * 5);
}

/** Left and right supports of a truss: the same plate and rods, fixed on one side and free to slide on the other */
export function trussSupportDetails(model: TrussModel, result: TrussAnalysisResult, base = model.inp.base): [TrussSupportDetail, TrussSupportDetail] {
  const all = designTrussBase(model, result, base);
  const loads = trussSupportForces(result);
  const of = (side: 'L' | 'R'): TrussSupportDetail => {
    const slides = side === 'R' && model.inp.support === 'pin-roller';
    const p = plate(all.inp, slides, slides ? rollerTravel(model, result) : 0);
    const own = designBase(all.inp, all.foot, model.inp.method, loads.filter((l) => l.support === side));
    return { ...p, side, design: { ...own, isDefault: all.isDefault }, fits: p.plateN <= all.inp.colN };
  };
  return [of('L'), of('R')];
}

/** Plate of a roof column. Sliding ones are not lengthened here: their direction differs from column to column. */
export const roofPlateDetail = (d: BaseDesign): PlateDetail => plate(d.inp, false, 0);

/** Rod positions on the plate (cm): u across the member, v along it */
export function rodPositions(g: BaseInputs): Array<{ u: number; v: number }> {
  const u = g.plateB / 2 - g.boltEdge;
  const v = g.plateN / 2 - g.boltEdge;
  return g.nBolts === 4 ? [-1, 1].flatMap((i) => [-1, 1].map((j) => ({ u: i * u, v: j * v }))) : [-1, 1].map((i) => ({ u: i * u, v: 0 }));
}
