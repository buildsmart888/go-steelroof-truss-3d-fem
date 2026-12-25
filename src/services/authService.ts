import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { RoofReactionsV1 } from '../types/roofReactions';

export interface SuiteMemberUser {
  id: string;
  email: string;
  fullName: string;
  licenseNo: string;
  plan: 'free' | 'pro' | 'enterprise';
  expiresAt: string | null;
  isAdmin?: boolean;
}

export interface SteelCloudProject {
  id: string;
  name: string;
  appType: 'steel_roof' | 'steel_truss';
  modelJson: unknown;
  exchangePayload?: RoofReactionsV1 | null;
  updatedAt: string;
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

/**
 * Shared SSO profile lookup against the existing RC-FloorFEM Supabase `public.profiles` table.
 */
export async function getCurrentMember(): Promise<SuiteMemberUser | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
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
  };
}

/**
 * Save a GO SteelRoof / SteelTruss project (along with its roof-reactions.v1.json payload)
 * to the shared `public.projects` table for 1-click import into RC-FloorFEM.
 */
export async function saveSteelCloudProject(params: {
  id?: string;
  name: string;
  appType: 'steel_roof' | 'steel_truss';
  modelJson: unknown;
  exchangePayload?: RoofReactionsV1;
}): Promise<{ id: string } | { error: string }> {
  const sb = getSupabaseClient();
  if (!sb) return { error: 'Supabase not configured (local mode)' };

  const { data: sessionData } = await sb.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return { error: 'กรุณาเข้าสู่ระบบก่อนบันทึกขึ้น Cloud' };

  const row = {
    user_id: userId,
    name: params.name,
    floor: params.appType === 'steel_roof' ? 'โครงหลังคา' : 'โครงถัก Truss',
    app_type: params.appType,
    model_json: params.modelJson,
    exchange_payload: params.exchangePayload ?? null,
    updated_at: new Date().toISOString(),
  };

  if (params.id) {
    const { data, error } = await sb
      .from('projects')
      .update(row)
      .eq('id', params.id)
      .select('id')
      .single();
    if (error) return { error: error.message };
    return { id: data.id };
  }

  const { data, error } = await sb.from('projects').insert(row).select('id').single();
  if (error) return { error: error.message };
  return { id: data.id };
}
