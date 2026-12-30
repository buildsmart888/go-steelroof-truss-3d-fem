/** What the program works through after Analyse or Design is pressed, in this order */
export const RUN_STAGES = ['model', 'analyse', 'design', 'base'] as const;
export type RunStage = (typeof RUN_STAGES)[number];
/** `analyse` checks the present sections, `design` changes the ones that fail, `auto` looks for the best ones in any case */
export type RunKind = 'analyse' | 'design' | 'auto';
export type StageState = 'wait' | 'run' | 'done' | 'fail';

export interface RunSummary {
  stable: boolean;
  maxDC: number;
  /** Members that fail, one more for a truss that sags too much */
  fails: number;
  weightKg: number;
  baseDC: number;
  basePass: boolean;
  /** The plate was sized again by this run */
  baseChanged: boolean;
  /** Column head that would make the plate pass (cm) */
  enlargeTo?: number;
  /** Groups of members that got a new section */
  changed: number;
  /** Failing members whose section the user picked himself; those are never changed */
  overridden: number;
}

export interface RunFlow {
  kind: RunKind;
  stages: Array<{ id: RunStage; state: StageState; at?: number; ms?: number }>;
  summary?: RunSummary;
  error?: string;
}

export const startFlow = (kind: RunKind): RunFlow => ({ kind, stages: RUN_STAGES.map((id) => ({ id, state: 'wait' })) });

/** Moves on to a stage and closes the ones before it. A stage that is already behind is not opened again. */
export function enterStage(flow: RunFlow, stage: RunStage, now: number): RunFlow {
  const to = RUN_STAGES.indexOf(stage);
  const at = flow.stages.findIndex((s) => s.state === 'run');
  if (flow.summary || flow.error !== undefined || to <= at) return flow;
  return {
    ...flow,
    stages: flow.stages.map((s, i) => (i < to && s.state !== 'done' ? { ...s, state: 'done', ms: s.at === undefined ? undefined : now - s.at } : i === to ? { ...s, state: 'run', at: now } : s)),
  };
}

export const finishFlow = (flow: RunFlow, summary: RunSummary, now: number): RunFlow => ({
  ...flow,
  summary,
  stages: flow.stages.map((s) => (s.state === 'done' ? s : { ...s, state: 'done', ms: s.at === undefined ? undefined : now - s.at })),
});

export const failFlow = (flow: RunFlow, error: string): RunFlow => ({
  ...flow,
  error,
  stages: flow.stages.map((s) => (s.state === 'run' ? { ...s, state: 'fail' } : s)),
});

export const isRunning = (flow: RunFlow | null): boolean => flow !== null && !flow.summary && flow.error === undefined;
/** Everything the run looked at is in order */
export const allGood = (s: RunSummary): boolean => s.stable && s.fails === 0 && s.basePass;
