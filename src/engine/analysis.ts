import type { RoofInputs, TrussInputs } from '../types/steel';
import { computeRoofBOQ, computeTrussBOQ } from './boqEngine';
import { autoOptimizeRoofSections, buildRoofModel, exportRoofReactionsV1, solve3DFEM } from './fem3dSolver';
import type { RunStage } from './runFlow';
import {
  autoOptimizeTrussSections,
  buildTrussModel,
  computeTrussRecommendations,
  exportTrussReactionsV1,
  solve2DTruss,
} from './truss2dSolver';

type OnStage = (stage: RunStage) => void;

/** Everything the screens show for one set of roof inputs. `inp` tells whether it is still current. */
export function runRoof(inp: RoofInputs, onStage?: OnStage) {
  onStage?.('model');
  const model = buildRoofModel(inp);
  onStage?.('analyse');
  const result = solve3DFEM(model, () => onStage?.('design'));
  onStage?.('base');
  return { inp, model, result, exchange: exportRoofReactionsV1(model, result), boq: computeRoofBOQ(model, result) };
}

export function runTruss(inp: TrussInputs, onStage?: OnStage) {
  onStage?.('model');
  const model = buildTrussModel(inp);
  onStage?.('analyse');
  const result = solve2DTruss(model, undefined, () => onStage?.('design'));
  onStage?.('base');
  return {
    inp,
    model,
    result,
    exchange: exportTrussReactionsV1(model, result),
    boq: computeTrussBOQ(model, result),
    recs: computeTrussRecommendations(model, result),
  };
}

export type RoofRun = ReturnType<typeof runRoof>;
export type TrussRun = ReturnType<typeof runTruss>;

/** Drops per-combination data that no screen reads, so passing the result between threads stays cheap */
export function slimRoofRun(run: RoofRun): RoofRun {
  const { result } = run;
  return {
    ...run,
    result: {
      ...result,
      dispByCase: { SLS: result.dispByCase.SLS },
      elemResults: result.elemResults.map((e) => ({ ...e, byCase: { [e.govCombo.id]: e.byCase[e.govCombo.id] } })),
    },
  };
}

export const ANALYSIS_JOBS = {
  roof: (inp: RoofInputs, onStage?: OnStage) => slimRoofRun(runRoof(inp, onStage)),
  truss: runTruss,
  roofAuto: (inp: RoofInputs) => autoOptimizeRoofSections(inp),
  trussAuto: (inp: TrussInputs) => autoOptimizeTrussSections(inp),
};
export type AnalysisJobs = typeof ANALYSIS_JOBS;
export type JobKind = keyof AnalysisJobs;

export interface JobRequest {
  id: number;
  kind: JobKind;
  inp: RoofInputs | TrussInputs;
}
/** A job reports the stages it passes through, then its result */
export type JobReply = { id: number; stage: RunStage } | { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

export function runJob<K extends JobKind>(kind: K, inp: Parameters<AnalysisJobs[K]>[0], onStage?: OnStage): ReturnType<AnalysisJobs[K]> {
  return (ANALYSIS_JOBS[kind] as (i: typeof inp, s?: OnStage) => ReturnType<AnalysisJobs[K]>)(inp, onStage);
}
