import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { RoofReactionsV1 } from '../types/roofReactions';
import type { SuiteProjectState } from '../types/steel';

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

export async function loginMember(
  email: string,
  password: string
): Promise<{ user?: SuiteMemberUser; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) return { error: 'กรุณากรอกอีเมลและรหัสผ่าน' };

  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) return { error: error.message };
    const user = await getCurrentMember();
    return user ? { user } : { error: 'ไม่สามารถโหลดข้อมูลสมาชิกได้' };
  }

  const found = (await readLocalUsers()).find((u) => u.email === cleanEmail);
  if (!found || (await hashPassword(password, found.salt)) !== found.hash) return { error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง (โหมดทดลองในเครื่อง)' };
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
}): Promise<{ user?: SuiteMemberUser; error?: string }> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || params.password.length < 6) {
    return { error: 'กรุณากรอกอีเมลและรหัสผ่านอย่างน้อย 6 ตัวอักษร' };
  }

  const sb = getSupabaseClient();
  if (sb) {
    const { error } = await sb.auth.signUp({
      email: cleanEmail,
      password: params.password,
      options: {
        data: { full_name: params.fullName.trim(), license_no: params.licenseNo.trim() },
      },
    });
    if (error) return { error: error.message };
    const user = await getCurrentMember();
    return user ? { user } : { error: 'สมัครสำเร็จ กรุณายืนยันอีเมลแล้วเข้าสู่ระบบ' };
  }

  const users = await readLocalUsers();
  if (users.some((u) => u.email === cleanEmail)) {
    return { error: 'อีเมลนี้ลงทะเบียนไว้แล้ว กรุณาเข้าสู่ระบบ' };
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

interface DbError {
  message: string;
  code?: string;
}
const SUITE_COLUMNS = /app_type|exchange_payload|linked_project_id/;

/** Shown when the shared database has not been given the columns for roof projects (supabase/migration_shared_suite.sql) */
export const CLOUD_NOT_READY =
  'ฐานข้อมูลคลาวด์ยังไม่เปิดให้เก็บโครงการหลังคา งานของคุณยังอยู่ในเบราว์เซอร์นี้ ระหว่างนี้ให้ดาวน์โหลดไฟล์โครงการ (.json) เก็บไว้';

/** Reason in Thai for a failed request. A missing column is reported by Postgres (42703) or by the API cache (PGRST204). */
export function cloudErrorText(e: DbError): string {
  if ((e.code === '42703' || e.code === 'PGRST204' || /column/i.test(e.message)) && SUITE_COLUMNS.test(e.message)) return CLOUD_NOT_READY;
  if (/fetch|network/i.test(e.message)) return 'เชื่อมต่อคลาวด์ไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง';
  if (e.code === 'PGRST301' || /jwt/i.test(e.message)) return 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่';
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
const CONFLICT: SaveResult = { error: 'โครงการนี้ถูกบันทึกจากที่อื่นหลังจากที่คุณเปิด', reason: 'conflict' };
const MISSING: SaveResult = { error: 'ไม่พบโครงการนี้บนคลาวด์แล้ว อาจถูกลบไป', reason: 'missing' };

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
      return found.data ? CONFLICT : MISSING;
    }
    const { data, error } = await sb.from('projects').insert(row).select('id, updated_at').single();
    if (error) return { error: cloudErrorText(error) };
    return { project: record(data.id, data.updated_at) };
  }

  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  const list = all[user.id] || [];
  if (id) {
    const old = list.find((p) => p.id === id);
    if (!old) return MISSING;
    if (expectedUpdatedAt && old.updatedAt !== expectedUpdatedAt) return CONFLICT;
  }
  const saved = record(id || `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, now);
  if (!writeJson(LOCAL_PROJECTS_KEY, { ...all, [user.id]: [saved, ...list.filter((p) => p.id !== saved.id)] })) {
    return { error: 'พื้นที่เก็บข้อมูลของเบราว์เซอร์เต็ม กรุณาลบโครงการเก่าหรือดาวน์โหลดไฟล์โครงการ (.json) เก็บไว้' };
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
