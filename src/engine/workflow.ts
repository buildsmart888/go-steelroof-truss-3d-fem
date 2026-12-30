import type { RoofInputs, TrussInputs } from '../types/steel';

/** The guided order of work, from the outline to the exported files */
export type StepId = 'outline' | 'shape' | 'material' | 'support' | 'section' | 'load' | 'analyse' | 'design' | 'report' | 'drawing' | 'export';
/** `stale`: done, but the model changed since. `fix`: something in this step has to be put right. */
export type StepState = 'todo' | 'done' | 'stale' | 'fix';

export const STEPS: StepId[] = ['outline', 'shape', 'material', 'support', 'section', 'load', 'analyse', 'design', 'report', 'drawing', 'export'];
/** Steps that look at the finished model, so any edit makes them out of date */
const RESULT = new Set<StepId>(['analyse', 'design', 'report', 'drawing', 'export']);
/** Steps whose settings are typed or drawn */
export const isInputStep = (s: StepId) => !RESULT.has(s);

export type DoneSteps = Partial<Record<StepId, string>>;

/** Short text that changes whenever anything that affects the result changes; names of people and project do not */
export function modelStamp(inp: RoofInputs | TrussInputs): string {
  const { projectName: _p, engineer: _e, licenseNo: _l, ...rest } = inp;
  const text = JSON.stringify(rest, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export function stepStates(done: DoneSteps, stamp: string, problems: Partial<Record<StepId, boolean>>): Record<StepId, StepState> {
  return Object.fromEntries(STEPS.map((s): [StepId, StepState] => {
    const at = done[s];
    if (problems[s] && (isInputStep(s) || at !== undefined)) return [s, 'fix'];
    if (at === undefined) return [s, 'todo'];
    return [s, RESULT.has(s) && at !== stamp ? 'stale' : 'done'];
  })) as Record<StepId, StepState>;
}

/** First step that still needs work, or null when everything is done */
export const nextStep = (states: Record<StepId, StepState>): StepId | null => STEPS.find((s) => states[s] !== 'done') ?? null;
export const stepAfter = (s: StepId): StepId | null => STEPS[STEPS.indexOf(s) + 1] ?? null;

const STORE = 'go_steelroof_steps';
/** Steps done per project and module, kept on this device only. The 20 most recent are remembered. */
export function loadSteps(key: string): DoneSteps {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, DoneSteps>;
    const own = all && typeof all === 'object' ? all[key] : undefined;
    if (!own || typeof own !== 'object') return {};
    return Object.fromEntries(Object.entries(own).filter(([s, v]) => (STEPS as string[]).includes(s) && typeof v === 'string'));
  } catch {
    return {};
  }
}
export function saveSteps(key: string, done: DoneSteps): void {
  try {
    const { [key]: _old, ...rest } = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, DoneSteps>;
    localStorage.setItem(STORE, JSON.stringify(Object.fromEntries([...Object.entries(rest).slice(-19), [key, done]])));
  } catch {
    // Not worth interrupting the work for
  }
}
