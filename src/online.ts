import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Настройки берутся из переменных окружения (.env.local или настройки Vercel).
// Ключи в коде не хранятся.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const onlineEnabled = Boolean(SUPABASE_URL && SUPABASE_KEY);

let client: SupabaseClient | null = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  client = createClient(SUPABASE_URL, SUPABASE_KEY);
}

export interface OnlineAttraction {
  id: string;
  name: string;
  price: number;
  is_open: boolean;
  max_reward: number;
  max_score: number;
  max_caught: number;
}

export interface OnlinePlayer {
  id: string;
  nick: string;
  coins: number;
  last_bonus_date: string | null;
}

export interface RideStartResult {
  ride_id: number;
  coins: number;
  price: number;
}

export interface RideFinishResult {
  ride_id: number;
  reward: number;
  coins: number;
}

function sb(): SupabaseClient {
  if (!client) throw new Error('offline');
  return client;
}

async function ensureAuth(): Promise<void> {
  const c = sb();
  const { data } = await c.auth.getSession();
  if (!data.session) {
    const { error } = await c.auth.signInAnonymously();
    if (error) throw error;
  }
}

export async function onlineLoadAttractions(): Promise<OnlineAttraction[]> {
  const { data, error } = await sb().from('attractions').select('*');
  if (error) throw error;
  return (data ?? []) as OnlineAttraction[];
}

export async function onlineLogin(nick: string): Promise<OnlinePlayer> {
  await ensureAuth();
  const { data, error } = await sb().rpc('login_player', { p_nick: nick });
  if (error) throw error;
  return data as OnlinePlayer;
}

export async function onlineClaimBonus(): Promise<OnlinePlayer> {
  const { data, error } = await sb().rpc('claim_daily_bonus');
  if (error) throw error;
  return data as OnlinePlayer;
}

export async function onlineRideStart(attraction: string): Promise<RideStartResult> {
  const { data, error } = await sb().rpc('ride_start', { p_attraction: attraction });
  if (error) throw error;
  return data as RideStartResult;
}

export async function onlineRideFinish(
  rideId: number,
  score = 0,
  caught = 0,
): Promise<RideFinishResult> {
  const { data, error } = await sb().rpc('ride_finish', {
    p_ride_id: rideId,
    p_score: score,
    p_caught: caught,
  });
  if (error) throw error;
  return data as RideFinishResult;
}

// Понятный текст ошибки для игрока
export function onlineErrorText(e: unknown): string {
  const raw =
    typeof e === 'object' && e !== null && 'message' in e
      ? String((e as { message: unknown }).message)
      : String(e);
  if (raw.includes('not_enough_coins')) return 'Не хватает монет.';
  if (raw.includes('attraction_closed')) return 'Аттракцион закрыт.';
  if (raw.includes('no_auth') || raw.includes('no_player')) return 'Нужно войти заново.';
  return 'Сервер не ответил. Попробуйте ещё раз.';
}
