-- Парк аттракционов — этап 5. Таблицы и функции для Supabase.
-- Как запустить: Supabase → SQL Editor → New query → вставить весь файл → Run.
-- Файл можно запускать повторно: таблицы и функции создаются заново без ошибок.

-- ============================================================
-- 1. Таблицы
-- ============================================================

-- Аттракционы: цена, название, открыт ли, максимальная награда
create table if not exists public.attractions (
  id text primary key,
  name text not null,
  price integer not null check (price >= 0),
  is_open boolean not null default true,
  max_reward integer not null default 0,
  max_score integer not null default 0,
  max_caught integer not null default 0
);

-- Игроки (посетители). id совпадает с id анонимного пользователя Supabase Auth
create table if not exists public.players (
  id uuid primary key references auth.users(id) on delete cascade,
  nick text not null,
  coins integer not null default 100 check (coins >= 0),
  last_bonus_date date,
  created_at timestamptz not null default now()
);

-- Поездки: кто, когда, на чём, сколько заплатил и сколько выиграл
create table if not exists public.rides (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  nick text not null,
  attraction_id text not null references public.attractions(id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  price integer not null default 0,
  reward integer not null default 0,
  score integer not null default 0,
  caught integer not null default 0
);

-- Касса парка (одна строка)
create table if not exists public.park (
  id integer primary key default 1 check (id = 1),
  cash integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.park (id, cash) values (1, 0) on conflict (id) do nothing;

-- Начальные цены (как в config/park.json). Менять цены можно прямо в таблице attractions.
insert into public.attractions (id, name, price, is_open, max_reward, max_score, max_caught) values
  ('carousel', 'Карусель', 10, true, 0, 0, 0),
  ('wheel', 'Колесо обозрения', 10, true, 0, 0, 0),
  ('coaster', 'Американские горки', 30, true, 60, 450, 0),
  ('haunted', 'Комната страха', 25, true, 50, 0, 5)
on conflict (id) do nothing;

-- ============================================================
-- 2. Доступ к таблицам (RLS)
-- Клиент читает только нужное. Менять монеты и поездки может
-- только функции ниже, а не браузер.
-- ============================================================

alter table public.attractions enable row level security;
alter table public.players enable row level security;
alter table public.rides enable row level security;
alter table public.park enable row level security;

revoke all on public.attractions from anon, authenticated;
revoke all on public.players from anon, authenticated;
revoke all on public.rides from anon, authenticated;
revoke all on public.park from anon, authenticated;

grant select on public.attractions to anon, authenticated;
grant select on public.players to authenticated;
grant select on public.rides to authenticated;

drop policy if exists "attractions readable by everyone" on public.attractions;
create policy "attractions readable by everyone"
  on public.attractions for select
  using (true);

drop policy if exists "players read own row" on public.players;
create policy "players read own row"
  on public.players for select
  using (auth.uid() = id);

drop policy if exists "rides read own rows" on public.rides;
create policy "rides read own rows"
  on public.rides for select
  using (auth.uid() = player_id);

-- ============================================================
-- 3. Функции (выполняются на сервере Supabase)
-- ============================================================

-- Вход посетителя: создаёт игрока с 100 монетами или обновляет ник
create or replace function public.login_player(p_nick text)
returns public.players
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_nick text := left(coalesce(nullif(trim(p_nick), ''), 'Гость'), 20);
  v_row public.players;
begin
  if v_uid is null then
    raise exception 'no_auth';
  end if;
  insert into public.players (id, nick, coins)
  values (v_uid, v_nick, 100)
  on conflict (id) do update set nick = excluded.nick
  returning * into v_row;
  return v_row;
end;
$$;

-- Ежедневный бонус: +50 монет, не чаще одного раза в сутки (по UTC)
create or replace function public.claim_daily_bonus()
returns public.players
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_row public.players;
begin
  if v_uid is null then
    raise exception 'no_auth';
  end if;
  select * into v_row from public.players where id = v_uid for update;
  if not found then
    raise exception 'no_player';
  end if;
  if v_row.last_bonus_date is distinct from v_today then
    update public.players
       set coins = coins + 50, last_bonus_date = v_today
     where id = v_uid
     returning * into v_row;
  end if;
  return v_row;
end;
$$;

-- Начало поездки: проверяет цену и баланс, списывает монеты,
-- добавляет деньги в кассу парка и создаёт запись в rides
create or replace function public.ride_start(p_attraction text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_player public.players;
  v_att public.attractions;
  v_ride_id bigint;
  v_coins integer;
begin
  if v_uid is null then
    raise exception 'no_auth';
  end if;
  select * into v_att from public.attractions where id = p_attraction;
  if not found then
    raise exception 'attraction_not_found';
  end if;
  if not v_att.is_open then
    raise exception 'attraction_closed';
  end if;
  select * into v_player from public.players where id = v_uid for update;
  if not found then
    raise exception 'no_player';
  end if;
  if v_player.coins < v_att.price then
    raise exception 'not_enough_coins';
  end if;

  update public.players
     set coins = coins - v_att.price
   where id = v_uid
   returning coins into v_coins;

  insert into public.rides (player_id, nick, attraction_id, price)
  values (v_uid, v_player.nick, p_attraction, v_att.price)
  returning id into v_ride_id;

  update public.park
     set cash = cash + v_att.price, updated_at = now()
   where id = 1;

  return jsonb_build_object('ride_id', v_ride_id, 'coins', v_coins, 'price', v_att.price);
end;
$$;

-- Конец поездки: считает награду по результату (не больше max_reward),
-- начисляет монеты и закрывает запись в rides
create or replace function public.ride_finish(
  p_ride_id bigint,
  p_score integer default 0,
  p_caught integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ride public.rides;
  v_att public.attractions;
  v_reward integer := 0;
  v_coins integer;
  v_score integer := greatest(coalesce(p_score, 0), 0);
  v_caught integer := greatest(coalesce(p_caught, 0), 0);
begin
  if v_uid is null then
    raise exception 'no_auth';
  end if;
  select * into v_ride
    from public.rides
   where id = p_ride_id and player_id = v_uid
   for update;
  if not found then
    raise exception 'ride_not_found';
  end if;
  if v_ride.finished_at is not null then
    raise exception 'ride_already_finished';
  end if;

  select * into v_att from public.attractions where id = v_ride.attraction_id;
  if v_att.max_score > 0 then
    v_reward := round(v_att.max_reward * least(v_score::double precision / v_att.max_score, 1));
  elsif v_att.max_caught > 0 then
    v_reward := round(v_att.max_reward * least(v_caught::double precision / v_att.max_caught, 1));
  end if;
  v_reward := least(greatest(v_reward, 0), v_att.max_reward);

  update public.rides
     set finished_at = now(), reward = v_reward, score = v_score, caught = v_caught
   where id = p_ride_id;

  update public.players
     set coins = coins + v_reward
   where id = v_uid
   returning coins into v_coins;

  return jsonb_build_object('ride_id', p_ride_id, 'reward', v_reward, 'coins', v_coins);
end;
$$;

-- Функции доступны только вошедшим посетителям (анонимный вход даёт роль authenticated)
revoke all on function public.login_player(text) from public, anon;
revoke all on function public.claim_daily_bonus() from public, anon;
revoke all on function public.ride_start(text) from public, anon;
revoke all on function public.ride_finish(bigint, integer, integer) from public, anon;

grant execute on function public.login_player(text) to authenticated;
grant execute on function public.claim_daily_bonus() to authenticated;
grant execute on function public.ride_start(text) to authenticated;
grant execute on function public.ride_finish(bigint, integer, integer) to authenticated;

-- Обновить кэш схемы API, чтобы функции сразу стали доступны
notify pgrst, 'reload schema';
