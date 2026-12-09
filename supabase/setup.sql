-- Epic Entertainment HUB: database setup for Supabase.
--
-- Run this ONCE: Supabase dashboard -> SQL Editor -> paste everything -> Run.
-- It is safe to run again later (it will not delete accounts or games).
--
-- What it makes:
--   profiles      one row per account: username + rank (owner / admin / player)
--   games         games added from inside the HUB
--   game-files    storage for uploaded .html games
--   game-images   storage for game pictures
--
-- Ranks:
--   The FIRST account that signs up becomes the Owner. Everyone after is a Player.
--   The Owner can make Players into Admins (and back) from the Members window.
--   Owners and Admins can add and remove games. Everyone can play.

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  rank       text not null default 'player' check (rank in ('owner', 'admin', 'player')),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));

-- The signed-in visitor's rank (null when signed out).
create or replace function public.my_rank()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select rank from public.profiles where id = auth.uid();
$$;

-- Every new account gets a profile. First one in is the Owner.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  wanted text := new.raw_user_meta_data ->> 'username';
begin
  if wanted is null or wanted !~ '^[A-Za-z0-9_]{3,20}$' then
    wanted := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  insert into public.profiles (id, username, rank)
  values (
    new.id,
    wanted,
    case when exists (select 1 from public.profiles where rank = 'owner') then 'player' else 'owner' end
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only the Owner can change ranks, only between admin and player.
-- (To hand over ownership, edit the profiles table here in the dashboard.)
create or replace function public.protect_rank()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.rank is distinct from old.rank and auth.uid() is not null then
    if public.my_rank() is distinct from 'owner' then
      raise exception 'Only the Owner can change ranks';
    end if;
    if old.rank = 'owner' or new.rank = 'owner' then
      raise exception 'The Owner rank can only be changed from the Supabase dashboard';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_rank on public.profiles;
create trigger protect_rank
  before update on public.profiles
  for each row execute function public.protect_rank();

-- These helpers are only for the database's own use, not for calling from the web.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.protect_rank() from public, anon, authenticated;
revoke execute on function public.my_rank() from public, anon;
grant execute on function public.my_rank() to authenticated;

alter table public.profiles enable row level security;

drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles
  for select using (true);

drop policy if exists "edit own profile or owner edits any" on public.profiles;
create policy "edit own profile or owner edits any" on public.profiles
  for update to authenticated
  using (auth.uid() = id or public.my_rank() = 'owner')
  with check (auth.uid() = id or public.my_rank() = 'owner');

grant select on public.profiles to anon, authenticated;
grant update (username, rank) on public.profiles to authenticated;

-- ------------------------------------------------------------------- games
create table if not exists public.games (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  tags        text[] not null default '{}' check (cardinality(tags) <= 3),
  url         text check (url ~ '^https://'),      -- a game hosted somewhere else
  file_path   text,                                -- or an .html file in game-files
  image_path  text,                                -- optional picture in game-images
  added_by    uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  check ((url is null) <> (file_path is null))     -- exactly one of link / upload
);

alter table public.games enable row level security;

drop policy if exists "games are public" on public.games;
create policy "games are public" on public.games
  for select using (true);

drop policy if exists "staff add games" on public.games;
create policy "staff add games" on public.games
  for insert to authenticated
  with check (public.my_rank() in ('owner', 'admin'));

drop policy if exists "staff remove games" on public.games;
create policy "staff remove games" on public.games
  for delete to authenticated
  using (public.my_rank() in ('owner', 'admin'));

grant select on public.games to anon, authenticated;
grant insert, delete on public.games to authenticated;

-- ----------------------------------------------------------------- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('game-files',  'game-files',  true, 20971520, array['text/html']),
  ('game-images', 'game-images', true, 2097152,  array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "hub staff see uploads" on storage.objects;
create policy "hub staff see uploads" on storage.objects
  for select to authenticated
  using (bucket_id in ('game-files', 'game-images') and public.my_rank() in ('owner', 'admin'));

drop policy if exists "hub staff upload" on storage.objects;
create policy "hub staff upload" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('game-files', 'game-images') and public.my_rank() in ('owner', 'admin'));

drop policy if exists "hub staff delete uploads" on storage.objects;
create policy "hub staff delete uploads" on storage.objects
  for delete to authenticated
  using (bucket_id in ('game-files', 'game-images') and public.my_rank() in ('owner', 'admin'));

-- ------------------------------------------------------------- leaderboard
-- XP is the number the leaderboard ranks on. Diamonds are a spendable currency
-- for the future shop. Only signed-in players earn or appear on the board.
alter table public.profiles
  add column if not exists xp int not null default 0,
  add column if not exists weekly_xp int not null default 0,
  add column if not exists week_key int not null default 0,
  add column if not exists diamonds int not null default 0,
  add column if not exists streak int not null default 0,
  add column if not exists last_reward date,
  add column if not exists time_seconds bigint not null default 0;

create index if not exists profiles_xp_idx on public.profiles (xp desc) where xp > 0;
create index if not exists profiles_weekly_idx on public.profiles (week_key, weekly_xp desc) where weekly_xp > 0;

create or replace function public.hub_week_key()
returns int language sql stable set search_path = public as $$
  select (extract(isoyear from (now() at time zone 'UTC'))::int * 100
        + extract(week    from (now() at time zone 'UTC'))::int);
$$;

create table if not exists public.game_plays (
  user_id   uuid not null references public.profiles (id) on delete cascade,
  game_key  text not null,
  play_date date not null,
  primary key (user_id, game_key, play_date)
);
alter table public.game_plays enable row level security;

create or replace function public.hub_add_xp(p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare wk int := public.hub_week_key();
begin
  update public.profiles
     set xp = xp + p_amount,
         weekly_xp = (case when week_key = wk then weekly_xp else 0 end) + p_amount,
         week_key = wk
   where id = auth.uid();
end; $$;

create or replace function public.hub_award_active(p_seconds int)
returns table(xp int, weekly_xp int, diamonds int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare s int := greatest(0, least(coalesce(p_seconds, 0), 120));
        wk int := public.hub_week_key();
        t0 bigint; t1 bigint; xp_gain int; dia_gain int;
begin
  select time_seconds into t0 from public.profiles where id = auth.uid();
  if t0 is null then return; end if;
  t1 := t0 + s;
  xp_gain  := (t1 / 60)::int  - (t0 / 60)::int;
  dia_gain := (t1 / 600)::int - (t0 / 600)::int;
  update public.profiles
     set time_seconds = t1,
         diamonds = diamonds + dia_gain,
         xp = xp + xp_gain,
         weekly_xp = (case when week_key = wk then weekly_xp else 0 end) + xp_gain,
         week_key = wk
   where id = auth.uid();
  return query select p.xp, p.weekly_xp, p.diamonds from public.profiles p where p.id = auth.uid();
end; $$;

create or replace function public.hub_award_variety(p_game_key text)
returns table(awarded boolean, xp int, weekly_xp int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare did boolean := false; k text := left(coalesce(p_game_key, ''), 64);
begin
  if auth.uid() is null or k = '' then return query select false, 0, 0; return; end if;
  insert into public.game_plays (user_id, game_key, play_date)
  values (auth.uid(), k, (now() at time zone 'UTC')::date)
  on conflict do nothing;
  if found then perform public.hub_add_xp(20); did := true; end if;
  return query select did, p.xp, p.weekly_xp from public.profiles p where p.id = auth.uid();
end; $$;

create or replace function public.hub_claim_daily()
returns table(claimed boolean, reward int, streak int, diamonds int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare today date := (now() at time zone 'UTC')::date;
        v_last date; v_streak int; v_reward int;
begin
  select last_reward, streak into v_last, v_streak from public.profiles where id = auth.uid();
  if v_last = today then
    return query select false, 0, p.streak, p.diamonds from public.profiles p where p.id = auth.uid();
    return;
  end if;
  if v_last = today - 1 then v_streak := coalesce(v_streak, 0) + 1; else v_streak := 1; end if;
  v_reward := least(10 + (v_streak - 1) * 5, 100);
  update public.profiles
     set diamonds = diamonds + v_reward, streak = v_streak, last_reward = today
   where id = auth.uid();
  return query select true, v_reward, p.streak, p.diamonds from public.profiles p where p.id = auth.uid();
end; $$;

revoke execute on function public.hub_add_xp(int)        from public, anon, authenticated;
revoke execute on function public.hub_award_active(int)   from public, anon;
revoke execute on function public.hub_award_variety(text) from public, anon;
revoke execute on function public.hub_claim_daily()       from public, anon;
grant  execute on function public.hub_award_active(int)   to authenticated;
grant  execute on function public.hub_award_variety(text) to authenticated;
grant  execute on function public.hub_claim_daily()       to authenticated;

create or replace view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, weekly_xp as score from public.profiles
  where week_key = public.hub_week_key() and weekly_xp > 0
  order by weekly_xp desc, username limit 100;

create or replace view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, xp as score from public.profiles
  where xp > 0 order by xp desc, username limit 100;

grant select on public.hub_board_weekly, public.hub_board_alltime to anon, authenticated;

-- ------------------------------------------------------- play counts + edit
-- Play counts for every game (built-in and HUB-added), keyed by its id string.
create table if not exists public.play_counts (
  game_key text primary key,
  plays int not null default 0
);
alter table public.play_counts enable row level security;
drop policy if exists "play counts public" on public.play_counts;
create policy "play counts public" on public.play_counts for select using (true);
grant select on public.play_counts to anon, authenticated;

create or replace function public.hub_play(p_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_key is null or length(p_key) = 0 or length(p_key) > 64 then return; end if;
  insert into public.play_counts (game_key, plays) values (p_key, 1)
  on conflict (game_key) do update set plays = play_counts.plays + 1;
end; $$;
revoke execute on function public.hub_play(text) from public;
grant execute on function public.hub_play(text) to anon, authenticated;

-- Owners and Admins can edit a game's details after it's made.
drop policy if exists "staff edit games" on public.games;
create policy "staff edit games" on public.games
  for update to authenticated
  using (public.my_rank() in ('owner', 'admin'))
  with check (public.my_rank() in ('owner', 'admin'));
grant update (title, description, tags, url, image_path) on public.games to authenticated;

-- ------------------------------------------------- email-optional accounts
-- Accounts can be made with just a username + password. A real email in
-- contact_email is what puts a player on the leaderboards. Username-only
-- accounts get a synthetic @noemail.epichub.invalid auth address behind the
-- scenes (so turn OFF "Confirm email" in Auth settings, or those can't sign in).
alter table public.profiles add column if not exists contact_email text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_contact_email_format') then
    alter table public.profiles
      add constraint profiles_contact_email_format
      check (contact_email is null or contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
  end if;
end $$;

grant update (contact_email) on public.profiles to authenticated;

-- New accounts: copy a real signup email into contact_email; leave synthetic ones null.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  wanted text := new.raw_user_meta_data ->> 'username';
begin
  if wanted is null or wanted !~ '^[A-Za-z0-9_]{3,20}$' then
    wanted := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  insert into public.profiles (id, username, rank, contact_email)
  values (
    new.id,
    wanted,
    case when exists (select 1 from public.profiles where rank = 'owner') then 'player' else 'owner' end,
    case when new.email is null or new.email like '%@noemail.epichub.invalid' then null else new.email end
  );
  return new;
end; $$;

-- Keep contact_email in step if a player's auth email later changes or verifies.
create or replace function public.sync_contact_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is not null and new.email not like '%@noemail.epichub.invalid' then
    update public.profiles set contact_email = new.email where id = new.id;
  end if;
  return new;
end; $$;
revoke execute on function public.sync_contact_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email
  after update of email on auth.users
  for each row execute function public.sync_contact_email();

-- Backfill existing accounts that signed up with a real email.
update public.profiles p
   set contact_email = u.email
  from auth.users u
 where u.id = p.id
   and p.contact_email is null
   and u.email is not null
   and u.email not like '%@noemail.epichub.invalid';

-- Leaderboards only list players who added an email.
create or replace view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, weekly_xp as score from public.profiles
  where week_key = public.hub_week_key() and weekly_xp > 0
  order by weekly_xp desc, username limit 100;

create or replace view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, xp as score from public.profiles
  where xp > 0
  order by xp desc, username limit 100;

grant select on public.hub_board_weekly, public.hub_board_alltime to anon, authenticated;

-- ---------------------------------------------------------------- comments
-- Per-game comments: each comment is tagged with game_key (a game's id). Everyone
-- can read; signed-in players post; authors and staff (Owner/Admin) can delete.
create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  game_key   text,
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
alter table public.comments add column if not exists game_key text;
create index if not exists comments_game_idx on public.comments (game_key, created_at desc);

alter table public.comments enable row level security;

drop policy if exists "comments are public" on public.comments;
create policy "comments are public" on public.comments for select using (true);

drop policy if exists "post as yourself" on public.comments;
create policy "post as yourself" on public.comments
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "delete own or staff" on public.comments;
create policy "delete own or staff" on public.comments
  for delete to authenticated
  using (user_id = auth.uid() or public.my_rank() in ('owner', 'admin'));

grant select on public.comments to anon, authenticated;
grant insert (user_id, body, game_key) on public.comments to authenticated;
grant delete on public.comments to authenticated;

drop view if exists public.hub_comments;
create view public.hub_comments with (security_invoker = true) as
  select c.id, c.body, c.game_key, c.created_at, c.user_id, p.username, p.rank
    from public.comments c
    join public.profiles p on p.id = c.user_id;
grant select on public.hub_comments to anon, authenticated;

-- How many comments each game has, for the count shown on the game cards.
create or replace view public.hub_comment_counts with (security_invoker = true) as
  select game_key, count(*)::int as n
    from public.comments
   where game_key is not null
   group by game_key;
grant select on public.hub_comment_counts to anon, authenticated;

-- ---------------------------------------------------------- Epic Points
-- Epic Points come from the Epic Clicker (clicker.html). Stored as the player's
-- best score, reported from the clicker; shown as a leaderboard stat.
alter table public.profiles add column if not exists epic_points bigint not null default 0;

create or replace function public.hub_set_epic(p_points bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_points is null or p_points < 0 then return; end if;
  update public.profiles
     set epic_points = greatest(epic_points, least(p_points, 1000000000000000::bigint))
   where id = auth.uid();
end; $$;
revoke execute on function public.hub_set_epic(bigint) from public;
grant execute on function public.hub_set_epic(bigint) to anon, authenticated;

create or replace view public.hub_board_epic with (security_invoker = true) as
  select username, rank, epic_points as score from public.profiles
  where epic_points > 0
  order by epic_points desc, username limit 100;
grant select on public.hub_board_epic to anon, authenticated;

-- Games can use an external image address instead of an uploaded picture.
alter table public.games add column if not exists image_url text;
grant insert (image_url) on public.games to authenticated;
grant update (image_url) on public.games to authenticated;

-- ------------------------------------------------- site settings (news)
-- Key/value site settings. The news ticker lives here under key 'news'.
-- Everyone can read; Owners/Admins can write.
create table if not exists public.settings (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;

drop policy if exists "settings public read" on public.settings;
create policy "settings public read" on public.settings for select using (true);

drop policy if exists "staff write settings" on public.settings;
create policy "staff write settings" on public.settings for all to authenticated
  using (public.my_rank() in ('owner', 'admin'))
  with check (public.my_rank() in ('owner', 'admin'));

grant select on public.settings to anon, authenticated;
grant insert, update on public.settings to authenticated;

-- ------------------------------------------------- standalone leaderboard page
-- The leaderboards live on their own full-screen page with a tab per point
-- type. Each board shows everyone (limit 500, effectively all for this hub),
-- not just a top handful. Diamonds joins XP and Epic Points as its own board.
create or replace view public.hub_board_diamonds with (security_invoker = true) as
  select username, rank, diamonds as score from public.profiles
  where diamonds > 0 order by diamonds desc, username limit 500;

create or replace view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, xp as score from public.profiles
  where xp > 0 order by xp desc, username limit 500;

create or replace view public.hub_board_epic with (security_invoker = true) as
  select username, rank, epic_points as score from public.profiles
  where epic_points > 0 order by epic_points desc, username limit 500;

create or replace view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, weekly_xp as score from public.profiles
  where week_key = public.hub_week_key() and weekly_xp > 0
  order by weekly_xp desc, username limit 500;

grant select on public.hub_board_diamonds to anon, authenticated;

-- Players can rename themselves any time: the "edit own profile" policy above
-- already allows updating username (grant update (username) on profiles), and
-- the unique index profiles_username_key enforces one name per person.

-- ------------------------------------------------- profile pictures (the shop)
-- Players collect Awesome-Face variants from the department-store shop, paying
-- diamonds. Everyone starts owning + equipping the classic face. Prices live in
-- pfp_items so buying is charged server-side (hub_buy_pfp), never client-faked.
alter table public.profiles
  add column if not exists pfp text not null default 'classic',
  add column if not exists owned_pfps text[] not null default array['classic'];

create table if not exists public.pfp_items (
  id text primary key, name text not null,
  price int not null default 0, rarity text not null default 'common', sort int not null default 0
);
insert into public.pfp_items (id, name, price, rarity, sort) values
  ('classic','Awesome Face',0,'starter',0), ('nerd','Specs Face',50,'common',1),
  ('stache','Mustache Face',120,'uncommon',2), ('patch','Patch Face',200,'rare',3),
  ('zombie','Undead Face',300,'legendary',4)
on conflict (id) do update set name=excluded.name, price=excluded.price, rarity=excluded.rarity, sort=excluded.sort;
alter table public.pfp_items enable row level security;
drop policy if exists "pfp items public" on public.pfp_items;
create policy "pfp items public" on public.pfp_items for select using (true);
grant select on public.pfp_items to anon, authenticated;

create or replace function public.hub_buy_pfp(p_face text)
returns table(diamonds int, pfp text, owned_pfps text[])
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_price int; v_owned text[]; v_dia int;
begin
  select price into v_price from public.pfp_items where id = p_face;
  if v_price is null then raise exception 'No such item'; end if;
  select p.owned_pfps, p.diamonds into v_owned, v_dia from public.profiles p where p.id = auth.uid();
  if v_owned is null then raise exception 'Not signed in'; end if;
  if p_face = any(v_owned) then
    update public.profiles set pfp = p_face where id = auth.uid();
  else
    if v_dia < v_price then raise exception 'Not enough diamonds'; end if;
    update public.profiles set diamonds = diamonds - v_price,
      owned_pfps = array_append(owned_pfps, p_face), pfp = p_face where id = auth.uid();
  end if;
  return query select p.diamonds, p.pfp, p.owned_pfps from public.profiles p where p.id = auth.uid();
end $$;

create or replace function public.hub_equip_pfp(p_face text)
returns table(pfp text) language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and p_face = any(owned_pfps))
    then raise exception 'You don''t own that face'; end if;
  update public.profiles set pfp = p_face where id = auth.uid();
  return query select p.pfp from public.profiles p where p.id = auth.uid();
end $$;
grant execute on function public.hub_buy_pfp(text), public.hub_equip_pfp(text) to authenticated;

-- Board views now carry the equipped face too (drop/recreate: column added).
drop view if exists public.hub_board_alltime;  drop view if exists public.hub_board_diamonds;
drop view if exists public.hub_board_epic;      drop view if exists public.hub_board_weekly;
create view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, pfp, xp as score from public.profiles where xp > 0 order by xp desc, username limit 500;
create view public.hub_board_diamonds with (security_invoker = true) as
  select username, rank, pfp, diamonds as score from public.profiles where diamonds > 0 order by diamonds desc, username limit 500;
create view public.hub_board_epic with (security_invoker = true) as
  select username, rank, pfp, epic_points as score from public.profiles where epic_points > 0 order by epic_points desc, username limit 500;
create view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, pfp, weekly_xp as score from public.profiles
  where week_key = public.hub_week_key() and weekly_xp > 0 order by weekly_xp desc, username limit 500;
grant select on public.hub_board_alltime, public.hub_board_diamonds,
  public.hub_board_epic, public.hub_board_weekly to anon, authenticated;

-- ------------------------------------------------- shop: staff manage faces
-- Owners/Admins can add, edit and delete faces. Uploaded faces store image_url
-- (built-ins fall back to assets/pfp/<id>.png). Deleting a face frees everyone
-- who owns or wears it; the classic face is the default and can't be removed.
alter table public.pfp_items add column if not exists image_url text;
drop policy if exists "pfp items staff write" on public.pfp_items;
create policy "pfp items staff write" on public.pfp_items for all to authenticated
  using (public.my_rank() in ('owner', 'admin')) with check (public.my_rank() in ('owner', 'admin'));
grant insert, update, delete on public.pfp_items to authenticated;

create or replace function public.hub_delete_pfp(p_face text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.my_rank() not in ('owner', 'admin') then raise exception 'Only staff can do that'; end if;
  if p_face = 'classic' then raise exception 'The default face can''t be removed'; end if;
  delete from public.pfp_items where id = p_face;
  update public.profiles set owned_pfps = array_remove(owned_pfps, p_face) where p_face = any(owned_pfps);
  update public.profiles set pfp = 'classic' where pfp = p_face;
end $$;
grant execute on function public.hub_delete_pfp(text) to authenticated;

-- ------------------------------------------------- shows tab (the theater)
-- Editor-curated shows and movies. Images are public URLs (uploaded to the
-- game-images bucket or an address). "featured" rows show in the hero.
create table if not exists public.shows (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  kind text not null default 'show' check (kind in ('show', 'movie')),
  content_rating text,
  stars numeric(2,1) not null default 0 check (stars >= 0 and stars <= 5),
  banner_url text, backdrop_url text, description text, watch_url text,
  featured boolean not null default false, sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.shows enable row level security;
drop policy if exists "shows public read" on public.shows;
create policy "shows public read" on public.shows for select using (true);
drop policy if exists "shows staff write" on public.shows;
create policy "shows staff write" on public.shows for all to authenticated
  using (public.my_rank() in ('owner', 'admin')) with check (public.my_rank() in ('owner', 'admin'));
grant select on public.shows to anon, authenticated;
grant insert, update, delete on public.shows to authenticated;

-- ------------------------------------------------- shows: episodes
-- Episodes belong to a show (movies use their own watch link). Cascade on
-- show delete. Public read; owner/admin write.
create table if not exists public.show_episodes (
  id uuid primary key default gen_random_uuid(),
  show_id uuid not null references public.shows(id) on delete cascade,
  season int not null default 1, episode int not null default 1,
  title text, watch_url text, created_at timestamptz not null default now()
);
create index if not exists show_episodes_order on public.show_episodes (show_id, season, episode);
alter table public.show_episodes enable row level security;
drop policy if exists "episodes public read" on public.show_episodes;
create policy "episodes public read" on public.show_episodes for select using (true);
drop policy if exists "episodes staff write" on public.show_episodes;
create policy "episodes staff write" on public.show_episodes for all to authenticated
  using (public.my_rank() in ('owner', 'admin')) with check (public.my_rank() in ('owner', 'admin'));
grant select on public.show_episodes to anon, authenticated;
grant insert, update, delete on public.show_episodes to authenticated;

-- ------------------------------------------------- casino (bet XP)
-- Outcomes are server-authoritative so XP can't be faked. Slots roll on the
-- server; blackjack keeps the deck + hole card server-side (bj_rounds has no
-- RLS policies, so only these SECURITY DEFINER functions can read it).
create or replace function public.hub_slots(p_bet int)
returns table(r1 int, r2 int, r3 int, payout int, xp int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare strip int[] := array[0,0,0,0,0,0, 1,1,1,1,1,1, 2,2,2,2,2, 3,3,3,3, 4,4,4, 5,5];
  n int := 26; v_xp int; a int; b int; c int; mult int := 0; cher int;
begin
  if p_bet is null or p_bet < 10 then raise exception 'Minimum bet is 10 XP'; end if;
  if p_bet > 1000000 then raise exception 'Max bet is 1,000,000 XP'; end if;
  select profiles.xp into v_xp from public.profiles where id = auth.uid();
  if v_xp is null then raise exception 'Not signed in'; end if;
  if p_bet > v_xp then raise exception 'Not enough XP'; end if;
  a := strip[1 + floor(random()*n)::int]; b := strip[1 + floor(random()*n)::int]; c := strip[1 + floor(random()*n)::int];
  if a = b and b = c then mult := case a when 5 then 40 when 4 then 20 when 3 then 10 when 2 then 6 else 4 end;
  else cher := (case when a=0 then 1 else 0 end)+(case when b=0 then 1 else 0 end)+(case when c=0 then 1 else 0 end);
       mult := case cher when 2 then 2 when 1 then 1 else 0 end; end if;
  update public.profiles set xp = xp - p_bet + p_bet*mult where id = auth.uid() returning xp into v_xp;
  return query select a, b, c, p_bet*mult, v_xp;
end $$;
grant execute on function public.hub_slots(int) to authenticated;

create table if not exists public.bj_rounds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  deck int[] not null, player int[] not null, dealer int[] not null,
  bet int not null, state text not null default 'player', result text,
  created_at timestamptz not null default now()
);
alter table public.bj_rounds enable row level security;  -- no policies: funcs only

create or replace function public.bj_value(cards int[]) returns int language plpgsql immutable as $$
declare c int; r int; total int := 0; aces int := 0;
begin
  if cards is null then return 0; end if;
  foreach c in array cards loop r := (c % 13) + 1;
    if r = 1 then aces := aces + 1; total := total + 11;
    elsif r >= 10 then total := total + 10; else total := total + r; end if; end loop;
  while total > 21 and aces > 0 loop total := total - 10; aces := aces - 1; end loop;
  return total;
end $$;

create or replace function public.bj_view(r public.bj_rounds) returns jsonb language plpgsql stable as $$
declare dealer_shown int[];
begin
  if r.state = 'done' then dealer_shown := r.dealer; else dealer_shown := array[r.dealer[1]]; end if;
  return jsonb_build_object('player', to_jsonb(r.player), 'playerValue', public.bj_value(r.player),
    'dealer', to_jsonb(dealer_shown), 'dealerValue', public.bj_value(dealer_shown),
    'dealerHole', (r.state <> 'done'), 'state', r.state, 'result', r.result, 'bet', r.bet);
end $$;

create or replace function public.hub_bj_deal(p_bet int) returns jsonb
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare deck0 int[]; r public.bj_rounds; v_xp int; pv int; dv int;
begin
  if p_bet is null or p_bet < 10 then raise exception 'Minimum bet is 10 XP'; end if;
  if p_bet > 1000000 then raise exception 'Max bet is 1,000,000 XP'; end if;
  select profiles.xp into v_xp from public.profiles where id = auth.uid();
  if v_xp is null then raise exception 'Not signed in'; end if;
  if p_bet > v_xp then raise exception 'Not enough XP'; end if;
  if exists (select 1 from public.bj_rounds where user_id = auth.uid() and state = 'player') then
    raise exception 'Finish your current hand first'; end if;
  deck0 := (select array_agg(g order by random()) from generate_series(0, 51) g);
  update public.profiles set xp = xp - p_bet where id = auth.uid() returning xp into v_xp;
  r.user_id := auth.uid(); r.player := array[deck0[1], deck0[3]]; r.dealer := array[deck0[2], deck0[4]];
  r.deck := deck0[5:cardinality(deck0)]; r.bet := p_bet; r.state := 'player'; r.result := null;
  pv := bj_value(r.player); dv := bj_value(r.dealer);
  if pv = 21 or dv = 21 then r.state := 'done';
    if pv = 21 and dv = 21 then r.result := 'push'; update public.profiles set xp = xp + p_bet where id = auth.uid() returning xp into v_xp;
    elsif pv = 21 then r.result := 'blackjack'; update public.profiles set xp = xp + (p_bet*5)/2 where id = auth.uid() returning xp into v_xp;
    else r.result := 'lose'; end if; end if;
  insert into public.bj_rounds (user_id, deck, player, dealer, bet, state, result, created_at)
    values (r.user_id, r.deck, r.player, r.dealer, r.bet, r.state, r.result, now())
    on conflict (user_id) do update set deck=excluded.deck, player=excluded.player, dealer=excluded.dealer,
      bet=excluded.bet, state=excluded.state, result=excluded.result, created_at=now();
  return public.bj_view(r) || jsonb_build_object('xp', v_xp);
end $$;

create or replace function public.hub_bj_hit() returns jsonb
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare r public.bj_rounds; v_xp int; pv int;
begin
  select * into r from public.bj_rounds where user_id = auth.uid() and state = 'player';
  if r.user_id is null then raise exception 'No hand in progress'; end if;
  r.player := r.player || r.deck[1]; r.deck := r.deck[2:cardinality(r.deck)];
  pv := bj_value(r.player);
  if pv > 21 then r.state := 'done'; r.result := 'bust'; end if;
  update public.bj_rounds set player=r.player, deck=r.deck, state=r.state, result=r.result where user_id = auth.uid();
  select profiles.xp into v_xp from public.profiles where id = auth.uid();
  return public.bj_view(r) || jsonb_build_object('xp', v_xp);
end $$;

create or replace function public.hub_bj_stand() returns jsonb
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare r public.bj_rounds; v_xp int; pv int; dv int;
begin
  select * into r from public.bj_rounds where user_id = auth.uid() and state = 'player';
  if r.user_id is null then raise exception 'No hand in progress'; end if;
  while bj_value(r.dealer) < 17 loop r.dealer := r.dealer || r.deck[1]; r.deck := r.deck[2:cardinality(r.deck)]; end loop;
  pv := bj_value(r.player); dv := bj_value(r.dealer);
  if dv > 21 or pv > dv then r.result := 'win'; elsif pv = dv then r.result := 'push'; else r.result := 'lose'; end if;
  r.state := 'done';
  if r.result = 'win' then update public.profiles set xp = xp + r.bet*2 where id = auth.uid() returning xp into v_xp;
  elsif r.result = 'push' then update public.profiles set xp = xp + r.bet where id = auth.uid() returning xp into v_xp;
  else select profiles.xp into v_xp from public.profiles where id = auth.uid(); end if;
  update public.bj_rounds set dealer=r.dealer, deck=r.deck, state=r.state, result=r.result where user_id = auth.uid();
  return public.bj_view(r) || jsonb_build_object('xp', v_xp);
end $$;
grant execute on function public.hub_bj_deal(int), public.hub_bj_hit(), public.hub_bj_stand() to authenticated;

create or replace function public.hub_bj_current() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.bj_rounds; v_xp int;
begin
  select * into r from public.bj_rounds where user_id = auth.uid() and state = 'player';
  select profiles.xp into v_xp from public.profiles where id = auth.uid();
  if r.user_id is null then return jsonb_build_object('state', 'none', 'xp', v_xp); end if;
  return public.bj_view(r) || jsonb_build_object('xp', v_xp);
end $$;
grant execute on function public.hub_bj_current() to authenticated;

-- ------------------------------------------------- casino: CS:GO-style crates
-- Pay XP to open a crate, get a weighted-random item (owner/admin curate the
-- contents). The roll is server-side (hub_open_crate) so it can't be cheated;
-- inventory rows are inserted only by that function.
create table if not exists public.crates (
  id uuid primary key default gen_random_uuid(),
  name text not null, image_url text, price int not null default 100 check (price >= 0),
  sort int not null default 0, created_at timestamptz not null default now()
);
create table if not exists public.crate_items (
  id uuid primary key default gen_random_uuid(),
  crate_id uuid not null references public.crates(id) on delete cascade,
  name text not null, image_url text, rarity text not null default 'common',
  weight int not null default 100 check (weight > 0), created_at timestamptz not null default now()
);
create table if not exists public.crate_inventory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid, crate_id uuid, item_name text, item_image text, rarity text,
  obtained_at timestamptz not null default now()
);
create index if not exists crate_items_crate on public.crate_items (crate_id);
create index if not exists crate_inventory_user on public.crate_inventory (user_id, obtained_at desc);
alter table public.crates enable row level security;
alter table public.crate_items enable row level security;
alter table public.crate_inventory enable row level security;
drop policy if exists "crates public read" on public.crates;
create policy "crates public read" on public.crates for select using (true);
drop policy if exists "crates staff write" on public.crates;
create policy "crates staff write" on public.crates for all to authenticated
  using (public.my_rank() in ('owner','admin')) with check (public.my_rank() in ('owner','admin'));
drop policy if exists "crate items public read" on public.crate_items;
create policy "crate items public read" on public.crate_items for select using (true);
drop policy if exists "crate items staff write" on public.crate_items;
create policy "crate items staff write" on public.crate_items for all to authenticated
  using (public.my_rank() in ('owner','admin')) with check (public.my_rank() in ('owner','admin'));
drop policy if exists "own inventory" on public.crate_inventory;
create policy "own inventory" on public.crate_inventory for select to authenticated using (user_id = auth.uid());
grant select on public.crates, public.crate_items to anon, authenticated;
grant insert, update, delete on public.crates, public.crate_items to authenticated;
grant select on public.crate_inventory to authenticated;

create or replace function public.hub_open_crate(p_crate uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_price int; v_xp int; v_total int; v_roll int; v_acc int := 0; it public.crate_items; chosen public.crate_items;
begin
  select price into v_price from public.crates where id = p_crate;
  if v_price is null then raise exception 'No such crate'; end if;
  select xp into v_xp from public.profiles where id = auth.uid();
  if v_xp is null then raise exception 'Not signed in'; end if;
  if v_xp < v_price then raise exception 'Not enough XP'; end if;
  select coalesce(sum(weight), 0) into v_total from public.crate_items where crate_id = p_crate;
  if v_total <= 0 then raise exception 'This crate is empty'; end if;
  update public.profiles set xp = xp - v_price where id = auth.uid() returning xp into v_xp;
  v_roll := floor(random() * v_total)::int;
  for it in select * from public.crate_items where crate_id = p_crate order by id loop
    chosen := it; v_acc := v_acc + it.weight;
    if v_roll < v_acc then exit; end if;
  end loop;
  insert into public.crate_inventory (user_id, item_id, crate_id, item_name, item_image, rarity)
    values (auth.uid(), chosen.id, p_crate, chosen.name, chosen.image_url, chosen.rarity);
  return jsonb_build_object('item', jsonb_build_object('id', chosen.id, 'name', chosen.name,
    'image', chosen.image_url, 'rarity', chosen.rarity), 'xp', v_xp);
end $$;
grant execute on function public.hub_open_crate(uuid) to authenticated;

insert into public.crates (name, price, sort)
select 'Mystery Crate', 100, 0 where not exists (select 1 from public.crates);

-- ------------------------------------------------- casino: the Selling Hall (market)
-- Players list crate items for XP; others buy them. Items are escrowed in the
-- listing while for sale. All moves go through SECURITY DEFINER RPCs (XP and
-- ownership can't be faked); market_listings has public read, no direct write.
create table if not exists public.market_listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references auth.users(id) on delete cascade,
  seller_name text, item_id uuid, item_name text, item_image text, rarity text,
  price int not null check (price >= 1 and price <= 1000000000),
  created_at timestamptz not null default now()
);
create index if not exists market_listings_recent on public.market_listings (created_at desc);
alter table public.market_listings enable row level security;
drop policy if exists "market public read" on public.market_listings;
create policy "market public read" on public.market_listings for select using (true);
grant select on public.market_listings to anon, authenticated;

create or replace function public.hub_market_list(p_inv uuid, p_price int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare inv public.crate_inventory; v_name text; v_listing uuid;
begin
  if p_price is null or p_price < 1 then raise exception 'Set a price of at least 1 XP'; end if;
  if p_price > 1000000000 then raise exception 'Price is too high'; end if;
  select * into inv from public.crate_inventory where id = p_inv and user_id = auth.uid();
  if inv.id is null then raise exception 'Item not found in your inventory'; end if;
  select username into v_name from public.profiles where id = auth.uid();
  insert into public.market_listings (seller_id, seller_name, item_id, item_name, item_image, rarity, price)
    values (auth.uid(), v_name, inv.item_id, inv.item_name, inv.item_image, inv.rarity, p_price) returning id into v_listing;
  delete from public.crate_inventory where id = p_inv;
  return jsonb_build_object('listing', v_listing);
end $$;

create or replace function public.hub_market_cancel(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lst public.market_listings;
begin
  delete from public.market_listings where id = p_listing and seller_id = auth.uid() returning * into lst;
  if lst.id is null then raise exception 'That is not your listing'; end if;
  insert into public.crate_inventory (user_id, item_id, item_name, item_image, rarity)
    values (auth.uid(), lst.item_id, lst.item_name, lst.item_image, lst.rarity);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.hub_market_buy(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_price int; v_seller uuid; v_xp int; lst public.market_listings;
begin
  select price, seller_id into v_price, v_seller from public.market_listings where id = p_listing;
  if v_price is null then raise exception 'That listing is no longer available'; end if;
  if v_seller = auth.uid() then raise exception 'That is your own listing'; end if;
  select xp into v_xp from public.profiles where id = auth.uid();
  if v_xp is null then raise exception 'Not signed in'; end if;
  if v_xp < v_price then raise exception 'Not enough XP'; end if;
  delete from public.market_listings where id = p_listing returning * into lst;
  if lst.id is null then raise exception 'That listing was just bought by someone else'; end if;
  update public.profiles set xp = xp - lst.price where id = auth.uid() returning xp into v_xp;
  update public.profiles set xp = xp + lst.price where id = lst.seller_id;
  insert into public.crate_inventory (user_id, item_id, item_name, item_image, rarity)
    values (auth.uid(), lst.item_id, lst.item_name, lst.item_image, lst.rarity);
  return jsonb_build_object('item', jsonb_build_object('name', lst.item_name, 'image', lst.item_image, 'rarity', lst.rarity),
    'price', lst.price, 'xp', v_xp);
end $$;
grant execute on function public.hub_market_list(uuid, int), public.hub_market_cancel(uuid), public.hub_market_buy(uuid) to authenticated;

-- =====================================================================
-- Points update: XP for every play, everyone on the board, owner edits
-- ---------------------------------------------------------------------
-- 1) Replaying a game earns XP. hub_award_variety already gives a one-per-
--    day-per-game bonus; this adds a flat bonus for EVERY play (replays
--    included), rate-limited to once every 20s so it can't be farmed by
--    opening and closing instantly.
alter table public.profiles add column if not exists last_play_award timestamptz;

create or replace function public.hub_award_play(p_game_key text)
returns table(awarded boolean, xp int, weekly_xp int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare did boolean := false; last_at timestamptz; gain int := 15;
begin
  if auth.uid() is null then return query select false, 0, 0; return; end if;
  select last_play_award into last_at from public.profiles where id = auth.uid();
  if last_at is null or now() - last_at >= interval '20 seconds' then
    perform public.hub_add_xp(gain);
    update public.profiles set last_play_award = now() where id = auth.uid();
    did := true;
  end if;
  return query select did, p.xp, p.weekly_xp from public.profiles p where p.id = auth.uid();
end; $$;
revoke execute on function public.hub_award_play(text) from public, anon;
grant  execute on function public.hub_award_play(text) to authenticated;

-- 2) Every account shows on every tab, even with zero in that column, so a
--    brand-new player still appears (sorted to the bottom). Drop the >0 filters.
drop view if exists public.hub_board_alltime;  drop view if exists public.hub_board_diamonds;
drop view if exists public.hub_board_epic;      drop view if exists public.hub_board_weekly;
create view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, pfp, xp as score from public.profiles order by xp desc, username limit 500;
create view public.hub_board_diamonds with (security_invoker = true) as
  select username, rank, pfp, diamonds as score from public.profiles order by diamonds desc, username limit 500;
create view public.hub_board_epic with (security_invoker = true) as
  select username, rank, pfp, epic_points as score from public.profiles order by epic_points desc, username limit 500;
create view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, pfp, weekly_xp as score from public.profiles
  where week_key = public.hub_week_key() order by weekly_xp desc, username limit 500;
grant select on public.hub_board_alltime, public.hub_board_diamonds,
  public.hub_board_epic, public.hub_board_weekly to anon, authenticated;

-- 3) The Owner can set any player's XP, Diamonds and Epic Points by hand.
--    Column grants only allow username/rank to be updated directly, so this
--    goes through a SECURITY DEFINER function gated on the owner rank.
create or replace function public.hub_set_points(
  p_username text, p_xp int, p_diamonds int, p_epic bigint)
returns table(username text, xp int, diamonds int, epic_points bigint)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare wk int := public.hub_week_key();
begin
  if public.my_rank() is distinct from 'owner' then
    raise exception 'Only the Owner can edit points';
  end if;
  update public.profiles
     set xp = greatest(0, coalesce(p_xp, xp)),
         weekly_xp = greatest(0, (case when week_key = wk then weekly_xp else 0 end)
                     + (greatest(0, coalesce(p_xp, xp)) - xp)),
         week_key = wk,
         diamonds = greatest(0, coalesce(p_diamonds, diamonds)),
         epic_points = greatest(0, coalesce(p_epic, epic_points))
   where lower(username) = lower(p_username);
  if not found then raise exception 'No player called %', p_username; end if;
  return query select p.username, p.xp, p.diamonds, p.epic_points
    from public.profiles p where lower(p.username) = lower(p_username);
end; $$;
revoke execute on function public.hub_set_points(text, int, int, bigint) from public, anon;
grant  execute on function public.hub_set_points(text, int, int, bigint) to authenticated;

-- =====================================================================
-- Slots reworked to 5 Awesome-Face symbols (classic is the "cherry" @ idx 0;
-- fire is the jackpot @ idx 4). Weighted strip, same payout shape as before.
-- =====================================================================
create or replace function public.hub_slots(p_bet int)
returns table(r1 int, r2 int, r3 int, payout int, xp int)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare strip int[] := array[0,0,0,0,0,0, 1,1,1,1,1, 2,2,2,2, 3,3,3, 4,4];
  n int := 20; v_xp int; a int; b int; c int; mult int := 0; cher int;
begin
  if p_bet is null or p_bet < 10 then raise exception 'Minimum bet is 10 XP'; end if;
  if p_bet > 1000000 then raise exception 'Max bet is 1,000,000 XP'; end if;
  select profiles.xp into v_xp from public.profiles where id = auth.uid();
  if v_xp is null then raise exception 'Not signed in'; end if;
  if p_bet > v_xp then raise exception 'Not enough XP'; end if;
  a := strip[1 + floor(random()*n)::int]; b := strip[1 + floor(random()*n)::int]; c := strip[1 + floor(random()*n)::int];
  if a = b and b = c then mult := case a when 4 then 40 when 3 then 20 when 2 then 10 when 1 then 6 else 4 end;
  else cher := (case when a=0 then 1 else 0 end)+(case when b=0 then 1 else 0 end)+(case when c=0 then 1 else 0 end);
       mult := case cher when 2 then 2 when 1 then 1 else 0 end; end if;
  update public.profiles set xp = xp - p_bet + p_bet*mult where id = auth.uid() returning xp into v_xp;
  return query select a, b, c, p_bet*mult, v_xp;
end $$;

-- =====================================================================
-- Multiplayer: matches lobby, players, Realtime, chess + blackjack battle
-- royale. Server holds the XP pot (escrow); blackjack deck is server-only.
-- Clients subscribe to matches + match_players via Supabase Realtime.
-- (Applied as migration multiplayer_matches_chess_blackjack_br.)
-- =====================================================================
create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  game text not null check (game in ('chess','blackjack')),
  status text not null default 'open' check (status in ('open','active','done','cancelled')),
  bet int not null check (bet >= 10), pot int not null default 0,
  host_id uuid not null references auth.users(id) on delete cascade, host_name text not null,
  max_players int not null default 2, turn_id uuid, turn_seat int,
  state jsonb not null default '{}'::jsonb, winner_id uuid, winner_name text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
alter table public.matches enable row level security;
drop policy if exists matches_read on public.matches;
create policy matches_read on public.matches for select to anon, authenticated using (true);
alter table public.matches replica identity full;
create table if not exists public.match_players (
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, seat int not null, hand int[] not null default '{}', total int not null default 0,
  pstatus text not null default 'playing', joined_at timestamptz not null default now(),
  primary key (match_id, user_id));
alter table public.match_players enable row level security;
drop policy if exists mp_read on public.match_players;
create policy mp_read on public.match_players for select to anon, authenticated using (true);
alter table public.match_players replica identity full;
create table if not exists public.bj_games (
  match_id uuid primary key references public.matches(id) on delete cascade, deck int[] not null);
alter table public.bj_games enable row level security;   -- RPC-only, no policies
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='matches')
    then alter publication supabase_realtime add table public.matches; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='match_players')
    then alter publication supabase_realtime add table public.match_players; end if;
end $$;
-- Full function bodies (hub_match_create/join/cancel/leave, hub_chess_move/resign,
-- hub_bj_start/hit/stand/advance/settle) are in migration
-- multiplayer_matches_chess_blackjack_br; see Supabase migration history.

-- =====================================================================
-- Splash widgets: rarest owned items (with owners), and a stock ticker.
-- Stocks are display-only (no trading); prices drift server-side over time.
-- Epic Entertainment LLC (EELLC) is "blocked" and very unstable.
-- =====================================================================
create or replace function public.hub_top_items(p_limit int default 6)
returns table(item_name text, item_image text, rarity text, owner text, pfp text, obtained_at timestamptz)
language sql security definer set search_path=public stable as $$
  select ci.item_name, ci.item_image, ci.rarity, p.username, p.pfp, ci.obtained_at
  from public.crate_inventory ci join public.profiles p on p.id = ci.user_id
  order by coalesce(array_position(
      array['common','uncommon','rare','epic','legendary','mythic','ancient','divine','celestial','godly','epoc'],
      ci.rarity), 0) desc, ci.obtained_at desc
  limit greatest(1, least(20, coalesce(p_limit, 6)));
$$;
grant execute on function public.hub_top_items(int) to anon, authenticated;

create table if not exists public.stocks (
  symbol text primary key, name text not null, price numeric not null, prev_price numeric not null,
  volatility numeric not null default 0.03, blocked boolean not null default false,
  note text, updated_at timestamptz not null default now());
alter table public.stocks enable row level security;
drop policy if exists stocks_read on public.stocks;
create policy stocks_read on public.stocks for select to anon, authenticated using (true);
insert into public.stocks(symbol,name,price,prev_price,volatility,blocked,note) values
 ('EELLC','Epic Entertainment LLC', 420, 420, 0.33, true, 'May be unstable due to it being blocked'),
 ('TACO','Tacocraft Foods', 88, 88, 0.06, false, null),
 ('ALCH','Alchemo Labs', 152, 152, 0.11, false, null),
 ('TREE','God of Tree Timber', 61, 61, 0.05, false, null),
 ('PHYS','Physick Dynamics', 204, 204, 0.09, false, null),
 ('NAVL','Navality Shipping', 73, 73, 0.07, false, null),
 ('BREAD','Bread Demon Bakeries', 13, 13, 0.18, false, 'Possessed'),
 ('DIAM','Diamond Hands Inc', 666, 666, 0.14, false, null)
on conflict (symbol) do nothing;
-- hub_stocks(): lazily drifts each price (min 9s between ticks) and returns the market.
-- Full body in migration splash_top_items_and_stocks_ticker.

-- Players can trash (delete) items in their OWN inventory, and only their own.
drop policy if exists "trash own inventory" on public.crate_inventory;
create policy "trash own inventory" on public.crate_inventory
  for delete to authenticated using (user_id = auth.uid());

-- =====================================================================
-- Hidden accounts: a profile with hidden=true is excluded from all public
-- rankings (leaderboards, top players, rarest-loot showcase). The owner is
-- hidden so their own stats don't count. (Their own profile still shows
-- their stats to themselves; only the public boards exclude them.)
-- =====================================================================
alter table public.profiles add column if not exists hidden boolean not null default false;
update public.profiles set hidden = true where rank = 'owner';

drop view if exists public.hub_board_alltime;  drop view if exists public.hub_board_diamonds;
drop view if exists public.hub_board_epic;      drop view if exists public.hub_board_weekly;
create view public.hub_board_alltime with (security_invoker = true) as
  select username, rank, pfp, xp as score from public.profiles where not hidden order by xp desc, username limit 500;
create view public.hub_board_diamonds with (security_invoker = true) as
  select username, rank, pfp, diamonds as score from public.profiles where not hidden order by diamonds desc, username limit 500;
create view public.hub_board_epic with (security_invoker = true) as
  select username, rank, pfp, epic_points as score from public.profiles where not hidden order by epic_points desc, username limit 500;
create view public.hub_board_weekly with (security_invoker = true) as
  select username, rank, pfp, weekly_xp as score from public.profiles
  where not hidden and week_key = public.hub_week_key() order by weekly_xp desc, username limit 500;
grant select on public.hub_board_alltime, public.hub_board_diamonds,
  public.hub_board_epic, public.hub_board_weekly to anon, authenticated;
-- hub_top_items also filters out items owned by hidden profiles (where not p.hidden).

-- ------------------------------------------------------------------- videos
-- Simple video section: staff add MP4 links, everyone can watch.
create table if not exists public.hub_videos (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(title) between 1 and 80),
  url        text not null check (url ~ '^https?://'),
  added_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.hub_videos enable row level security;
drop policy if exists "videos are public" on public.hub_videos;
create policy "videos are public" on public.hub_videos for select using (true);
drop policy if exists "staff add videos" on public.hub_videos;
create policy "staff add videos" on public.hub_videos
  for insert to authenticated with check (public.my_rank() in ('owner', 'admin'));
drop policy if exists "staff remove videos" on public.hub_videos;
create policy "staff remove videos" on public.hub_videos
  for delete to authenticated using (public.my_rank() in ('owner', 'admin'));
grant select on public.hub_videos to anon, authenticated;
grant insert, delete on public.hub_videos to authenticated;
