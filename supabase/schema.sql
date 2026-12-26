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

-- Errors of the app, with what is needed to understand them (frontend/src/services/errorLogs.ts): the stack, the last
-- steps, and what the browser has. Any user writes their own errors, only admins read or purge them. Never a photo, a file
-- name, a URL query, a key, a token or an email: the app takes them out before sending.
create table if not exists library.error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source text not null check (char_length(source) <= 40),
  name text not null default '' check (char_length(name) <= 100),
  message text not null default '' check (char_length(message) <= 2000),
  stack text not null default '' check (char_length(stack) <= 8000),
  page text not null default '' check (char_length(page) <= 200),
  context jsonb not null default '{}'::jsonb check (pg_column_size(context) < 16384),
  app_version text not null default '' check (char_length(app_version) <= 40),
  user_agent text not null default '' check (char_length(user_agent) <= 300),
  occurred_at timestamptz not null default now(),   -- on the device: an error can wait there before it is sent
  created_at timestamptz not null default now()
);
create index if not exists error_logs_created_idx on library.error_logs (created_at desc);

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
alter table library.error_logs enable row level security;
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
drop policy if exists "error_logs: insert own" on library.error_logs;
drop policy if exists "error_logs: admin read" on library.error_logs;
drop policy if exists "error_logs: admin delete" on library.error_logs;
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
create policy "error_logs: insert own" on library.error_logs for insert to authenticated
  with check (public.has_app('library') and user_id = (select auth.uid()));
create policy "error_logs: admin read" on library.error_logs for select to authenticated
  using (public.has_app('library') and (select library.is_admin()));
create policy "error_logs: admin delete" on library.error_logs for delete to authenticated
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

-- BnF catalogue answers (SRU, the same request as bnfPage in frontend/src/services/shelfSearch.ts), kept for everybody:
-- a query asked once comes back at once the next time. The database fetches the answer itself, in the background, with
-- pg_net (asynchronous: no connection is held). Members can read a kept answer and ask for one, never write one.
-- Nothing identifies the user: a row is the public answer to the words read on a spine.
-- Never add schema `net` to the exposed schemas (PostgREST): its tables are writable by every role on the Supabase image,
-- so a member who could reach them could forge an answer for everybody. The functions below do nothing when pg_net's
-- tables are missing (no error).
create extension if not exists pg_net;

create table if not exists library.catalogue_pages (
  key text primary key,                                         -- sha256 of max_records and cql (catalogue_key)
  cql text not null check (char_length(cql) between 1 and 1500),
  max_records integer not null check (max_records between 1 and 200),
  body text,                                                    -- the SRU answer; null while the fetch is pending
  records integer check (records >= 0),                         -- numberOfRecords of the answer
  request_id bigint,                                            -- the pg_net request, while pending
  requested_at timestamptz not null default now(),
  fetched_at timestamptz
);
create index if not exists catalogue_pages_requested_idx on library.catalogue_pages (requested_at);
alter table library.catalogue_pages enable row level security;

-- Cache key: the page size and the query, so that two pages of different sizes never share an answer.
create or replace function library.catalogue_key(cql text, max_records integer) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(max_records::text || chr(10) || cql, 'UTF8')), 'hex')
$$;

-- encodeURIComponent for the query: letters, digits and -_.!~*'() stay, every other UTF-8 byte becomes %XX (uppercase).
create or replace function library.catalogue_encode(s text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(
    case when c ~ '^[A-Za-z0-9._!~*''()-]$' then c
      else (
        select string_agg('%' || upper(encode(substring(convert_to(c, 'UTF8') from b for 1), 'hex')), '' order by b)
        from generate_series(1, octet_length(convert_to(c, 'UTF8'))) b
      )
    end, '' order by n), '')
  from (select n, substr(s, n, 1) as c from generate_series(1, char_length(s)) n) chars
$$;

-- The records of a BnF answer, or null when it is not a usable answer: anything but status 200 with an SRU response,
-- no search diagnostic (a diagnostic inside one record, such as "erreur de traitement", does not fail the search),
-- under 1 MB, and a numberOfRecords of at most 9 digits (a longer one is refused, never cast). Never raises.
create or replace function library.catalogue_records(status integer, content text) returns integer
language sql immutable set search_path = '' as $$
  select case
    when status is distinct from 200 or content is null then null
    when octet_length(content) >= 1048576 then null
    when position('searchRetrieveResponse' in content) = 0 then null
    when regexp_replace(content, '<(?:[A-Za-z0-9]+:)?recordData>.*?</(?:[A-Za-z0-9]+:)?recordData>', '', 'g')
         ~ '<(?:[A-Za-z0-9]+:)?diagnostics[\s>]' then null
    else substring(content from '<(?:[A-Za-z0-9]+:)?numberOfRecords>\s*([0-9]{1,9})\s*<')::integer
  end
$$;

-- The kept answer of a query, or null: unknown, not yet fetched, or failed (a failed fetch is forgotten, so that it
-- can be asked again). Never waits and never starts a fetch (keep_catalogue_page does). Raises 'no_access' as bookstore_page.
-- Its own lookup of the answer; collect_catalogue_pages() stores the others.
create or replace function library.catalogue_page(cql text, max_records integer)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  keep_days constant integer := 30;     -- an answer is kept this long ...
  empty_days constant integer := 7;     -- ... an answer with no record only this long
  k text;
  page library.catalogue_pages%rowtype;
  reply record;
  n integer;
  ttl interval;
begin
  if (select auth.uid()) is null or not public.has_app('library') then raise exception 'no_access'; end if;
  if char_length(coalesce(catalogue_page.cql, '')) not between 1 and 1500
     or catalogue_page.max_records is null or catalogue_page.max_records not between 1 and 200 then
    raise exception 'invalid_query';
  end if;
  if to_regclass('net._http_response') is null then return null; end if;

  k := library.catalogue_key(catalogue_page.cql, catalogue_page.max_records);
  select * into page from library.catalogue_pages p where p.key = k;
  if not found then return null; end if;

  if page.body is not null then
    -- (A CASE in the IF condition would end the expression at its THEN: the interval is set apart.)
    ttl := case when page.records = 0 then make_interval(days => empty_days) else make_interval(days => keep_days) end;
    if page.fetched_at > now() - ttl then return page.body; end if;
    return null;
  end if;

  -- Pending: look for the answer. No row yet means the fetch is still running (or pg_net has not stored it).
  if page.request_id is null then return null; end if;
  select r.status_code, r.content into reply from net._http_response r where r.id = page.request_id;
  if not found then return null; end if;

  n := library.catalogue_records(reply.status_code, reply.content);
  if n is not null then
    update library.catalogue_pages p set body = reply.content, records = n, fetched_at = now(), request_id = null
      where p.key = k and p.request_id = page.request_id;
    return reply.content;
  end if;

  -- Failed (error, timeout, other status, a diagnostic, too big): forgotten, so that it can be asked again.
  delete from library.catalogue_pages p where p.key = k and p.request_id = page.request_id;
  return null;
end $$;

-- Stores or forgets, by the same rules as catalogue_page(), every pending page whose answer is in net._http_response.
-- Called by keep_catalogue_page() under its lock, so that the answers of a whole scan are kept although nobody reads
-- them (pg_net keeps its responses about 6 hours). One bad answer does not stop the others: each row has its own
-- block. Private: no grant to anybody. Returns how many pages were stored.
create or replace function library.collect_catalogue_pages() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  rec record;
  n integer;
  stored integer := 0;
begin
  if to_regclass('net._http_response') is null then return 0; end if;
  for rec in
    select p.key, p.request_id, r.status_code, r.content
    from library.catalogue_pages p join net._http_response r on r.id = p.request_id
    where p.body is null and p.request_id is not null
  loop
    begin
      n := library.catalogue_records(rec.status_code, rec.content);
      if n is not null then
        update library.catalogue_pages p set body = rec.content, records = n, fetched_at = now(), request_id = null
          where p.key = rec.key and p.request_id = rec.request_id;
        stored := stored + 1;
      else
        delete from library.catalogue_pages p where p.key = rec.key and p.request_id = rec.request_id;
      end if;
    exception when others then
      delete from library.catalogue_pages p where p.key = rec.key and p.request_id = rec.request_id;
    end;
  end loop;
  return stored;
end $$;

-- Starts the fetch of a query's answer in the background, unless it is kept or already pending. A fetch pending for
-- more than 2 minutes is lost and is started again. Nothing is returned: the answer comes through catalogue_page().
-- Each call first stores the answers that came in (collect_catalogue_pages). Then it deletes the pages older than 30
-- days, and the oldest ones while the newest 3000 pages or more than 60 MB of bodies (pg_column_size, compressed) are
-- kept. At most 60 fetches a minute for everybody; the others are skipped without an error. The advisory lock serializes
-- the callers, so two of them asking for one query start one fetch.
create or replace function library.keep_catalogue_page(cql text, max_records integer)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  keep_days constant integer := 30;
  empty_days constant integer := 7;
  pending_minutes constant integer := 2;
  max_per_minute constant integer := 60;
  max_pages constant integer := 3000;
  max_bytes constant bigint := 60 * 1024 * 1024;
  k text;
  page library.catalogue_pages%rowtype;
  ttl interval;
  started bigint;
  url text;
begin
  if (select auth.uid()) is null or not public.has_app('library') then raise exception 'no_access'; end if;
  if char_length(coalesce(keep_catalogue_page.cql, '')) not between 1 and 1500
     or keep_catalogue_page.max_records is null or keep_catalogue_page.max_records not between 1 and 200 then
    raise exception 'invalid_query';
  end if;
  if to_regclass('net._http_response') is null or to_regprocedure('net.http_get(text,jsonb,jsonb,integer)') is null then
    return;
  end if;

  -- Held until the end of the transaction.
  perform pg_advisory_xact_lock(hashtext('library.catalogue_pages'));
  perform library.collect_catalogue_pages();

  delete from library.catalogue_pages p
    where coalesce(p.fetched_at, p.requested_at) < now() - make_interval(days => keep_days);
  with ranked as (
    select p.key,
      row_number() over (order by coalesce(p.fetched_at, p.requested_at) desc, p.key) as place,
      sum(coalesce(pg_column_size(p.body), 0)) over (
        order by coalesce(p.fetched_at, p.requested_at) desc, p.key rows between unbounded preceding and current row) as kept_bytes
    from library.catalogue_pages p
  )
  delete from library.catalogue_pages p using ranked r
    where p.key = r.key and (r.place > max_pages or r.kept_bytes > max_bytes);

  k := library.catalogue_key(keep_catalogue_page.cql, keep_catalogue_page.max_records);
  select * into page from library.catalogue_pages p where p.key = k;
  if found then
    ttl := case when page.records = 0 then make_interval(days => empty_days) else make_interval(days => keep_days) end;
    if page.body is not null and page.fetched_at > now() - ttl then return; end if;
    if page.body is null and page.requested_at > now() - make_interval(mins => pending_minutes) then return; end if;
  end if;

  if (select count(*) from library.catalogue_pages p where p.requested_at > now() - interval '1 minute') >= max_per_minute then
    return;
  end if;

  -- The same request as bnfPage (catalogue.bnf.fr, SRU 1.2, unimarcxchange, first page); 30 seconds at most.
  url := 'https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&query='
    || library.catalogue_encode(keep_catalogue_page.cql)
    || '&recordSchema=unimarcxchange&maximumRecords=' || keep_catalogue_page.max_records;
  started := net.http_get(url, '{}'::jsonb, '{"Accept": "application/xml"}'::jsonb, 30000);

  insert into library.catalogue_pages as p (key, cql, max_records, body, records, request_id, requested_at, fetched_at)
    values (k, keep_catalogue_page.cql, keep_catalogue_page.max_records, null, null, started, now(), null)
    on conflict (key) do update set body = null, records = null, request_id = excluded.request_id,
      requested_at = excluded.requested_at, fetched_at = null;
end $$;

-- Grants. Usage on the schema is open to anon only so that shared_library() can be called; anon gets no table.
revoke all on schema library from public;
grant usage on schema library to anon, authenticated;

revoke all on library.books, library.collections, library.collection_books, library.scan_logs, library.scan_timings, library.error_logs, library.library_shares from anon;
grant select, insert, update, delete on library.books, library.collections, library.collection_books to authenticated;
grant select, insert, delete on library.scan_logs to authenticated;
grant select, insert, delete on library.scan_timings to authenticated;
grant select, insert, delete on library.error_logs to authenticated;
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
revoke all on library.catalogue_pages from public, anon, authenticated;
revoke all on function library.catalogue_key(text, integer) from public, anon, authenticated;
revoke all on function library.catalogue_encode(text) from public, anon, authenticated;
revoke all on function library.catalogue_records(integer, text) from public, anon, authenticated;
revoke all on function library.collect_catalogue_pages() from public, anon, authenticated;
revoke all on function library.catalogue_page(text, integer) from public, anon;
grant execute on function library.catalogue_page(text, integer) to authenticated;
revoke all on function library.keep_catalogue_page(text, integer) from public, anon;
grant execute on function library.keep_catalogue_page(text, integer) to authenticated;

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
