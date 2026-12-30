import { describe, expect, it } from 'vitest';
import { runRoof, runTruss } from '../../engine/analysis';
import { parseProjectState } from '../../engine/projectSchema';
import { STARTERS } from '../starters';

describe('sample projects', () => {
  it.each(STARTERS.map((s) => [s.id, s] as const))('%s opens stable, passing and without repairs', (_, s) => {
    const inp = s.make();
    const { result } = s.module === 'roof' ? runRoof(s.make()) : runTruss(s.make());
    expect(result.stability.isStable).toBe(true);
    expect(result.maxDC).toBeGreaterThan(0.1);
    expect(result.maxDC).toBeLessThanOrEqual(1);
    expect(result.allPass).toBe(true);
    const p = parseProjectState({ module: s.module, [s.module === 'roof' ? 'roofInp' : 'trussInp']: JSON.parse(JSON.stringify(inp)) });
    expect(p.issues).toEqual([]);
    expect(s.module === 'roof' ? p.state.roofInp : p.state.trussInp).toEqual(inp);
    expect(inp.projectName).toBe('');
  });
});
