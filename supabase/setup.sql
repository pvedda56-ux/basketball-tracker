-- Basketball Stat Tracker: shared family database.
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run. Run it once.
-- It creates two tables and locks them so each login can ONLY see and change its own games.
-- One login per family: a second family (its own login) never sees the first family's games.

create table if not exists public.games (
  id             text primary key,
  owner_id       uuid not null default auth.uid(),  -- the login that created it
  player_id      text,
  team_id        text,
  season         text,
  opponent       text,
  location       text,
  date           bigint,          -- time the game started (milliseconds)
  started_at     bigint,
  ended_at       bigint,
  status         text,            -- 'live' or 'final'
  period_format  text,            -- 'halves' or 'quarters'
  period_minutes integer,
  foul_limit     integer,
  period         text,
  our_score      integer,
  their_score    integer,
  result         text,            -- W / L / T
  starter        boolean,
  minutes        numeric,
  device_id      text,            -- which phone scored it
  deleted        boolean not null default false,
  updated_at     bigint not null
);

create table if not exists public.stat_events (
  id         text primary key,
  owner_id   uuid not null default auth.uid(),
  game_id    text not null,
  player_id  text,
  stat       text not null,
  value      text,
  period     text,
  ts         bigint not null
);
create index if not exists stat_events_game_id on public.stat_events (game_id);

alter table public.games enable row level security;
alter table public.stat_events enable row level security;

drop policy if exists "signed-in family account" on public.games;
drop policy if exists "own games only" on public.games;
create policy "own games only" on public.games
  for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "signed-in family account" on public.stat_events;
drop policy if exists "own games only" on public.stat_events;
create policy "own games only" on public.stat_events
  for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- Let signed-in logins use the tables at all (the rules above still limit each login to its own games).
-- People who are not signed in get nothing.
grant select, insert, update, delete on public.games to authenticated;
grant select, insert, update, delete on public.stat_events to authenticated;

-- Player and team settings (name, jersey numbers, team names, game format), shared across a family's devices.
create table if not exists public.profiles (
  owner_id   uuid not null default auth.uid(),
  key        text not null,
  data       jsonb not null,
  updated_at bigint not null,
  primary key (owner_id, key)
);
alter table public.profiles enable row level security;
drop policy if exists "own settings only" on public.profiles;
create policy "own settings only" on public.profiles
  for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on public.profiles to authenticated;
