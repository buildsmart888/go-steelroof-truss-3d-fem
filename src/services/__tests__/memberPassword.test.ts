import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuiteMemberUser } from '../authService';

const createClient = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient }));

type Answer = { data?: unknown; error?: { code?: string; message?: string; name?: string; status?: number } | null };
/** Supabase client that records what was asked of it */
function fake(answers: Record<string, Answer> = {}) {
  const calls: Array<[string, unknown]> = [];
  let listener: (event: string) => void = () => {};
  const call = (name: string) => async (...a: unknown[]) => {
    calls.push([name, a.length > 1 ? a : a[0]]);
    return { data: {}, error: null, ...answers[name] };
  };
  return {
    calls,
    emit: (event: string) => listener(event),
    rpc: call('rpc'),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'm@example.test' } } } }),
      onAuthStateChange: (f: (event: string) => void) => ((listener = f), { data: { subscription: { unsubscribe: () => calls.push(['unsubscribe', undefined]) } } }),
      ...Object.fromEntries(['signUp', 'signInWithPassword', 'signInWithOAuth', 'resetPasswordForEmail', 'updateUser', 'signOut', 'getUser'].map((k) => [k, call(k)])),
    },
  };
}
const user: SuiteMemberUser = { id: 'u1', email: 'm@example.test', fullName: 'M', licenseNo: '', plan: 'pro', expiresAt: null, mode: 'supabase' };

let store: Map<string, string>;
beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  createClient.mockReset();
  store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal('window', { location: { origin: 'https://roof.example.test' } });
});
const cloud = (...clients: Array<ReturnType<typeof fake>>) => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-key-that-is-long-enough');
  clients.forEach((c) => createClient.mockReturnValueOnce(c));
  return import('../authService');
};
const local = () => {
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
  return import('../authService');
};

describe('forgotten password', () => {
  it('emails a link that comes back to this app', async () => {
    const c = fake();
    expect(await (await cloud(c)).requestPasswordReset(' M@Example.test ')).toEqual({});
    expect(c.calls).toEqual([['resetPasswordForEmail', ['m@example.test', { redirectTo: 'https://roof.example.test' }]]]);
  });
  it('refuses a wrong address before asking, and explains a limit', async () => {
    const c = fake({ resetPasswordForEmail: { error: { code: 'over_email_send_rate_limit' } } });
    const auth = await cloud(c);
    expect((await auth.requestPasswordReset('nope')).error).toContain('อีเมล');
    expect(c.calls).toEqual([]);
    expect((await auth.requestPasswordReset('m@example.test')).error).toContain('1 ชั่วโมง');
  });
  it('sets the new password and signs other devices out', async () => {
    const c = fake();
    const auth = await cloud(c);
    expect((await auth.completePasswordReset('short1')).error).toContain('8');
    expect(await auth.completePasswordReset('newpass22')).toEqual({});
    expect(c.calls).toEqual([['updateUser', { password: 'newpass22' }], ['signOut', { scope: 'others' }]]);
  });
  it('opens the new password form for the link, and tells a used link apart', async () => {
    const c = fake();
    const auth = await cloud(c);
    const seen: unknown[] = [];
    const stop = auth.onMemberAuthChange((u, event) => seen.push([u?.id ?? null, event]));
    c.emit('INITIAL_SESSION');
    c.emit('PASSWORD_RECOVERY');
    c.emit('SIGNED_OUT');
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen).toEqual([[null, 'signed-out'], ['u1', 'recovery']]);
    stop();
    expect(c.calls).toContainEqual(['unsubscribe', undefined]);
    const { authLinkProblem } = await import('../passwordPolicy');
    expect(authLinkProblem('#error=access_denied&error_code=otp_expired&error_description=x')).toContain('ขอลิงก์ใหม่');
    expect(authLinkProblem('#access_token=a&type=recovery')).toBeNull();
    expect(authLinkProblem('')).toBeNull();
  });
});

describe('changing the password', () => {
  it('checks the current one on a separate client, then saves', async () => {
    const [main, probe] = [fake({ rpc: { data: true } }), fake()];
    expect(await (await cloud(main, probe)).changePassword(user, 'oldpass11', 'newpass22')).toEqual({});
    expect(probe.calls[0]).toEqual(['signInWithPassword', { email: user.email, password: 'oldpass11' }]);
    expect(createClient.mock.calls[1][2].auth.persistSession).toBe(false);
    expect(main.calls).toContainEqual(['updateUser', { password: 'newpass22', current_password: 'oldpass11' }]);
    expect(main.calls).toContainEqual(['signOut', { scope: 'others' }]);
  });
  it('changes nothing when the current one is wrong', async () => {
    const [main, probe] = [fake({ rpc: { data: true } }), fake({ signInWithPassword: { error: { code: 'invalid_credentials' } } })];
    expect((await (await cloud(main, probe)).changePassword(user, 'oldpass11', 'newpass22')).error).toContain('ปัจจุบันไม่ถูกต้อง');
    expect(main.calls.map((c) => c[0])).not.toContain('updateUser');
  });
  it('lets a Google member set a first password without a current one', async () => {
    const main = fake({ rpc: { error: { message: 'missing' } }, getUser: { data: { user: { identities: [{ provider: 'google' }] } } } });
    expect(await (await cloud(main)).changePassword(user, '', 'newpass22')).toEqual({});
    expect(main.calls).toContainEqual(['updateUser', { password: 'newpass22' }]);
  });
  it('works for a trial account too', async () => {
    const auth = await local();
    const me = (await auth.registerMember({ email: 'a@example.test', password: 'secret-123', fullName: '', licenseNo: '' })).user!;
    expect((await auth.changePassword(me, 'secret-999', 'newpass22')).error).toBeTruthy();
    expect((await auth.changePassword(me, 'secret-123', 'secret-123')).error).toBeTruthy();
    expect(await auth.changePassword(me, 'secret-123', 'newpass22')).toEqual({});
    expect((await auth.loginMember('a@example.test', 'secret-123')).user).toBeUndefined();
    expect((await auth.loginMember('a@example.test', 'newpass22')).user).toBeTruthy();
    expect([...store.values()].join()).not.toContain('newpass22');
  });
});

describe('signing in', () => {
  it('goes to Google and back to this app, and says when Google is not set up', async () => {
    const c = fake();
    expect(await (await cloud(c)).loginWithGoogle()).toEqual({});
    expect(c.calls[0]).toEqual(['signInWithOAuth', { provider: 'google', options: { redirectTo: 'https://roof.example.test', queryParams: { prompt: 'select_account' } } }]);
    vi.resetModules();
    const off = fake({ signInWithOAuth: { error: { message: 'Unsupported provider: provider is not enabled' } } });
    expect((await (await cloud(off)).loginWithGoogle()).error).toContain('Google');
  });
  it('answers in the language of the screen', async () => {
    const auth = await cloud(fake({ signInWithPassword: { error: { code: 'invalid_credentials', message: 'x' } } }));
    const { setTextLocale } = await import('../../i18n/text');
    const answers: string[] = [];
    for (const l of ['th', 'en', 'lo'] as const) {
      setTextLocale(l);
      answers.push((await auth.loginMember('m@example.test', 'x')).error!);
    }
    expect(answers[1]).toBe('Wrong email or password');
    expect(new Set(answers).size).toBe(3);
  });
  it('asks for a password that RC-FloorFEM also takes', async () => {
    const c = fake();
    expect((await (await cloud(c)).registerMember({ email: 'n@example.test', password: 'abcdef', fullName: '', licenseNo: '' })).error).toContain('8');
    expect(c.calls).toEqual([]);
  });
});
