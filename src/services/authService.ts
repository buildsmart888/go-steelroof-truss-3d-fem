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
  password: string;
  fullName: string;
  licenseNo: string;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore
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

  const users = readJson<LocalUser[]>(LOCAL_USERS_KEY, []);
  const found = users.find((u) => u.email === cleanEmail && u.password === password);
  if (!found) return { error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง (โหมดทดลองในเครื่อง)' };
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

  const users = readJson<LocalUser[]>(LOCAL_USERS_KEY, []);
  if (users.some((u) => u.email === cleanEmail)) {
    return { error: 'อีเมลนี้ลงทะเบียนไว้แล้ว กรุณาเข้าสู่ระบบ' };
  }
  const created: LocalUser = {
    id: `local_${Date.now().toString(36)}`,
    email: cleanEmail,
    password: params.password,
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

export async function listSteelCloudProjects(user: SuiteMemberUser): Promise<SteelCloudProject[]> {
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    const { data, error } = await sb
      .from('projects')
      .select('id, name, app_type, model_json, exchange_payload, updated_at')
      .eq('user_id', user.id)
      .in('app_type', ['steel_roof', 'steel_truss'])
      .order('updated_at', { ascending: false });
    if (error || !data) return [];
    return data.map((r) => ({
      id: r.id,
      name: r.name,
      appType: r.app_type as 'steel_roof' | 'steel_truss',
      state: r.model_json as SuiteProjectState,
      exchangePayload: r.exchange_payload as RoofReactionsV1 | null,
      updatedAt: r.updated_at,
    }));
  }

  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  return (all[user.id] || []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveSteelCloudProject(params: {
  user: SuiteMemberUser;
  id?: string;
  name: string;
  appType: 'steel_roof' | 'steel_truss';
  state: SuiteProjectState;
  exchangePayload?: RoofReactionsV1;
}): Promise<{ project?: SteelCloudProject; error?: string }> {
  const now = new Date().toISOString();
  const sb = getSupabaseClient();
  if (sb && params.user.mode === 'supabase') {
    const row = {
      user_id: params.user.id,
      name: params.name,
      floor: params.appType === 'steel_roof' ? 'โครงหลังคา' : 'โครงถัก Truss',
      app_type: params.appType,
      model_json: params.state,
      exchange_payload: params.exchangePayload ?? null,
      updated_at: now,
    };
    if (params.id) {
      const { data, error } = await sb
        .from('projects')
        .update(row)
        .eq('id', params.id)
        .select('id, updated_at')
        .single();
      if (error) return { error: error.message };
      return {
        project: {
          id: data.id,
          name: params.name,
          appType: params.appType,
          state: params.state,
          exchangePayload: params.exchangePayload,
          updatedAt: data.updated_at,
        },
      };
    }
    const { data, error } = await sb
      .from('projects')
      .insert(row)
      .select('id, updated_at')
      .single();
    if (error) return { error: error.message };
    return {
      project: {
        id: data.id,
        name: params.name,
        appType: params.appType,
        state: params.state,
        exchangePayload: params.exchangePayload,
        updatedAt: data.updated_at,
      },
    };
  }

  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  const list = all[params.user.id] || [];
  const id = params.id || `prj_${Date.now().toString(36)}`;
  const record: SteelCloudProject = {
    id,
    name: params.name,
    appType: params.appType,
    state: params.state,
    exchangePayload: params.exchangePayload,
    updatedAt: now,
  };
  const nextList = [record, ...list.filter((p) => p.id !== id)];
  writeJson(LOCAL_PROJECTS_KEY, { ...all, [params.user.id]: nextList });
  return { project: record };
}

export async function deleteSteelCloudProject(user: SuiteMemberUser, id: string): Promise<void> {
  const sb = getSupabaseClient();
  if (sb && user.mode === 'supabase') {
    await sb.from('projects').delete().eq('id', id).eq('user_id', user.id);
    return;
  }
  const all = readJson<Record<string, SteelCloudProject[]>>(LOCAL_PROJECTS_KEY, {});
  const list = (all[user.id] || []).filter((p) => p.id !== id);
  writeJson(LOCAL_PROJECTS_KEY, { ...all, [user.id]: list });
}
