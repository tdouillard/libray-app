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
-- Who the book is lent to, free text; empty when it is on the shelf. Private: the shared library does not return it.
alter table library.books add column if not exists lent_to text not null default '';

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

-- Sources: the catalogues an administrator adds in the settings (frontend/src/services/sources/types.ts). A row is either
-- built-in (definition null: the row only says whether the source is on) or described by data (definition: see types.ts).
-- Members read the list. Administrators write it, through the row-level policies below and the columns granted at the end.
-- has_key is only ever set by set_source_key(). The key itself (source_secrets) has no grant: only the security definer
-- functions below read it, and they send it only to the hosts it was saved for (a changed host forgets the key).
create table if not exists library.sources (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 80),
  enabled boolean not null default true,
  definition jsonb check (definition is null or jsonb_typeof(definition) = 'object'),
  daily_limit integer check (daily_limit > 0),          -- requests a day for everybody (server transport); null = none
  cache_days integer not null default 30 check (cache_days between 0 and 365),  -- how long an answer is kept
  has_key boolean not null default false,
  created_at timestamptz not null default now()
);
alter table library.sources enable row level security;

create table if not exists library.source_secrets (
  source_id text primary key references library.sources (id) on delete cascade,
  secret text not null,
  hosts text[] not null                                  -- source_hosts() when the key was saved
);
alter table library.source_secrets enable row level security;

create table if not exists library.source_usage (
  source_id text not null references library.sources (id) on delete cascade,
  day date not null,                                     -- UTC
  requests integer not null default 0,
  primary key (source_id, day)
);
alter table library.source_usage enable row level security;

create table if not exists library.source_answers (
  source_id text not null references library.sources (id) on delete cascade,
  key text not null,                                     -- sha256 of capability, query and the definition's md5 (source_fetch)
  status integer not null,
  body text not null,
  fetched_at timestamptz not null default now(),
  primary key (source_id, key)
);
alter table library.source_answers enable row level security;

drop policy if exists "sources: read" on library.sources;
drop policy if exists "sources: admin insert" on library.sources;
drop policy if exists "sources: admin update" on library.sources;
drop policy if exists "sources: admin delete" on library.sources;

create policy "sources: read" on library.sources for select to authenticated
  using (public.has_app('library'));
create policy "sources: admin insert" on library.sources for insert to authenticated
  with check (public.has_app('library') and (select library.is_admin()));
create policy "sources: admin update" on library.sources for update to authenticated
  using (public.has_app('library') and (select library.is_admin()))
  with check (public.has_app('library') and (select library.is_admin()));
create policy "sources: admin delete" on library.sources for delete to authenticated
  using (public.has_app('library') and (select library.is_admin()));

-- The hosts of the operations' urls, lower-case, distinct and sorted: the addresses a key is bound to.
create or replace function library.source_hosts(definition jsonb) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct lower(h.host) order by lower(h.host)), '{}'::text[])
  from (
    select substring(op.value ->> 'url' from '^[A-Za-z]+://([^/?#]+)') as host
    from jsonb_each(case when jsonb_typeof(source_hosts.definition -> 'operations') = 'object'
                         then source_hosts.definition -> 'operations' else '{}'::jsonb end) op
  ) h
  where h.host is not null
$$;

-- When the hosts of a definition change, the key saved for the old hosts is forgotten: it never goes to a new host.
create or replace function library.sources_forget_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if library.source_hosts(new.definition) is distinct from library.source_hosts(old.definition) then
    delete from library.source_secrets s where s.source_id = new.id;
    new.has_key := false;
  end if;
  return new;
end $$;

drop trigger if exists sources_forget_key on library.sources;
create trigger sources_forget_key before update of definition on library.sources
  for each row when (old.definition is distinct from new.definition)
  execute function library.sources_forget_key();

-- The stored key of a source, only when it was saved for the hosts of this definition; null otherwise.
create or replace function library.source_key_for(source_id text, definition jsonb) returns text
language sql stable security definer set search_path = '' as $$
  select s.secret
  from library.source_secrets s
  where s.source_id = source_key_for.source_id
    and s.hosts = library.source_hosts(source_key_for.definition)
$$;

-- The query as it is looked for: trimmed, 1 to 300 characters, else 'bad_query'.
create or replace function library.source_query(query text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  max_chars constant integer := 300;
  clean text := btrim(coalesce(source_query.query, ''));
begin
  if char_length(clean) not between 1 and max_chars then raise exception 'bad_query'; end if;
  return clean;
end $$;

-- Replaces {query} and {key} in one pass: a placeholder that arrives inside a filled value (the query typed as
-- "{key}", or a key that contains "{query}") is never replaced again. The values are filled already encoded for their place.
create or replace function library.source_fill(template text, filled_query text, filled_key text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(
    case m.part[1] when '{query}' then source_fill.filled_query when '{key}' then source_fill.filled_key else m.part[1] end,
    '' order by m.n), '')
  from regexp_matches(source_fill.template, '\{key\}|\{query\}|[^{]+|\{', 'g') with ordinality as m(part, n)
$$;

-- A text as it stands inside a JSON string: escaped, without the quotes around it.
create or replace function library.source_json_text(s text) returns text
language sql immutable set search_path = '' as $$
  select substr(to_jsonb(source_json_text.s)::text, 2, char_length(to_jsonb(source_json_text.s)::text) - 2)
$$;

-- The one function that sends a source's request. Private: only the security definer functions below call it.
-- Returns {status, body}. A request that gets no answer (network, timeout, TLS) returns status 0 and no body: the
-- caller still counts it. The secret is never put in an exception or a notice.
create or replace function library.source_request(definition jsonb, capability text, query text, secret text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  capabilities constant text[] := array['isbn', 'search', 'series'];
  timeout_seconds constant integer := 8;
  max_chars constant integer := 2000000;          -- a longer answer is not returned
  too_large constant integer := 413;
  unreachable constant integer := 0;
  user_agent constant text := 'Mozilla/5.0 (compatible; libray-app catalogue lookup)';
  op jsonb;
  verb text;
  template text;
  secret_text text := coalesce(source_request.secret, '');
  header_map jsonb;
  url_text text;
  body_text text;
  headers extensions.http_header[];
  response extensions.http_response;
begin
  if source_request.capability is null or not source_request.capability = any (capabilities) then raise exception 'bad_source'; end if;
  op := source_request.definition -> 'operations' -> source_request.capability;
  if jsonb_typeof(op) is distinct from 'object' then raise exception 'bad_source'; end if;
  verb := upper(coalesce(op ->> 'method', 'GET'));
  template := op ->> 'url';
  if verb not in ('GET', 'POST') or template is null then raise exception 'bad_source'; end if;

  -- On the template, before any replacement: a placeholder cannot be in the host. Public DNS names only.
  if template !~* '^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(/|\?|$)'
     or substring(template from '^https://([^/?]+)') ~* '\.(local|internal|localhost)$' then
    raise exception 'bad_address';
  end if;

  header_map := case when jsonb_typeof(source_request.definition -> 'headers') = 'object'
                     then source_request.definition -> 'headers' else '{}'::jsonb end;
  if secret_text = '' and position('{key}' in template || coalesce(op ->> 'body', '') || header_map::text) > 0 then
    raise exception 'key_needed';
  end if;
  -- A key goes into a header as it is: no line break or control character.
  if secret_text ~ '[[:cntrl:]]' then raise exception 'bad_secret'; end if;

  url_text := library.source_fill(template, library.catalogue_encode(source_request.query), library.catalogue_encode(secret_text));
  if verb = 'POST' and op ->> 'body' is not null then
    body_text := library.source_fill(op ->> 'body', library.source_json_text(source_request.query), library.source_json_text(secret_text));
  end if;
  headers := array(
    select extensions.http_header(h.key, replace(h.value, '{key}', secret_text))
    from jsonb_each_text(header_map) h
  );
  if not exists (select 1 from jsonb_each_text(header_map) h where lower(h.key) = 'user-agent') then
    headers := headers || extensions.http_header('User-Agent', user_agent);
  end if;

  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', timeout_seconds::text);
    response := extensions.http((
      verb,
      url_text,
      headers,
      case when verb = 'POST' then 'application/json' end,
      body_text
    )::extensions.http_request);
  exception when others then
    return jsonb_build_object('status', unreachable, 'body', '');
  end;
  if char_length(response.content) > max_chars then
    return jsonb_build_object('status', too_large, 'body', '');
  end if;
  return jsonb_build_object('status', response.status, 'body', coalesce(response.content, ''));
end $$;

-- A source's answer for a query, for a signed-in library user. Order: a kept answer younger than cache_days is returned
-- with no count; else one request is counted for the UTC day (raises 'source_limit' when the daily limit is reached, and
-- the count is rolled back with it); then the request is sent. Only 2xx answers are kept (when cache_days > 0).
-- Raises 'source_off' for a built-in, disabled or unknown source. Kept answers and usage older than their limits are deleted.
create or replace function library.source_fetch(source_id text, capability text, query text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  keep_usage_days constant integer := 30;
  first_ok constant integer := 200;
  last_ok constant integer := 299;
  today date := (now() at time zone 'utc')::date;
  src library.sources%rowtype;
  q text;
  k text;
  kept library.source_answers%rowtype;
  used integer;
  sent jsonb;
  reply_status integer;
begin
  if (select auth.uid()) is null or not public.has_app('library') then raise exception 'no_access'; end if;
  select * into src from library.sources s where s.id = source_fetch.source_id;
  if not found or not src.enabled or src.definition is null then raise exception 'source_off'; end if;
  q := library.source_query(source_fetch.query);

  k := encode(sha256(convert_to(source_fetch.capability || chr(10) || lower(q) || chr(10) || md5(src.definition::text), 'UTF8')), 'hex');
  select * into kept from library.source_answers a
    where a.source_id = source_fetch.source_id and a.key = k
      and a.fetched_at > now() - make_interval(days => src.cache_days);
  if found then return jsonb_build_object('status', kept.status, 'body', kept.body); end if;

  -- Atomic: the row is locked by the conflict, so two calls at the same time cannot both pass the limit.
  insert into library.source_usage as u (source_id, day, requests) values (source_fetch.source_id, today, 1)
  on conflict on constraint source_usage_pkey do update set requests = u.requests + 1
    where src.daily_limit is null or u.requests < src.daily_limit
  returning u.requests into used;
  if used is null then raise exception 'source_limit'; end if;

  sent := library.source_request(src.definition, source_fetch.capability, q,
    library.source_key_for(source_fetch.source_id, src.definition));

  reply_status := (sent ->> 'status')::integer;
  if src.cache_days > 0 and reply_status between first_ok and last_ok then
    insert into library.source_answers as a (source_id, key, status, body, fetched_at)
      values (source_fetch.source_id, k, reply_status, sent ->> 'body', now())
    on conflict on constraint source_answers_pkey do update set
      status = excluded.status, body = excluded.body, fetched_at = excluded.fetched_at;
  end if;

  delete from library.source_answers a
    where a.source_id = source_fetch.source_id and a.fetched_at < now() - make_interval(days => src.cache_days);
  delete from library.source_usage u
    where u.source_id = source_fetch.source_id and u.day < today - keep_usage_days;
  return sent;
end $$;

-- What an administrator sees when testing a definition that may not be saved yet. Nothing is kept or counted. A key
-- typed in the form is used; with no key and a source_id, the stored key is used only for the hosts it was saved for.
create or replace function library.test_source(definition jsonb, capability text, query text, secret text, source_id text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  q text := library.source_query(test_source.query);
  secret_text text := coalesce(test_source.secret, '');
begin
  if not public.has_app('library') or not library.is_admin() then raise exception 'no_access'; end if;
  if secret_text = '' and test_source.source_id is not null then
    secret_text := coalesce(library.source_key_for(test_source.source_id, test_source.definition), '');
  end if;
  return library.source_request(test_source.definition, test_source.capability, q, secret_text);
end $$;

-- Saves a key for a described source (empty or null: forgets it). The key is kept with the hosts of the current definition.
create or replace function library.set_source_key(source_id text, secret text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  src library.sources%rowtype;
  secret_text text := coalesce(set_source_key.secret, '');
begin
  if not public.has_app('library') or not library.is_admin() then raise exception 'no_access'; end if;
  select * into src from library.sources s where s.id = set_source_key.source_id;
  if not found then raise exception 'unknown_source'; end if;
  if src.definition is null then raise exception 'bad_source'; end if;

  if secret_text = '' then
    delete from library.source_secrets s where s.source_id = set_source_key.source_id;
    update library.sources s set has_key = false where s.id = set_source_key.source_id;
  else
    insert into library.source_secrets as k (source_id, secret, hosts)
      values (set_source_key.source_id, secret_text, library.source_hosts(src.definition))
    on conflict on constraint source_secrets_pkey do update set secret = excluded.secret, hosts = excluded.hosts;
    update library.sources s set has_key = true where s.id = set_source_key.source_id;
  end if;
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

-- Sources. The key, the counts and the kept answers have no grant at all. has_key is not granted either: set_source_key()
-- is its only writer. The id is granted because the upsert of PostgREST sets every column it is sent, the id too.
revoke all on library.sources, library.source_secrets, library.source_usage, library.source_answers from public, anon, authenticated;
grant select on library.sources to authenticated;
grant insert (id, name, enabled, definition, daily_limit, cache_days) on library.sources to authenticated;
grant update (id, name, enabled, definition, daily_limit, cache_days) on library.sources to authenticated;
grant delete on library.sources to authenticated;
revoke all on function library.source_hosts(jsonb) from public, anon, authenticated;
revoke all on function library.source_fill(text, text, text) from public, anon, authenticated;
revoke all on function library.source_json_text(text) from public, anon, authenticated;
revoke all on function library.source_query(text) from public, anon, authenticated;
revoke all on function library.source_key_for(text, jsonb) from public, anon, authenticated;
revoke all on function library.source_request(jsonb, text, text, text) from public, anon, authenticated;
revoke all on function library.sources_forget_key() from public, anon, authenticated;
revoke all on function library.source_fetch(text, text, text) from public, anon;
grant execute on function library.source_fetch(text, text, text) to authenticated;
revoke all on function library.test_source(jsonb, text, text, text, text) from public, anon;
grant execute on function library.test_source(jsonb, text, text, text, text) to authenticated;
revoke all on function library.set_source_key(text, text) from public, anon;
grant execute on function library.set_source_key(text, text) to authenticated;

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
