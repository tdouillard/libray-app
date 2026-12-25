-- Library data model, in schema `library` of the shared Supabase project (PLAN.md phase 6, "project A").
-- Fresh install: the data of the old libray-app project arrives through infra/scripts/migrate-library.js, not through
-- `alter table ... set schema` (it comes from a different project).
-- Needs the platform schema first (infra: supabase/ciam.sql, shared.sql): sign-in, profiles, avatars and account deletion
-- live there, and access comes from the token claim `app_access` (public.has_app / public.app_role).
-- Every row belongs to the user who created it; Row Level Security restricts access to the owner, and only to users
-- who have the `library` app. Safe to run several times.

do $$
begin
  if to_regprocedure('public.has_app(text)') is null or to_regprocedure('public.app_role(text)') is null then
    raise exception 'apply the platform schema first (infra supabase/ciam.sql): public.has_app(text) does not exist';
  end if;
end $$;

create schema if not exists library;

create table if not exists library.books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  isbn text not null default '',
  title text not null,
  author text not null default '',
  year integer not null default 0,
  status text not null default 'owned' check (status in ('owned', 'wishlist', 'reading', 'borrowed')),
  description text not null default '',
  tags text[] not null default '{}',
  cover text not null default '',
  rating numeric not null default 0,
  kind text not null default 'Book' check (kind in ('Book', 'BD', 'Manga')),
  writer text not null default '',
  artist text not null default '',
  volume text not null default '',
  publisher text not null default '',
  editor_collection text not null default '',
  original_title text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists books_user_idx on library.books (user_id);

create table if not exists library.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  description text not null default '',
  accent text not null default '',
  type text not null default 'Default' check (type in ('Default', 'Series', 'Author', 'Theme', 'Wishlist')),
  created_at timestamptz not null default now()
);
create index if not exists collections_user_idx on library.collections (user_id);

create table if not exists library.collection_books (
  collection_id uuid not null references library.collections (id) on delete cascade,
  book_id uuid not null references library.books (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  primary key (collection_id, book_id)
);
create index if not exists collection_books_book_idx on library.collection_books (book_id);

-- Administrator of this app: the token says so (app_access.library = 'admin'). There is no admins table any more:
-- roles are managed in the platform access admin.
create or replace function library.is_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(public.app_role('library') = 'admin', false)
$$;

-- Why a scanned ISBN could not be identified. Any user writes their own failures, only admins read or purge them.
create table if not exists library.scan_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  user_email text not null default '',
  isbn text not null,
  kind text not null default 'Book',
  reason text not null check (reason in ('not-found', 'error', 'invalid')),
  trace jsonb not null default '[]'::jsonb,
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists scan_logs_created_idx on library.scan_logs (created_at desc);

-- How long each step of a shelf photo scan takes, so that the slow steps show on live use. Durations, counts and fixed
-- labels only (details.spans and details.marks): no title, no text read on a spine, no picture, no query, no ISBN.
create table if not exists library.scan_timings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('photo', 'lookup')),
  outcome text not null check (outcome in ('done', 'stopped', 'failed')),
  engine text check (engine in ('ai', 'models', 'tesseract')),
  photos integer not null default 0 check (photos >= 0),
  spines integer not null default 0 check (spines >= 0),
  books integer not null default 0 check (books >= 0),
  queued_ms integer check (queued_ms >= 0),
  prepare_ms integer check (prepare_ms >= 0),
  read_ms integer check (read_ms >= 0),
  search_ms integer check (search_ms >= 0),
  total_ms integer not null check (total_ms >= 0),
  details jsonb not null default '{}'::jsonb check (pg_column_size(details) < 16384),
  app_version text not null default '',
  user_agent text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists scan_timings_created_idx on library.scan_timings (created_at desc);
comment on table library.scan_timings is 'How long each step of a shelf photo takes. Durations, counts and fixed labels only: never a title, a text read on a spine or a picture.';

-- Shared library: a read-only link anyone can open with an unguessable token (244 random bits).
-- One link per user. The owner manages it with the functions below; anonymous visitors can only call shared_library().
create table if not exists library.library_shares (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);

alter table library.books enable row level security;
alter table library.collections enable row level security;
alter table library.collection_books enable row level security;
alter table library.scan_logs enable row level security;
alter table library.scan_timings enable row level security;
alter table library.library_shares enable row level security;

drop policy if exists "books: owner" on library.books;
drop policy if exists "collections: owner" on library.collections;
drop policy if exists "collection_books: owner" on library.collection_books;
drop policy if exists "scan_logs: insert own" on library.scan_logs;
drop policy if exists "scan_logs: admin read" on library.scan_logs;
drop policy if exists "scan_logs: admin delete" on library.scan_logs;
drop policy if exists "scan_timings: insert own" on library.scan_timings;
drop policy if exists "scan_timings: admin read" on library.scan_timings;
drop policy if exists "scan_timings: admin delete" on library.scan_timings;
drop policy if exists "library_shares: owner" on library.library_shares;

create policy "books: owner" on library.books for all to authenticated
  using (public.has_app('library') and user_id = (select auth.uid()))
  with check (public.has_app('library') and user_id = (select auth.uid()));
create policy "collections: owner" on library.collections for all to authenticated
  using (public.has_app('library') and user_id = (select auth.uid()))
  with check (public.has_app('library') and user_id = (select auth.uid()));
-- A link is only allowed between a collection and a book that both belong to the caller.
create policy "collection_books: owner" on library.collection_books for all to authenticated
  using (public.has_app('library') and user_id = (select auth.uid()))
  with check (
    public.has_app('library')
    and user_id = (select auth.uid())
    and exists (select 1 from library.collections c where c.id = collection_id and c.user_id = (select auth.uid()))
    and exists (select 1 from library.books b where b.id = book_id and b.user_id = (select auth.uid()))
  );
create policy "scan_logs: insert own" on library.scan_logs for insert to authenticated
  with check (public.has_app('library') and user_id = (select auth.uid()));
create policy "scan_logs: admin read" on library.scan_logs for select to authenticated
  using (public.has_app('library') and (select library.is_admin()));
create policy "scan_logs: admin delete" on library.scan_logs for delete to authenticated
  using (public.has_app('library') and (select library.is_admin()));
create policy "scan_timings: insert own" on library.scan_timings for insert to authenticated
  with check (public.has_app('library') and user_id = (select auth.uid()));
create policy "scan_timings: admin read" on library.scan_timings for select to authenticated
  using (public.has_app('library') and (select library.is_admin()));
create policy "scan_timings: admin delete" on library.scan_timings for delete to authenticated
  using (public.has_app('library') and (select library.is_admin()));
create policy "library_shares: owner" on library.library_shares for all to authenticated
  using (public.has_app('library') and user_id = (select auth.uid()))
  with check (public.has_app('library') and user_id = (select auth.uid()));

-- Creates the caller's link, or keeps the current one. regenerate = true breaks the old link at once.
create or replace function library.set_library_share(regenerate boolean default false)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  fresh text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  result text;
begin
  if uid is null then raise exception 'not_signed_in'; end if;
  if not public.has_app('library') then raise exception 'no_access'; end if;
  insert into library.library_shares as s (user_id, token) values (uid, fresh)
  on conflict (user_id) do update set token = case when regenerate then excluded.token else s.token end
  returning s.token into result;
  return result;
end $$;

-- Everything a visitor sees: the owner's username and every book (wishlist included).
-- Only title, author, ISBN, kind, volume and status are returned: no rating, notes, cover, description or tags.
-- An unknown or disabled token returns null. Anonymous callers may use it: share links need no account.
-- The owner's name is the username kept in the auth metadata (migrated accounts), else the shared profile name.
create or replace function library.shared_library(share_token text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'owner', coalesce(nullif(u.raw_user_meta_data ->> 'username', ''), nullif(p.name, ''), ''),
    'books', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', b.title, 'author', b.author, 'isbn', b.isbn,
               'kind', b.kind, 'volume', b.volume, 'status', b.status)
             order by b.author, b.title)
      from library.books b where b.user_id = s.user_id), '[]'::jsonb))
  from library.library_shares s
  join auth.users u on u.id = s.user_id
  left join public.profiles p on p.id = s.user_id
  where s.token = share_token
$$;

-- Bookstore fallback for ISBNs that no open catalogue knows yet (recent BD / small publishers).
-- leslibraires.fr sends no CORS headers, so the page is fetched here (extension `http`) and parsed in the browser
-- (frontend/src/services/bookstore.ts). Pages are cached: a found page for good, a miss for 7 days, so the site is hit
-- at most once per ISBN and week. Errors (timeouts, 5xx) are not cached. Only signed-in library users may call it.
create extension if not exists http with schema extensions;

create table if not exists library.bookstore_pages (
  isbn text primary key,
  html text,
  fetched_at timestamptz not null default now()
);
alter table library.bookstore_pages enable row level security;

create or replace function library.bookstore_page(isbn text)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  clean text := regexp_replace(coalesce(isbn, ''), '[^0-9]', '', 'g');
  cached library.bookstore_pages%rowtype;
  response extensions.http_response;
  body text;
begin
  if (select auth.uid()) is null or not public.has_app('library') then raise exception 'no_access'; end if;
  if clean !~ '^97[89][0-9]{10}$' then return null; end if;

  select * into cached from library.bookstore_pages p where p.isbn = clean;
  if found and (cached.html is not null or cached.fetched_at > now() - interval '7 days') then
    return cached.html;
  end if;

  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '6');
    response := extensions.http((
      'GET',
      'https://www.leslibraires.fr/recherche/?q=' || clean,
      array[extensions.http_header('User-Agent', 'Mozilla/5.0 (compatible; libray-app ISBN lookup)')],
      null,
      null
    )::extensions.http_request);
  exception when others then
    return null;
  end;
  if response.status <> 200 then return null; end if;

  -- A search with no match stays on the result list; a match redirects to the product page.
  body := case when position('product-details__title' in response.content) > 0 then response.content end;
  insert into library.bookstore_pages as p (isbn, html, fetched_at) values (clean, body, now())
  on conflict on constraint bookstore_pages_pkey do update set html = excluded.html, fetched_at = excluded.fetched_at;
  return body;
end $$;

-- Shelf photos read by Claude with the shared key (Edge Function supabase/functions/library-read-shelf).
-- One row per user and day (UTC): the photos sent that day. Only claim_ai_photo() writes it; nobody reads the table
-- directly (RLS on, no policies). The limits are the constants at the top of the function.
create table if not exists library.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  photos integer not null default 0,
  primary key (user_id, day)
);
alter table library.ai_usage enable row level security;

-- Counts one photo for the caller and returns how many are left today. Raises 'no_access' for a caller without the
-- library app, and 'quota' when the caller or everybody together has used up the day.
-- The advisory lock serializes the claims, so two calls at the same time cannot both pass the total limit.
create or replace function library.claim_ai_photo()
returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  user_limit constant integer := 10;    -- photos per person and day
  total_limit constant integer := 100;  -- photos per day for all users together
  keep_days constant integer := 30;     -- the caller's older rows are deleted
  uid uuid := (select auth.uid());
  today date := (now() at time zone 'utc')::date;
  used integer;
begin
  if uid is null or not public.has_app('library') then raise exception 'no_access'; end if;

  delete from library.ai_usage u where u.user_id = uid and u.day < today - keep_days;

  -- Held until the end of the transaction.
  perform pg_advisory_xact_lock(hashtext('library.claim_ai_photo'));
  if (select coalesce(sum(u.photos), 0) from library.ai_usage u where u.day = today) >= total_limit then
    raise exception 'quota';
  end if;

  -- No row back means the caller's own limit is reached (the WHERE of the conflict update failed).
  insert into library.ai_usage as a (user_id, day, photos) values (uid, today, 1)
  on conflict (user_id, day) do update set photos = a.photos + 1 where a.photos < user_limit
  returning a.photos into used;
  if used is null then raise exception 'quota'; end if;
  return user_limit - used;
end $$;

-- Grants. Usage on the schema is open to anon only so that shared_library() can be called; anon gets no table.
revoke all on schema library from public;
grant usage on schema library to anon, authenticated;

revoke all on library.books, library.collections, library.collection_books, library.scan_logs, library.scan_timings, library.library_shares from anon;
grant select, insert, update, delete on library.books, library.collections, library.collection_books to authenticated;
grant select, insert, delete on library.scan_logs to authenticated;
grant select, insert, delete on library.scan_timings to authenticated;
grant select, delete on library.library_shares to authenticated;

revoke all on function library.is_admin() from public, anon;
grant execute on function library.is_admin() to authenticated;
revoke all on function library.set_library_share(boolean) from public, anon;
grant execute on function library.set_library_share(boolean) to authenticated;
revoke all on function library.shared_library(text) from public;
grant execute on function library.shared_library(text) to anon, authenticated;
revoke all on library.bookstore_pages from anon, authenticated;
revoke all on function library.bookstore_page(text) from public, anon;
grant execute on function library.bookstore_page(text) to authenticated;
revoke all on library.ai_usage from anon, authenticated;
revoke all on function library.claim_ai_photo() from public, anon;
grant execute on function library.claim_ai_photo() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Keep-alive for the OLD project B only. Project A (the shared project) is kept awake by the platform; this block is
-- harmless there (a one-row table in public). It stays so .github/workflows/keepalive.yml keeps working until
-- project B is deleted.
-- Keep-alive: free Supabase projects pause after 7 days without activity.
-- .github/workflows/keepalive.yml calls this every 2 days with the publishable key. It only updates one row.
create table if not exists public.keepalive (
  id int primary key default 1 check (id = 1),
  pinged_at timestamptz not null default now()
);
insert into public.keepalive (id) values (1) on conflict (id) do nothing;
alter table public.keepalive enable row level security;
revoke all on public.keepalive from anon, authenticated;

create or replace function public.keepalive() returns timestamptz
language sql volatile security definer set search_path = '' as $$
  update public.keepalive set pinged_at = now() where id = 1 returning pinged_at
$$;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
