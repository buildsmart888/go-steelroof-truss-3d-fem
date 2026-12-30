import type { RoofInputs, TrussInputs } from '../types/steel';
import { runJob, type AnalysisJobs, type JobKind, type RoofRun, type TrussRun } from './analysis';
import { designRoofBase, designTrussBase, proposeBase } from './baseConnection';
import type { RunKind, RunStage, RunSummary } from './runFlow';
import { trussParts } from './steelPieces';

type Runner = <K extends JobKind>(kind: K, inp: Parameters<AnalysisJobs[K]>[0], onStage?: (s: RunStage) => void) => Promise<ReturnType<AnalysisJobs[K]>>;
const onThisThread: Runner = async (kind, inp, onStage) => runJob(kind, inp, onStage);

/** What a finished analysis says in a few figures */
export function judge(run: RoofRun | TrussRun) {
  const roof = 'elemResults' in run.result;
  const members: Array<{ pass: boolean }> = roof ? (run as RoofRun).result.elemResults : trussParts((run as TrussRun).result);
  const errors = roof ? ((run as RoofRun).model.issues ?? []).filter((i) => i.level === 'error').length : 0;
  const sag = !roof && !(run as TrussRun).result.deflPass ? 1 : 0;
  return {
    allOk: run.result.allPass,
    failCount: members.filter((m) => !m.pass).length + sag + errors,
    maxDC: run.result.maxDC,
    isStable: run.result.stability.isStable,
  };
}
export const baseOf = (run: RoofRun | TrussRun) =>
  'elemResults' in run.result ? designRoofBase((run as RoofRun).model, (run as RoofRun).result) : designTrussBase((run as TrussRun).model, (run as TrussRun).result);

/**
 * One press of Analyse, Design or Auto, from the inputs to the finished design.
 * `analyse` only looks. `design` changes sections when some fail and sizes the plate when it fails on the present column;
 * `auto` looks for the most suitable sections in any case. Returns the inputs to keep and what they lead to.
 */
export async function carryOut<I extends RoofInputs | TrussInputs>(
  module: 'roof' | 'truss',
  kind: RunKind,
  inp: I,
  onStage: (s: RunStage) => void,
  job: Runner = onThisThread
): Promise<{ next: I; summary: RunSummary }> {
  const solve = (i: I, tell?: (s: RunStage) => void): Promise<RoofRun | TrussRun> =>
    module === 'roof' ? job('roof', i as RoofInputs, tell) : job('truss', i as TrussInputs, tell);
  // While sections may still change, the plate comes later
  let run = await solve(inp, kind === 'analyse' ? onStage : (s) => s !== 'base' && onStage(s));
  let next = inp;
  let [changed, overridden] = [0, 0];
  if (kind !== 'analyse' && run.result.stability.isStable && (kind === 'auto' || !run.result.allPass)) {
    if (module === 'roof') {
      const opt = await job('roofAuto', inp as RoofInputs);
      next = { ...inp, sections: opt.nextSections };
      [changed, overridden] = [opt.changedGroups.length, opt.overriddenFails];
    } else {
      const opt = await job('trussAuto', inp as TrussInputs);
      next = opt.next as I;
      changed = opt.changedGroups.length;
    }
    if (changed) run = await solve(next);
  }
  let base = baseOf(run);
  let baseChanged = false;
  let enlargeTo: number | undefined;
  if (kind !== 'analyse') onStage('base');
  if (!base.pass && run.result.stability.isStable) {
    const fit = proposeBase(run);
    if (fit?.enlarged) enlargeTo = fit.base.colB;
    else if (fit && kind !== 'analyse') {
      next = { ...next, base: fit.base };
      run = await solve(next);
      base = baseOf(run);
      baseChanged = true;
    }
  }
  const j = judge(run);
  return {
    next,
    summary: { stable: j.isStable, maxDC: j.maxDC, fails: j.failCount, weightKg: run.exchange.totals.totalSteelWeightKg, baseDC: base.dc, basePass: base.pass, baseChanged, enlargeTo, changed, overridden },
  };
}
