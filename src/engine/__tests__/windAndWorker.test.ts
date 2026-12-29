import { describe, expect, it } from 'vitest';
import { runJob, runRoof, slimRoofRun, type JobReply, type JobRequest } from '../analysis';
import { createAnalysisClient, type WorkerLike } from '../analysisClient';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from '../fem3dSolver';
import { getLoadCombinations } from '../loadCombinations';
import { getLoadWarnings, thaiMinWind } from '../loadLimits';
import { INITIAL_ROOF, INITIAL_TRUSS, parseProjectState } from '../projectSchema';
import { buildSteelFullCalcReportHTML } from '../steelReportGenerator';
import { buildTrussModel, solve2DTruss } from '../truss2dSolver';
import { externalCp, facing, netCoefficient, ROOF_WIND_CASES, TRUSS_WIND_CASES } from '../wind';

const caseOf = (id: string) => ROOF_WIND_CASES.find((c) => c.id === id)!;
const slope = (deg: number, dir: [number, number]): [number, number, number] => {
  const a = (deg * Math.PI) / 180;
  return [Math.sin(a) * dir[0], Math.sin(a) * dir[1], Math.cos(a)];
};

describe('wind by slope', () => {
  it('knows which slope faces the wind', () => {
    expect(facing(slope(30, [-1, 0]), [1, 0])).toBe('windward');
    expect(facing(slope(30, [1, 0]), [1, 0])).toBe('leeward');
    expect(facing(slope(30, [0, 1]), [1, 0])).toBe('side');
    expect(facing(slope(5, [-1, 0]), [1, 0])).toBe('side');
  });
  it('external coefficients at table points', () => {
    expect(externalCp('windward', 30, 0.25, 'down')).toBeCloseTo(0.3);
    expect(externalCp('windward', 30, 0.5, 'up')).toBeCloseTo(-0.2);
    expect(externalCp('leeward', 30, 0.25, 'up')).toBeCloseTo(-0.6);
    expect(externalCp('side', 30, 0.5, 'up')).toBeCloseTo(-0.9);
  });
  it('net pressure adds the internal pressure that makes each case worst', () => {
    const windward = slope(30, [-1, 0]);
    expect(netCoefficient(windward, caseOf('X+d'), 0.25)).toBeCloseTo(0.85 * 0.3 + 0.18);
    expect(netCoefficient(windward, caseOf('X+u'), 0.25)).toBeCloseTo(0.85 * -0.2 - 0.18);
  });
  it('minimum wind follows height and terrain', () => {
    expect([8, 15, 30].map((h) => thaiMinWind(h))).toEqual([60, 80, 120]);
    expect([8, 15, 30].map((h) => thaiMinWind(h, 'open'))).toEqual([100, 120, 160]);
    expect(getLoadWarnings({ ...INITIAL_ROOF, terrain: 'open' }).map((w) => w.min)).toEqual([100]);
    expect(getLoadWarnings({ ...INITIAL_ROOF, eaveH: 15 }).map((w) => w.min)).toEqual([80]);
  });
  it('every wind combination is repeated for every case, with unique ids', () => {
    const base = getLoadCombinations('LRFD', 'thai2566');
    const all = getLoadCombinations('LRFD', 'thai2566', ROOF_WIND_CASES);
    expect(all.length).toBe(base.length + 2 * ROOF_WIND_CASES.length);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(all.filter((c) => c.wind).every((c) => c.W > 0)).toBe(true);
  });
});

describe('directional wind in the 3D solver', () => {
  const model = buildRoofModel({ ...INITIAL_ROOF, roofType: 'gable' });
  const r = solve3DFEM(model);
  const sum = (id: string) =>
    Object.values(r.reactionsByCase[id]).reduce((s, v) => [s[0] + v.Rx, s[1] + v.Ry, s[2] + v.Rz], [0, 0, 0]);

  it.each([['gable', true], ['hip', true], ['leanto', true], ['manila', true], ['L', true], ['T', true], ['gable', false]] as const)(
    'reactions balance the pressure on the whole slopes: %s, purlins %s',
    (roofType, enablePurlin) => {
      const m = buildRoofModel({ ...INITIAL_ROOF, roofType, W: 7, enablePurlin });
      const res = solve3DFEM(m);
      const extent = (k: 'x' | 'y' | 'z') => Math.max(...m.nodes.map((n) => n[k])) - Math.min(...m.nodes.map((n) => n[k]));
      const a = (m.inp.slopeDeg * Math.PI) / 180;
      ROOF_WIND_CASES.forEach((c) => {
        const hL = ((m.inp.eaveH ?? 4) + extent('z') / 2) / (c.dir[0] !== 0 ? extent('x') : extent('y'));
        const f = [0, 0, 0];
        m.elems.forEach((e) => {
          if (!e.tribW) return;
          const p = m.nodes[e.n1];
          const q = m.nodes[e.n2];
          // Without purlins a gable rafter runs up its own slope: outwards is away from the ridge
          const s = Math.sign((p.x + q.x) / 2 - 3.5);
          const own: Array<[number, number, number]> = [[s * Math.sin(a), 0, Math.cos(a)]];
          const normals = e.roofNormal ? [e.roofNormal] : e.windNormals ?? own;
          if (enablePurlin) expect(e.roofNormal ?? e.windNormals, e.id).toBeDefined();
          normals.forEach((n) => {
            const load = (-m.inp.wl * e.tribW * e.L * netCoefficient(n, c, hL)) / normals.length;
            n.forEach((v, k) => (f[k] += load * v));
          });
        });
        const got = Object.values(res.reactionsByCase[c.id]).reduce((t, v) => [t[0] + v.Rx, t[1] + v.Ry, t[2] + v.Rz], [0, 0, 0]);
        got.forEach((v, k) => expect(v + f[k]).toBeCloseTo(0, 1));
      });
    }
  );
  it('eaves and ridges carry the wind of their own slopes', () => {
    const at = (group: string, x: number) =>
      model.elems.find((e) => e.group === group && e.tribW > 0 && Math.abs(model.nodes[e.n1].x - x) < 0.01)!;
    const { W } = model.inp;
    expect(at('eave', 0).windNormals![0][0]).toBeLessThan(0);
    expect(at('eave', W).windNormals![0][0]).toBeGreaterThan(0);
    expect(at('ridge', W / 2).windNormals).toHaveLength(2);
  });
  it('opposite wind directions mirror each other on a symmetric gable', () => {
    expect(sum('X+d')[2]).toBeCloseTo(sum('X−d')[2], 1);
    expect(sum('X+d')[0]).toBeCloseTo(-sum('X−d')[0], 1);
    // Wind towards +x is held by supports pushing towards −x
    expect(sum('X+d')[0]).toBeLessThan(0);
  });
  it('a combination equals the sum of its unit cases', () => {
    const c = r.combos.find((x) => x.wind === 'X+u' && x.Lr > 0)!;
    const id = model.supports[0].id;
    const unit = (k: string) => r.reactionsByCase[k][id].Rz;
    expect(r.reactionsByCase[c.id][id].Rz).toBeCloseTo(c.D * unit('DL') + c.Lr * unit('Lr') + c.W * unit('X+u'), 4);
  });
  it('turning it off leaves only the uniform cases', () => {
    const off = solve3DFEM(buildRoofModel({ ...INITIAL_ROOF, windByFace: false }));
    expect(off.combos.some((c) => c.wind)).toBe(false);
    expect(exportRoofReactionsV1(buildRoofModel({ ...INITIAL_ROOF, windByFace: false }), off).supports[0].unfactored.windCases).toBeUndefined();
  });
  it('exports the directional reactions next to the uniform ones', () => {
    const u = exportRoofReactionsV1(model, r).supports[0].unfactored;
    expect(Object.keys(u.windCases!)).toEqual(ROOF_WIND_CASES.map((c) => c.id));
  });
  it('sag rods never make a purlin weaker', () => {
    const worst = (sagRods: number) => {
      const res = solve3DFEM(buildRoofModel({ ...INITIAL_ROOF, purSp: 1.5, rafSp: 2.5, sagRods }));
      return Math.max(...res.elemResults.filter((e) => e.group === 'purlin').map((e) => e.dc));
    };
    const [w0, w1, w2] = [0, 1, 2].map(worst);
    expect(w1).toBeLessThan(w0);
    expect(w2).toBeLessThanOrEqual(w1 * 1.001);
  });
});

describe('truss', () => {
  const t = solve2DTruss(buildTrussModel({ ...INITIAL_TRUSS, modelMode: 'frame' }));
  it('has directional cases and checks shear', () => {
    expect(TRUSS_WIND_CASES.every((c) => t.reactByCase[c.id])).toBe(true);
    const tc = t.memberResults.filter((m) => m.group === 'tc');
    expect(tc.every((m) => m.V > 0 && m.chk.rV > 0)).toBe(true);
  });
  it('dead load shear closes on each loaded chord member', () => {
    const { byCase, L } = t.memberResults.find((m) => m.group === 'tc')!;
    expect(byCase.DL.V).toBeGreaterThan(0);
    expect(byCase.DL.M).toBeLessThan(byCase.DL.V * L);
  });
});

describe('project file', () => {
  it('rejects bad values of the new inputs', () => {
    const p = parseProjectState({ roofInp: { ...INITIAL_ROOF, sagRods: 7, eaveH: -3, terrain: 'moon', purlinUplift: 'x' } as never });
    expect(p.state.roofInp).toMatchObject({ sagRods: 2, eaveH: 2, terrain: 'urban', purlinUplift: 'lb' });
  });
});

describe('report', () => {
  const run = runRoof(INITIAL_ROOF);
  const html = (slim: boolean) => {
    const x = slim ? slimRoofRun(run) : run;
    return buildSteelFullCalcReportHTML({ mode: 'roof', roofModel: x.model, roofResult: x.result, exchange: run.exchange, detailed: true });
  };
  it('names the wind cases, the purlin assumption and both specifications', () => {
    const h = html(false);
    ['X+d', 'sag rod', 'AISI S100', 'AISC', 'C_b'].forEach((s) => expect(h).toContain(s));
    expect(h).not.toMatch(/NaN|undefined|Infinity/);
    // KaTeX prints a command it does not know in red
    expect(h).not.toMatch(/katex-error|color:\s*#cc0000|mathcolor="#cc0000"/);
  });
  it('is the same from the trimmed worker result', () => expect(html(true)).toBe(html(false)));
});

describe('background analysis', () => {
  const inp = { ...INITIAL_ROOF, W: 4, L: 5 };
  /** Stand-in worker that clones messages as a real one does */
  const fake = (reply: (r: JobRequest) => JobReply | 'crash'): WorkerLike => {
    const w: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate: () => undefined,
      postMessage: (msg: unknown) =>
        void setTimeout(() => {
          const out = reply(structuredClone(msg) as JobRequest);
          if (out === 'crash') w.onerror?.({} as ErrorEvent);
          else w.onmessage?.({ data: structuredClone(out) } as MessageEvent<JobReply>);
        }),
    };
    return w;
  };
  const direct = runJob('roof', inp);

  it('gives the same result as running on the page', async () => {
    const run = createAnalysisClient(() => fake((r) => ({ id: r.id, ok: true, value: runJob(r.kind, r.inp as never) })));
    const got = await run('roof', inp);
    expect(got.result).toEqual(direct.result);
    expect(got.inp).toEqual(inp);
  });
  it('finishes on the page when the worker crashes or cannot start', async () => {
    const crash = createAnalysisClient(() => fake(() => 'crash'));
    const [a, b] = await Promise.all([crash('roof', inp), crash('truss', INITIAL_TRUSS)]);
    expect(a.result.maxDC).toBe(direct.result.maxDC);
    expect(b.result.maxDC).toBeGreaterThan(0);
    const none = createAnalysisClient(() => {
      throw new Error('no Worker');
    });
    expect((await none('roof', inp)).result.maxDC).toBe(direct.result.maxDC);
  });
  it('passes a calculation error on instead of hanging', async () => {
    const run = createAnalysisClient(() => fake((r) => ({ id: r.id, ok: false, error: 'boom' })));
    await expect(run('roof', inp)).rejects.toThrow('boom');
  });
});
