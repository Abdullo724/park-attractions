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
  role text not null default 'player' check (role in ('player', 'admin')),
  created_at timestamptz not null default now()
);

-- Для баз, созданных на этапе 5: добавить колонку роли
alter table public.players add column if not exists role text not null default 'player';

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

-- Тир появляется после покупки директором: награда за попадания (этап 8).
-- Если Тир уже купили раньше (без награды), эта строка включит награду.
update public.attractions
   set max_reward = 40, max_score = 10, max_caught = 0
 where id = 'shooting' and max_reward = 0 and max_score = 0 and max_caught = 0;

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
-- Директору (проверяется политиками ниже): смотреть кассу и менять аттракционы
grant select on public.park to authenticated;
grant update on public.attractions to authenticated;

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

-- Проверка: текущий пользователь — директор? (нужна для политик ниже)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.players where id = auth.uid() and role = 'admin'
  );
$$;

-- Политики для директора (роль admin в таблице players)
drop policy if exists "admins read all rides" on public.rides;
create policy "admins read all rides"
  on public.rides for select
  using (public.is_admin());

drop policy if exists "admins read park" on public.park;
create policy "admins read park"
  on public.park for select
  using (public.is_admin());

drop policy if exists "admins update attractions" on public.attractions;
create policy "admins update attractions"
  on public.attractions for update
  using (public.is_admin())
  with check (public.is_admin());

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

-- ============================================================
-- 4. Функции директора (этап 6)
-- ============================================================

-- Назначить директора по почте. Запускать в SQL Editor:
--   select public.grant_admin('director@example.com');
-- Сначала создайте пользователя в Authentication → Users → Add user.
create or replace function public.grant_admin(p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
begin
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then
    raise exception 'user_not_found';
  end if;
  insert into public.players (id, nick, coins, role)
  values (v_uid, 'Директор', 0, 'admin')
  on conflict (id) do update set role = 'admin';
end;
$$;

-- Изменить цену и переключатель «открыт» у аттракциона
create or replace function public.admin_update_attraction(
  p_id text,
  p_price integer,
  p_is_open boolean
)
returns public.attractions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.attractions;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then
    raise exception 'bad_price';
  end if;
  update public.attractions
     set price = p_price, is_open = coalesce(p_is_open, is_open)
   where id = p_id
   returning * into v_row;
  if not found then
    raise exception 'attraction_not_found';
  end if;
  return v_row;
end;
$$;

-- Статистика для директора: касса, поездки и выручка за сегодня и за 7 дней
create or replace function public.admin_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cash integer;
  v_day_start timestamptz := date_trunc('day', now());
  v_week_start timestamptz := now() - interval '7 days';
  v_attractions jsonb;
  v_today_rides integer;
  v_today_rev integer;
  v_week_rides integer;
  v_week_rev integer;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  select cash into v_cash from public.park where id = 1;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'name', a.name,
      'price', a.price,
      'is_open', a.is_open,
      'today_rides', coalesce(t.rides, 0),
      'today_revenue', coalesce(t.revenue, 0),
      'week_rides', coalesce(w.rides, 0),
      'week_revenue', coalesce(w.revenue, 0)
    ) order by a.id), '[]'::jsonb)
    into v_attractions
    from public.attractions a
    left join (
      select attraction_id, count(*)::int as rides, coalesce(sum(price), 0)::int as revenue
        from public.rides
       where started_at >= v_day_start
       group by attraction_id
    ) t on t.attraction_id = a.id
    left join (
      select attraction_id, count(*)::int as rides, coalesce(sum(price), 0)::int as revenue
        from public.rides
       where started_at >= v_week_start
       group by attraction_id
    ) w on w.attraction_id = a.id;

  select count(*)::int, coalesce(sum(price), 0)::int
    into v_today_rides, v_today_rev
    from public.rides where started_at >= v_day_start;
  select count(*)::int, coalesce(sum(price), 0)::int
    into v_week_rides, v_week_rev
    from public.rides where started_at >= v_week_start;

  return jsonb_build_object(
    'cash', coalesce(v_cash, 0),
    'attractions', v_attractions,
    'today', jsonb_build_object('rides', v_today_rides, 'revenue', v_today_rev),
    'week', jsonb_build_object('rides', v_week_rides, 'revenue', v_week_rev)
  );
end;
$$;

-- Купить новый аттракцион за монеты кассы парка
create or replace function public.admin_buy_attraction(
  p_id text,
  p_name text,
  p_price integer,
  p_cost integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cash integer;
  v_row public.attractions;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  if p_id is null or trim(p_id) = '' or p_name is null or trim(p_name) = '' then
    raise exception 'bad_data';
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then
    raise exception 'bad_price';
  end if;
  if p_cost is null or p_cost <= 0 then
    raise exception 'bad_cost';
  end if;
  if exists (select 1 from public.attractions where id = p_id) then
    raise exception 'already_exists';
  end if;
  select cash into v_cash from public.park where id = 1 for update;
  if coalesce(v_cash, 0) < p_cost then
    raise exception 'not_enough_cash';
  end if;
  update public.park set cash = cash - p_cost, updated_at = now() where id = 1;
  insert into public.attractions (id, name, price, is_open, max_reward, max_score, max_caught)
  values (
    p_id,
    left(trim(p_name), 40),
    p_price,
    true,
    case when p_id = 'shooting' then 40 else 0 end,
    case when p_id = 'shooting' then 10 else 0 end,
    0
  )
  returning * into v_row;
  return jsonb_build_object('cash', v_cash - p_cost, 'attraction', to_jsonb(v_row));
end;
$$;

-- Функции доступны только вошедшим посетителям (анонимный вход даёт роль authenticated)
revoke all on function public.login_player(text) from public, anon;
revoke all on function public.claim_daily_bonus() from public, anon;
revoke all on function public.ride_start(text) from public, anon;
revoke all on function public.ride_finish(bigint, integer, integer) from public, anon;
revoke all on function public.is_admin() from public, anon;
revoke all on function public.grant_admin(text) from public, anon, authenticated;
revoke all on function public.admin_update_attraction(text, integer, boolean) from public, anon;
revoke all on function public.admin_stats() from public, anon;
revoke all on function public.admin_buy_attraction(text, text, integer, integer) from public, anon;

grant execute on function public.login_player(text) to authenticated;
grant execute on function public.claim_daily_bonus() to authenticated;
grant execute on function public.ride_start(text) to authenticated;
grant execute on function public.ride_finish(bigint, integer, integer) to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.admin_update_attraction(text, integer, boolean) to authenticated;
grant execute on function public.admin_stats() to authenticated;
grant execute on function public.admin_buy_attraction(text, text, integer, integer) to authenticated;

-- Обновить кэш схемы API, чтобы функции сразу стали доступны
notify pgrst, 'reload schema';
