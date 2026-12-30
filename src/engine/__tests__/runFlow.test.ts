import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseOf, carryOut, judge } from '../carryOut';
import { runRoof, runTruss } from '../analysis';
import { createAnalysisClient, type WorkerLike } from '../analysisClient';
import { runJob, type JobReply, type JobRequest } from '../analysis';
import { clampWidth, defaultPanels, dragPanel, loadPanels, PANEL_MAX, PANEL_MIN, panelColumns, panelSide, RAIL, savePanels, swapPanels, togglePanel } from '../panelLayout';
import { INITIAL_ROOF, INITIAL_TRUSS } from '../projectSchema';
import { allGood, enterStage, failFlow, finishFlow, isRunning, RUN_STAGES, startFlow, type RunStage, type RunSummary } from '../runFlow';

const good: RunSummary = { stable: true, maxDC: 0.8, fails: 0, weightKg: 1, baseDC: 0.5, basePass: true, baseChanged: false, changed: 0, overridden: 0 };

describe('progress of a run', () => {
  it('goes through model, analysis, design and plate, and keeps the time of each', () => {
    let f = startFlow('analyse');
    expect(isRunning(f)).toBe(true);
    RUN_STAGES.forEach((s, i) => (f = enterStage(f, s, i * 10)));
    expect(f.stages.map((s) => s.state)).toEqual(['done', 'done', 'done', 'run']);
    f = finishFlow(f, good, 45);
    expect(f.stages.map((s) => s.ms)).toEqual([10, 10, 10, 15]);
    expect(isRunning(f)).toBe(false);
    // Late news of a finished run changes nothing
    expect(enterStage(f, 'model', 99)).toBe(f);
  });
  it('never goes back to an earlier stage', () => {
    const f = enterStage(startFlow('design'), 'design', 5);
    expect(enterStage(f, 'analyse', 6)).toBe(f);
  });
  it('marks the stage that failed', () => {
    const f = failFlow(enterStage(startFlow('auto'), 'analyse', 1), 'boom');
    expect(f.stages.map((s) => s.state)).toEqual(['done', 'fail', 'wait', 'wait']);
    expect([f.error, isRunning(f)]).toEqual(['boom', false]);
  });
  it('is good only when members and plate pass', () => {
    expect(allGood(good)).toBe(true);
    ([{ stable: false }, { fails: 1 }, { basePass: false }] as const).forEach((x) => expect(allGood({ ...good, ...x })).toBe(false));
  });
  it('is told by the worker while it calculates', async () => {
    const worker: WorkerLike = {
      onmessage: null, onerror: null, terminate: () => undefined,
      postMessage: (msg: unknown) => {
        const r = msg as JobRequest;
        const say = (data: JobReply) => worker.onmessage?.({ data } as MessageEvent<JobReply>);
        say({ id: r.id, ok: true, value: runJob(r.kind, r.inp as never, (stage) => say({ id: r.id, stage })) });
      },
    };
    const seen: RunStage[] = [];
    await createAnalysisClient(() => worker)('truss', INITIAL_TRUSS, (s) => seen.push(s));
    expect(seen).toEqual([...RUN_STAGES]);
  });
});

describe('Analyse, Design and Auto', () => {
  const weak = { ...INITIAL_ROOF, L: 20, sections: { ...INITIAL_ROOF.sections, rafter: 'C-75x45x15x2.3', eave: 'C-75x45x15x2.3' } };
  it('Analyse reports what fails and changes nothing', async () => {
    const seen: RunStage[] = [];
    const { next, summary } = await carryOut('roof', 'analyse', weak, (s) => seen.push(s));
    expect(seen).toEqual([...RUN_STAGES]);
    expect(next).toBe(weak);
    const run = runRoof(weak);
    expect(summary).toMatchObject({ maxDC: run.result.maxDC, fails: judge(run).failCount, basePass: baseOf(run).pass, changed: 0 });
    expect(summary.fails).toBeGreaterThan(0);
  });
  it('Design changes sections that fail, and the summary is that of the new design', async () => {
    const seen: RunStage[] = [];
    const { next, summary } = await carryOut('roof', 'design', weak, (s) => seen.push(s));
    expect(seen).toEqual([...RUN_STAGES]);
    expect(summary.changed).toBeGreaterThan(0);
    const run = runRoof(next);
    expect(summary).toMatchObject({ maxDC: run.result.maxDC, fails: judge(run).failCount, baseDC: baseOf(run).dc });
  });
  it('Design leaves sections that pass alone; Auto may still find lighter ones', async () => {
    const heavy = { ...INITIAL_TRUSS, sections: { ...INITIAL_TRUSS.sections } };
    const run = runTruss(heavy);
    if (!run.result.allPass) throw new Error('the example is expected to pass');
    const kept = await carryOut('truss', 'design', heavy, () => undefined);
    expect(kept.summary.changed).toBe(0);
    expect(kept.next.sections).toBe(heavy.sections);
    const auto = await carryOut('truss', 'auto', heavy, () => undefined);
    expect(auto.summary.fails).toBe(0);
    expect(auto.summary.weightKg).toBeLessThanOrEqual(kept.summary.weightKg);
  });
  it('sizes a plate that is too thin again', async () => {
    const thin = { ...INITIAL_TRUSS, base: { ...baseOf(runTruss(INITIAL_TRUSS)).inp, plateT: 3 } };
    expect((await carryOut('truss', 'analyse', thin, () => undefined)).summary.basePass).toBe(false);
    const { next, summary } = await carryOut('truss', 'design', thin, () => undefined);
    expect(summary).toMatchObject({ basePass: true, baseChanged: true });
    expect(next.base!.plateT).toBeGreaterThan(3);
  });
  it('says so when members the user picked himself still fail', async () => {
    const key = runRoof(INITIAL_ROOF).model.elems.find((e) => e.group === 'rafter')!.key!;
    const { next, summary } = await carryOut('roof', 'design', { ...INITIAL_ROOF, L: 20, memberOverrides: { [key]: 'C-75x45x15x2.3' } }, () => undefined);
    expect(next.memberOverrides).toEqual({ [key]: 'C-75x45x15x2.3' });
    expect(summary.overridden).toBeLessThanOrEqual(summary.fails);
  });
});

describe('side panels', () => {
  const l = defaultPanels(1400);
  beforeEach(() => {
    const box = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) });
  });
  it('fold to a strip and open again at the same width', () => {
    const wide = dragPanel(l, 'params', 400);
    const shut = togglePanel(wide, 'params');
    expect(panelColumns(shut)).toBe(`${RAIL}px minmax(0, 1fr) 268px`);
    expect(togglePanel(shut, 'params').params).toEqual({ open: true, width: 400 });
    expect(togglePanel(wide, 'params', true)).toBe(wide);
  });
  it('stay within a usable width, and fold when dragged shut', () => {
    expect([clampWidth(10), clampWidth(9999)]).toEqual([PANEL_MIN, PANEL_MAX]);
    expect(dragPanel(l, 'inspector', 60).inspector).toEqual({ open: false, width: 268 });
  });
  it('swap sides with their widths', () => {
    const s = swapPanels(dragPanel(l, 'params', 300));
    expect(panelColumns(s)).toBe('268px minmax(0, 1fr) 300px');
    expect([panelSide(s, 'params'), panelSide(s, 'inspector')]).toEqual(['right', 'left']);
  });
  it('are remembered, and broken memory is ignored', () => {
    const s = swapPanels(togglePanel(l, 'inspector'));
    savePanels(s);
    expect(loadPanels(1400)).toEqual(s);
    localStorage.setItem('go_steelroof_panels', '{"params":{"open":"x","width":null},"inspector":3}');
    expect(loadPanels(1400)).toEqual(l);
    localStorage.setItem('go_steelroof_panels', 'oops');
    expect(loadPanels(1000).inspector.open).toBe(false);
  });
});
