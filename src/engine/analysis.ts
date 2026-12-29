import type { RoofInputs, TrussInputs } from '../types/steel';
import { computeRoofBOQ, computeTrussBOQ } from './boqEngine';
import { autoOptimizeRoofSections, buildRoofModel, exportRoofReactionsV1, solve3DFEM } from './fem3dSolver';
import {
  autoOptimizeTrussSections,
  buildTrussModel,
  computeTrussRecommendations,
  exportTrussReactionsV1,
  solve2DTruss,
} from './truss2dSolver';

/** Everything the screens show for one set of roof inputs. `inp` tells whether it is still current. */
export function runRoof(inp: RoofInputs) {
  const model = buildRoofModel(inp);
  const result = solve3DFEM(model);
  return { inp, model, result, exchange: exportRoofReactionsV1(model, result), boq: computeRoofBOQ(result) };
}

export function runTruss(inp: TrussInputs) {
  const model = buildTrussModel(inp);
  const result = solve2DTruss(model);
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
      bmdByCase: {},
      dispByCase: { SLS: result.dispByCase.SLS },
      elemResults: result.elemResults.map((e) => ({ ...e, byCase: { [e.govCombo.id]: e.byCase[e.govCombo.id] } })),
    },
  };
}

export const ANALYSIS_JOBS = {
  roof: (inp: RoofInputs) => slimRoofRun(runRoof(inp)),
  truss: runTruss,
  roofAuto: autoOptimizeRoofSections,
  trussAuto: autoOptimizeTrussSections,
};
export type AnalysisJobs = typeof ANALYSIS_JOBS;
export type JobKind = keyof AnalysisJobs;

export interface JobRequest {
  id: number;
  kind: JobKind;
  inp: RoofInputs | TrussInputs;
}
export type JobReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

export function runJob<K extends JobKind>(kind: K, inp: Parameters<AnalysisJobs[K]>[0]): ReturnType<AnalysisJobs[K]> {
  return (ANALYSIS_JOBS[kind] as (i: typeof inp) => ReturnType<AnalysisJobs[K]>)(inp);
}
