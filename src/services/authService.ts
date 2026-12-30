import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { say } from '../i18n/text';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type { SuiteProjectState } from '../types/steel';
import { authErrorText, newPasswordProblem } from './passwordPolicy';

export interface SuiteMemberUser {
  id: string;
  email: string;
  fullName: string;
  licenseNo: string;
  plan: 'free' | 'pro' | 'enterprise';
  expiresAt: string | null;
  isAdmin?: boolean;
  mode: 'supabase' | 'local-demo';
}

export interface SteelCloudProject {
  id: string;
  name: string;
  appType: 'steel_roof' | 'steel_truss';
  state: SuiteProjectState;
  exchangePayload?: RoofReactionsV1 | null;
  updatedAt: string;
}

export const OPEN_BETA_END_ISO = '2027-01-30T23:59:59+07:00';
export function isOpenBetaActive(): boolean {
  return Date.now() <= new Date(OPEN_BETA_END_ISO).getTime();
}

export function isProActive(user: SuiteMemberUser | null): boolean {
  if (!user) return false;
  if (isOpenBetaActive()) return true;
  if (user.plan !== 'pro' && user.plan !== 'enterprise') return false;
  if (!user.expiresAt) return true;
  return new Date(user.expiresAt).getTime() > Date.now();
}

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_URL.includes('YOUR_PROJECT_ID') &&
    !SUPABASE_ANON_KEY.includes('YOUR_SUPABASE')
);

let client: SupabaseClient | null = null;
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return client;
}

const LOCAL_SESSION_KEY = 'go_steelroof_demo_session_v1';
const LOCAL_USERS_KEY = 'go_steelroof_demo_users_v1';
const LOCAL_PROJECTS_KEY = 'go_steelroof_cloud_projects_v1';

interface LocalUser {
  id: string;
  email: string;
  salt: string;
  /** PBKDF2-SHA256 of the password, hex */
  hash: string;
  fullName: string;
  licenseNo: string;
}

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, '0')).join('');

/** Demo accounts live in this browser only, but people reuse passwords, so the password itself is never stored */
async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const params = { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 210_000 };
  return hex(await crypto.subtle.deriveBits(params, key, 256));
}
const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));

/** Demo accounts; those saved by earlier versions with a readable password are hashed on the spot */
async function readLocalUsers(): Promise<LocalUser[]> {
  const raw = readJson<Array<LocalUser & { password?: string }>>(LOCAL_USERS_KEY, []);
  if (!raw.some((u) => u.password !== undefined)) return raw;
  const users = await Promise.all(
    raw.map(async ({ password, ...u }): Promise<LocalUser> => {
      if (password === undefined) return u;
      const salt = newSalt();
      return { ...u, salt, hash: await hashPassword(password, salt) };
    })
  );
  writeJson(LOCAL_USERS_KEY, users);
  return users;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

export async function getCurrentMember(): Promise<SuiteMemberUser | null> {
  const sb = getSupabaseClient();
  if (sb) {
    const { data: sessionData } = await sb.auth.getSession();
    const user = sessionData.session?.user;
    if (!user) return null;
    const { data: profile } = await sb
      .from('profiles')
      .select('id, email, full_name, license_no, plan, expires_at, is_admin')
      .eq('id', user.id)
      .maybeSingle();

    return {
      id: user.id,
      email: profile?.email || user.email || '',
      fullName: profile?.full_name || '',
      licenseNo: profile?.license_no || '',
      plan: (profile?.plan as SuiteMemberUser['plan']) || 'free',
      expiresAt: profile?.expires_at || null,
      isAdmin: Boolean(profile?.is_admin),
      mode: 'supabase',
    };
  }

  await readLocalUsers(); // replaces readable passwords of earlier versions even when nobody signs in
  return readJson<SuiteMemberUser | null>(LOCAL_SESSION_KEY, null);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const badEmail = () => say('กรุณากรอกอีเมลให้ถูกต้อง', 'Please enter a valid email address', 'ກະລຸນາປ້ອນອີເມວໃຫ້ຖືກຕ້ອງ');

export async function loginMember(
  email: string,
  password: string
): Promise<{ user?: SuiteMemberUser; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) return { error: say('กรุณากรอกอีเมลและรหัสผ่าน', 'Enter your email and password', 'ກະລຸນາປ້ອນອີເມວ ແລະ ລະຫັດຜ່ານ') };

  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) return { error: authErrorText(error) };
    const user = await getCurrentMember();
    return user ? { user } : { error: say('โหลดข้อมูลสมาชิกไม่ได้ กรุณาลองใหม่', 'Your account could not be loaded. Please try again.', 'ໂຫຼດຂໍ້ມູນສະມາຊິກບໍ່ໄດ້ ກະລຸນາລອງໃໝ່') };
  }

  const found = (await readLocalUsers()).find((u) => u.email === cleanEmail);
  if (!found || (await hashPassword(password, found.salt)) !== found.hash) return { error: `${authErrorText({ code: 'invalid_credentials' })} (${say('บัญชีทดลองในเครื่องนี้', 'trial account on this device', 'ບັນຊີທົດລອງໃນເຄື່ອງນີ້')})` };
  const user: SuiteMemberUser = {
    id: found.id,
    email: found.email,
    fullName: found.fullName,
    licenseNo: found.licenseNo,
    plan: 'pro',
    expiresAt: OPEN_BETA_END_ISO,
    mode: 'local-demo',
  };
  writeJson(LOCAL_SESSION_KEY, user);
  return { user };
}

export async function registerMember(params: {
  email: string;
  password: string;
  fullName: string;
  licenseNo: string;
}): Promise<{ user?: SuiteMemberUser; error?: string; notice?: string }> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!EMAIL.test(cleanEmail)) return { error: badEmail() };
  const problem = newPasswordProblem(params.password);
  if (problem) return { error: problem };

  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.auth.signUp({
      email: cleanEmail,
      password: params.password,
      options: {
        data: { full_name: params.fullName.trim(), license_no: params.licenseNo.trim() },
      },
    });
    if (error) return { error: authErrorText(error) };
    const user = await getCurrentMember();
    return user ? { user } : { notice: say('สมัครสำเร็จ กรุณากดลิงก์ยืนยันในอีเมล แล้วเข้าสู่ระบบ', 'Account created. Open the link in your email, then sign in.', 'ສະໝັກສຳເລັດ ກະລຸນາກົດລິ້ງຢືນຢັນໃນອີເມວ ແລ້ວເຂົ້າສູ່ລະບົບ') };
  }

  const users = await readLocalUsers();
  if (users.some((u) => u.email === cleanEmail)) {
    return { error: authErrorText({ code: 'user_already_exists' }) };
  }
  const salt = newSalt();
  const created: LocalUser = {
    id: `local_${Date.now().toString(36)}`,
    email: cleanEmail,
    salt,
    hash: await hashPassword(params.password, salt),
    fullName: params.fullName.trim() || cleanEmail.split('@')[0],
    licenseNo: params.licenseNo.trim(),
  };
  writeJson(LOCAL_USERS_KEY, [...users, created]);
  const user: SuiteMemberUser = {
    id: created.id,
    email: created.email,
    fullName: created.fullName,
    licenseNo: created.licenseNo,
    plan: 'pro',
    expiresAt: OPEN_BETA_END_ISO,
    mode: 'local-demo',
  };
  writeJson(LOCAL_SESSION_KEY, user);
  return { user };
}

export async function logoutMember(): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) await sb.auth.signOut();
  try {
    localStorage.removeItem(LOCAL_SESSION_KEY);
  } catch {
    // ignore
  }
}

const appUrl = () => (typeof window !== 'undefined' ? window.location.origin : undefined);

/** Leaves the page for Google; the browser comes back signed in. */
export async function loginWithGoogle(): Promise<{ error?: string }> {
  const sb = getSupabaseClient();
  if (!sb) return { error: needsCloud() };
  const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: appUrl(), queryParams: { prompt: 'select_account' } } });
  return error ? { error: authErrorText(error) } : {};
}
const needsCloud = () => say('บัญชีทดลองในเครื่องใช้ส่วนนี้ไม่ได้ ต้องเชื่อมระบบคลาวด์ก่อน', 'Trial accounts on this device cannot do this; the cloud has to be connected.', 'ບັນຊີທົດລອງໃນເຄື່ອງໃຊ້ສ່ວນນີ້ບໍ່ໄດ້ ຕ້ອງເຊື່ອມລະບົບຄລາວກ່ອນ');

/** Emails a link for a new password. The answer never tells whether the address has an account. */
export async function requestPasswordReset(rawEmail: string): Promise<{ error?: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL.test(email)) return { error: badEmail() };
  const sb = getSupabaseClient();
  if (!sb) return { error: needsCloud() };
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: appUrl() });
  return error ? { error: authErrorText(error) } : {};
}

/** Other devices must sign in with the new password. It is saved even when this fails. */
async function signOutOthers(sb: SupabaseClient) {
  await sb.auth.signOut({ scope: 'others' }).catch(() => undefined);
}

/** Second half of the reset: runs in the session that the email link opened */
export async function completePasswordReset(next: string): Promise<{ error?: string }> {
  const problem = newPasswordProblem(next);
  if (problem) return { error: problem };
  const sb = getSupabaseClient();
  if (!sb) return { error: needsCloud() };
  const { error } = await sb.auth.updateUser({ password: next });
  if (error) return { error: authErrorText(error) };
  await signOutOthers(sb);
  return {};
}

/** Whether the account has a password. Members who came through Google set a first one instead of changing it. */
export async function memberHasPassword(user: SuiteMemberUser): Promise<boolean> {
  const sb = getSupabaseClient();
  if (!sb || user.mode !== 'supabase') return true;
  const { data, error } = await sb.rpc('current_user_has_password');
  if (!error && typeof data === 'boolean') return data;
  const { data: found } = await sb.auth.getUser();
  return Boolean(found.user?.identities?.some((i) => i.provider === 'email'));
}

/** Tries the current password on a separate client, so the session of this device stays as it is */
async function wrongPassword(email: string, password: string): Promise<string | null> {
  const probe = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'go_steelroof_password_check' },
  });
  const { error } = await probe.auth.signInWithPassword({ email, password });
  if (error) return authErrorText(error.code === 'invalid_credentials' ? { code: 'current_password_invalid' } : error);
  await probe.auth.signOut({ scope: 'local' });
  return null;
}

export async function changePassword(user: SuiteMemberUser, current: string, next: string): Promise<{ error?: string }> {
  const problem = newPasswordProblem(next, { current });
  if (problem) return { error: problem };
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    const had = await memberHasPassword(user);
    const wrong = had ? await wrongPassword(user.email, current) : null;
    if (wrong) return { error: wrong };
    const { error } = await sb.auth.updateUser(had ? { password: next, current_password: current } : { password: next });
    if (error) return { error: authErrorText(error) };
    await signOutOthers(sb);
    return {};
  }
  const users = await readLocalUsers();
  const found = users.find((u) => u.id === user.id);
  if (!found || (await hashPassword(current, found.salt)) !== found.hash) return { error: authErrorText({ code: 'current_password_invalid' }) };
  const salt = newSalt();
  const hash = await hashPassword(next, salt);
  writeJson(LOCAL_USERS_KEY, users.map((u) => (u.id === user.id ? { ...u, salt, hash } : u)));
  return {};
}

/** Follows sign-ins that finish outside the form: the return from Google, and the link in a reset email */
export function onMemberAuthChange(callback: (user: SuiteMemberUser | null, event: 'signed-in' | 'recovery' | 'signed-out') => void): () => void {
  const sb = getSupabaseClient();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((event) => {
    const kind = event === 'PASSWORD_RECOVERY' ? 'recovery' : event === 'SIGNED_IN' ? 'signed-in' : event === 'SIGNED_OUT' ? 'signed-out' : null;
    if (!kind) return;
    if (kind === 'signed-out') return callback(null, kind);
    // Later, because asking Supabase anything inside this callback can lock its session
    setTimeout(() => void getCurrentMember().then((u) => callback(u, kind)), 0);
  });
  return () => data.subscription.unsubscribe();
}

interface DbError {
  message: string;
  code?: string;
}
const SUITE_COLUMNS = /app_type|exchange_payload|linked_project_id/;

/** Shown when the shared database has not been given the columns for roof projects (supabase/migration_shared_suite.sql) */
export const cloudNotReady = () =>
  say(
    'ฐานข้อมูลคลาวด์ยังไม่เปิดให้เก็บโครงการหลังคา งานของคุณยังอยู่ในเบราว์เซอร์นี้ ระหว่างนี้ให้ดาวน์โหลดไฟล์โครงการ (.json) เก็บไว้',
    'The cloud database cannot store roof projects yet. Your work is still in this browser; for now, download the project file (.json).',
    'ຖານຂໍ້ມູນຄລາວຍັງບໍ່ເປີດໃຫ້ເກັບໂຄງການຫຼັງຄາ ວຽກຂອງທ່ານຍັງຢູ່ໃນບຣາວເຊີນີ້ ລະຫວ່າງນີ້ໃຫ້ດາວໂຫຼດໄຟລ໌ໂຄງການ (.json) ເກັບໄວ້'
  );

/** Reason in Thai for a failed request. A missing column is reported by Postgres (42703) or by the API cache (PGRST204). */
export function cloudErrorText(e: DbError): string {
  if ((e.code === '42703' || e.code === 'PGRST204' || /column/i.test(e.message)) && SUITE_COLUMNS.test(e.message)) return cloudNotReady();
  if (/fetch|network/i.test(e.message)) return say('เชื่อมต่อคลาวด์ไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง', 'The cloud cannot be reached. Check your internet and try again.', 'ເຊື່ອມຕໍ່ຄລາວບໍ່ໄດ້ ກະລຸນາກວດອິນເຕີເນັດແລ້ວລອງອີກຄັ້ງ');
  if (e.code === 'PGRST301' || /jwt/i.test(e.message)) return authErrorText({ code: 'session_expired' });
  return e.message;
}

export async function listSteelCloudProjects(user: SuiteMemberUser): Promise<{ projects: SteelCloudProject[]; error?: string }> {
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    const { data, error } = await sb
      .from('projects')
      .select('id, name, app_type, model_json, exchange_payload, updated_at')
      .eq('user_id', user.id)
      .in('app_type', ['steel_roof', 'steel_truss'])
      .order('updated_at', { ascending: false });
    if (error) return { projects: [], error: cloudErrorText(error) };
    return {
      projects: (data ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        appType: r.app_type as 'steel_roof' | 'steel_truss',
        state: r.model_json as SuiteProjectState,
        exchangePayload: r.exchange_payload as RoofReactionsV1 | null,
        updatedAt: r.updated_at,
      })),
    };
  }

  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  return { projects: [...(all[user.id] || [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
}

export interface SaveResult {
  project?: SteelCloudProject;
  error?: string;
  /** conflict: saved elsewhere since it was opened. missing: no longer on the cloud. */
  reason?: 'conflict' | 'missing';
}
const conflict = (): SaveResult => ({ error: say('โครงการนี้ถูกบันทึกจากที่อื่นหลังจากที่คุณเปิด', 'This project was saved elsewhere after you opened it', 'ໂຄງການນີ້ຖືກບັນທຶກຈາກບ່ອນອື່ນຫຼັງຈາກທີ່ທ່ານເປີດ'), reason: 'conflict' });
const missing = (): SaveResult => ({ error: say('ไม่พบโครงการนี้บนคลาวด์แล้ว อาจถูกลบไป', 'This project is no longer on the cloud. It may have been deleted.', 'ບໍ່ພົບໂຄງການນີ້ໃນຄລາວແລ້ວ ອາດຖືກລຶບໄປ'), reason: 'missing' });

export async function saveSteelCloudProject(params: {
  user: SuiteMemberUser;
  id?: string;
  /** updatedAt we last saw. The save stops when another device or tab has written since; leave out to overwrite. */
  expectedUpdatedAt?: string;
  name: string;
  appType: 'steel_roof' | 'steel_truss';
  state: SuiteProjectState;
  exchangePayload?: RoofReactionsV1;
}): Promise<SaveResult> {
  const { user, id, expectedUpdatedAt, name, appType, state, exchangePayload } = params;
  const now = new Date().toISOString();
  const record = (rid: string, updatedAt: string): SteelCloudProject => ({ id: rid, name, appType, state, exchangePayload, updatedAt });
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    const row = {
      user_id: user.id,
      name,
      floor: appType === 'steel_roof' ? 'โครงหลังคา' : 'โครงถัก Truss',
      app_type: appType,
      model_json: state,
      exchange_payload: exchangePayload ?? null,
      updated_at: now,
    };
    if (id) {
      let update = sb.from('projects').update(row).eq('id', id).eq('user_id', user.id);
      if (expectedUpdatedAt) update = update.eq('updated_at', expectedUpdatedAt);
      const { data, error } = await update.select('id, updated_at').maybeSingle();
      if (error) return { error: cloudErrorText(error) };
      if (data) return { project: record(data.id, data.updated_at) };
      const found = await sb.from('projects').select('id').eq('id', id).maybeSingle();
      if (found.error) return { error: cloudErrorText(found.error) };
      return found.data ? conflict() : missing();
    }
    const { data, error } = await sb.from('projects').insert(row).select('id, updated_at').single();
    if (error) return { error: cloudErrorText(error) };
    return { project: record(data.id, data.updated_at) };
  }

  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  const list = all[user.id] || [];
  if (id) {
    const old = list.find((p) => p.id === id);
    if (!old) return missing();
    if (expectedUpdatedAt && old.updatedAt !== expectedUpdatedAt) return conflict();
  }
  const saved = record(id || `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, now);
  if (!writeJson(LOCAL_PROJECTS_KEY, { ...all, [user.id]: [saved, ...list.filter((p) => p.id !== saved.id)] })) {
    return { error: say('พื้นที่เก็บข้อมูลของเบราว์เซอร์เต็ม กรุณาลบโครงการเก่าหรือดาวน์โหลดไฟล์โครงการ (.json) เก็บไว้', 'Browser storage is full. Delete an old project or download the project file (.json).', 'ພື້ນທີ່ເກັບຂໍ້ມູນຂອງບຣາວເຊີເຕັມ ກະລຸນາລຶບໂຄງການເກົ່າ ຫຼື ດາວໂຫຼດໄຟລ໌ໂຄງການ (.json) ເກັບໄວ້') };
  }
  return { project: saved };
}

export async function deleteSteelCloudProject(user: SuiteMemberUser, id: string): Promise<{ error?: string }> {
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    const { error } = await sb.from('projects').delete().eq('id', id).eq('user_id', user.id);
    return error ? { error: cloudErrorText(error) } : {};
  }
  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  writeJson(LOCAL_PROJECTS_KEY, { ...all, [user.id]: (all[user.id] || []).filter((p) => p.id !== id) });
  return {};
}
