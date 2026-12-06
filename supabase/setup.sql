-- Basketball Stat Tracker: shared family database.
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run. Run it once.
-- It creates two tables and locks them so ONLY a signed-in account can read or change them.

create table if not exists public.games (
  id             text primary key,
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
create policy "signed-in family account" on public.games
  for all to authenticated using (true) with check (true);

drop policy if exists "signed-in family account" on public.stat_events;
create policy "signed-in family account" on public.stat_events
  for all to authenticated using (true) with check (true);
