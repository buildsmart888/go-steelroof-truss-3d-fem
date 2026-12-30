import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuiteProjectState } from '../../types/steel';
import type { SuiteMemberUser } from '../authService';

const createClient = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient }));

type Row = Record<string, unknown>;
interface Err { message: string; code?: string }

/** A projects table that applies the filters of each request */
function fakeTable(rows: Row[], fail?: Err) {
  return {
    from: () => {
      let patch: Row | null = null;
      let remove = false;
      const tests: ((r: Row) => boolean)[] = [];
      const match = () => rows.filter((r) => tests.every((t) => t(r)));
      const one = async () => {
        if (fail) return { data: null, error: fail };
        const row = match()[0];
        if (row && patch) Object.assign(row, patch);
        return { data: row ? { ...row } : null, error: null };
      };
      const q = {
        select: () => q,
        update: (p: Row) => ((patch = p), q),
        insert: (p: Row) => (rows.push({ id: 'new', ...p }), tests.push((r) => r.id === 'new'), q),
        delete: () => ((remove = true), q),
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), q),
        in: (k: string, v: unknown[]) => (tests.push((r) => v.includes(r[k])), q),
        order: () => q,
        maybeSingle: one,
        single: one,
        then: (ok: (v: unknown) => unknown) => {
          const data = fail ? null : match();
          if (remove && data) data.forEach((r) => rows.splice(rows.indexOf(r), 1));
          return Promise.resolve({ data, error: fail ?? null }).then(ok);
        },
      };
      return q;
    },
  };
}

const state = { module: 'roof' } as unknown as SuiteProjectState;
const member = (mode: SuiteMemberUser['mode']): SuiteMemberUser => ({ id: 'u1', email: 'm@example.test', fullName: 'M', licenseNo: '', plan: 'pro', expiresAt: null, mode });
const save = { name: 'n', appType: 'steel_roof' as const, state };

let store: Map<string, string>;
let full = false;
beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  full = false;
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('QuotaExceededError');
      store.set(k, v);
    },
    removeItem: (k: string) => store.delete(k),
  });
});
const local = () => {
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
  return import('../authService');
};
const cloud = (rows: Row[], fail?: Err) => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key-that-is-long-enough');
  createClient.mockReturnValue(fakeTable(rows, fail));
  return import('../authService');
};

describe('demo accounts', () => {
  it('never stores the password, and signs in only with the right one', async () => {
    const auth = await local();
    expect((await auth.registerMember({ email: 'a@example.test', password: 'secret-123', fullName: '', licenseNo: '' })).user).toBeTruthy();
    expect([...store.values()].join()).not.toContain('secret-123');
    expect((await auth.loginMember('A@example.test ', 'secret-123')).user?.email).toBe('a@example.test');
    expect((await auth.loginMember('a@example.test', 'secret-124')).user).toBeUndefined();
  });

  it('hashes readable passwords left by earlier versions, and they still work', async () => {
    store.set('go_steelroof_demo_users_v1', JSON.stringify([{ id: 'x', email: 'old@example.test', password: 'plain-old', fullName: 'O', licenseNo: '' }]));
    const auth = await local();
    await auth.getCurrentMember();
    expect(store.get('go_steelroof_demo_users_v1')).not.toContain('plain-old');
    expect((await auth.loginMember('old@example.test', 'plain-old')).user?.id).toBe('x');
  });
});

describe('saving a project', () => {
  const row = (): Row => ({ id: 'p1', user_id: 'u1', app_type: 'steel_roof', name: 'old', updated_at: 't1' });

  it('saves when nobody else has saved since', async () => {
    const rows = [row()];
    const r = await (await cloud(rows)).saveSteelCloudProject({ ...save, user: member('supabase'), id: 'p1', expectedUpdatedAt: 't1' });
    expect(r.project?.id).toBe('p1');
    expect(rows[0]).toMatchObject({ name: 'n', model_json: state });
  });

  it('stops when another device saved, and overwrites only when told to', async () => {
    const rows: Row[] = [{ ...row(), updated_at: 't2' }];
    const auth = await cloud(rows);
    const r = await auth.saveSteelCloudProject({ ...save, user: member('supabase'), id: 'p1', expectedUpdatedAt: 't1' });
    expect(r).toMatchObject({ reason: 'conflict' });
    expect(rows[0].name).toBe('old');
    expect((await auth.saveSteelCloudProject({ ...save, user: member('supabase'), id: 'p1' })).project).toBeTruthy();
  });

  it('says when the project was deleted', async () => {
    const r = await (await cloud([])).saveSteelCloudProject({ ...save, user: member('supabase'), id: 'p1', expectedUpdatedAt: 't1' });
    expect(r.reason).toBe('missing');
  });

  it('explains in Thai when the shared database has not been migrated, for lists too', async () => {
    const auth = await cloud([], { code: 'PGRST204', message: "Could not find the 'app_type' column of 'projects' in the schema cache" });
    expect((await auth.saveSteelCloudProject({ ...save, user: member('supabase') })).error).toBe(auth.cloudNotReady());
    expect((await auth.listSteelCloudProjects(member('supabase'))).error).toBe(auth.cloudNotReady());
  });

  it('lists only projects of this app', async () => {
    const auth = await cloud([row(), { ...row(), id: 'rc', app_type: 'rc_floor' }, { ...row(), id: 'other', user_id: 'u2' }]);
    expect((await auth.listSteelCloudProjects(member('supabase'))).projects.map((p) => p.id)).toEqual(['p1']);
  });

  it('checks for conflicts and a full browser store in demo mode too', async () => {
    const auth = await local();
    const user = member('local-demo');
    const first = (await auth.saveSteelCloudProject({ ...save, user })).project!;
    expect((await auth.saveSteelCloudProject({ ...save, user, id: first.id, expectedUpdatedAt: 'older' })).reason).toBe('conflict');
    expect((await auth.saveSteelCloudProject({ ...save, user, id: 'gone' })).reason).toBe('missing');
    full = true;
    expect((await auth.saveSteelCloudProject({ ...save, user })).error).toBeTruthy();
    full = false;
    await auth.deleteSteelCloudProject(user, first.id);
    expect((await auth.listSteelCloudProjects(user)).projects).toEqual([]);
  });
});
