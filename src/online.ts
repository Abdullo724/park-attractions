import { createClient, type SupabaseClient, type RealtimeChannel } from '@supabase/supabase-js';

// Настройки берутся из переменных окружения (.env.local или настройки Vercel).
// Ключи в коде не хранятся.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const onlineEnabled = Boolean(SUPABASE_URL && SUPABASE_KEY);

let client: SupabaseClient | null = null;
// Отдельный клиент для директора: его вход не сбрасывает анонимный вход игрока
let adminClient: SupabaseClient | null = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  client = createClient(SUPABASE_URL, SUPABASE_KEY);
  adminClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: 'park_admin_auth', persistSession: true, autoRefreshToken: true },
  });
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

// ---------- Панель директора (этап 6) ----------
export interface AdminAttractionRow {
  id: string;
  name: string;
  price: number;
  is_open: boolean;
  today_rides: number;
  today_revenue: number;
  week_rides: number;
  week_revenue: number;
}

export interface AdminStats {
  cash: number;
  attractions: AdminAttractionRow[];
  today: { rides: number; revenue: number };
  week: { rides: number; revenue: number };
}

function adminSb(): SupabaseClient {
  if (!adminClient) throw new Error('offline');
  return adminClient;
}

export async function adminGetUser(): Promise<{ id: string; email: string | null } | null> {
  try {
    const { data } = await adminSb().auth.getUser();
    if (!data.user) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  } catch {
    return null;
  }
}

export async function adminSignIn(email: string, password: string): Promise<void> {
  const { error } = await adminSb().auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function adminSignOut(): Promise<void> {
  try {
    await adminSb().auth.signOut();
  } catch {
    // уже вышли
  }
}

export async function adminStats(): Promise<AdminStats> {
  const { data, error } = await adminSb().rpc('admin_stats');
  if (error) throw error;
  return data as AdminStats;
}

export async function adminUpdateAttraction(
  id: string,
  price: number,
  isOpen: boolean,
): Promise<void> {
  const { error } = await adminSb().rpc('admin_update_attraction', {
    p_id: id,
    p_price: price,
    p_is_open: isOpen,
  });
  if (error) throw error;
}

export async function adminBuyAttraction(
  id: string,
  name: string,
  price: number,
  cost: number,
): Promise<void> {
  const { error } = await adminSb().rpc('admin_buy_attraction', {
    p_id: id,
    p_name: name,
    p_price: price,
    p_cost: cost,
  });
  if (error) throw error;
}

export function adminErrorText(e: unknown): string {
  const raw =
    typeof e === 'object' && e !== null && 'message' in e
      ? String((e as { message: unknown }).message)
      : String(e);
  if (raw.includes('Invalid login credentials')) return 'Неверная почта или пароль.';
  if (raw.includes('Email not confirmed')) return 'Почта не подтверждена. В Supabase включите Auto Confirm.';
  if (raw.includes('not_admin')) return 'Этот аккаунт не директор. Выполните grant_admin в SQL Editor.';
  if (raw.includes('not_enough_cash')) return 'В кассе не хватает монет.';
  if (raw.includes('already_exists')) return 'Такой аттракцион уже есть.';
  if (raw.includes('bad_price')) return 'Цена должна быть целым числом от 0 до 100000.';
  if (raw.includes('bad_data')) return 'Не хватает данных.';
  if (raw.includes('Failed to fetch') || raw.includes('offline')) return 'Нет связи с сервером.';
  return 'Ошибка: ' + raw;
}

// ---------- Онлайн в парке (этап 7): Realtime broadcast + presence ----------
export interface ParkStatePayload {
  id: string;
  nick: string;
  x: number;
  y: number;
  z: number;
  ry: number;
  anim: string;
  ride: string | null;
}

export interface ParkEmotePayload {
  id: string;
  emote: string;
}

export interface ParkHandlers {
  onState: (p: ParkStatePayload) => void;
  onEmote: (p: ParkEmotePayload) => void;
  onPresence: (count: number) => void;
  onStatus: (connected: boolean) => void;
}

export interface ParkChannel {
  sendState: (state: Omit<ParkStatePayload, 'id' | 'nick'>) => void;
  sendEmote: (emote: string) => void;
  leave: () => void;
}

// Подключение к общему каналу парка. selfKey — уникальный ключ вкладки:
// по нему считаются люди в парке и отсекаются свои же сообщения.
export function onlineJoinPark(selfKey: string, nick: string, handlers: ParkHandlers): ParkChannel | null {
  if (!client) return null;
  const c = client;
  const channel: RealtimeChannel = c.channel('park', {
    config: { presence: { key: selfKey }, broadcast: { self: false } },
  });
  channel
    .on('broadcast', { event: 'state' }, (msg: { payload: unknown }) => {
      const p = msg.payload as ParkStatePayload | null;
      if (p && typeof p.id === 'string' && p.id !== selfKey) handlers.onState(p);
    })
    .on('broadcast', { event: 'emote' }, (msg: { payload: unknown }) => {
      const p = msg.payload as ParkEmotePayload | null;
      if (p && typeof p.id === 'string' && p.id !== selfKey) handlers.onEmote(p);
    })
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState();
      handlers.onPresence(Object.keys(state).length);
    })
    .subscribe((status: unknown) => {
      const s = String(status);
      if (s === 'SUBSCRIBED') {
        void channel.track({ nick });
        handlers.onStatus(true);
      } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
        handlers.onStatus(false);
      }
    });

  return {
    sendState: (state) => {
      void channel.send({
        type: 'broadcast',
        event: 'state',
        payload: { ...state, id: selfKey, nick } satisfies ParkStatePayload,
      });
    },
    sendEmote: (emote) => {
      void channel.send({
        type: 'broadcast',
        event: 'emote',
        payload: { id: selfKey, emote } satisfies ParkEmotePayload,
      });
    },
    leave: () => {
      void c.removeChannel(channel);
    },
  };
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
