#!/usr/bin/env bash
# Tests the sources part of supabase/schema.sql in a disposable supabase/postgres container (docker needed).
# Starts one container with a unique name and always removes it. Never touches a remote database.
# Applies schema.sql twice (idempotence), then runs the assertions as anon, a member and an administrator.
# The live request to services.dnb.de runs only when that host answers; otherwise it is skipped.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
schema="$repo/supabase/schema.sql"
image="supabase/postgres:17.12.0.013"
name="libray-sources-test-$$-$RANDOM"

cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

psql_in() { docker exec -i "$name" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

docker run -d --name "$name" -e POSTGRES_PASSWORD=test-only "$image" >/dev/null

# The image restarts its server once its init scripts have run: wait for the second "ready" line and a query.
for _ in $(seq 1 180); do
  ready=$(docker logs "$name" 2>&1 | grep -c 'database system is ready to accept connections' || true)
  if [ "$ready" -ge 2 ] && docker exec "$name" psql -X -U postgres -d postgres -tAc 'select 1' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

live=false
if [ "$(curl -sS -o /dev/null --max-time 8 -w '%{http_code}' https://services.dnb.de/ 2>/dev/null || true)" != 000 ]; then live=true; fi
echo "live DNB request: $live"

# Platform stubs: the real public.has_app / app_role / profiles come from the infra schema (ciam.sql, shared.sql).
psql_in <<'SQL'
create table if not exists public.profiles (id uuid primary key, name text not null default '');
create or replace function public.app_role(app text) returns text
language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'app_access' ->> app
$$;
create or replace function public.has_app(app text) returns boolean
language sql stable as $$ select public.app_role(app) is not null $$;
SQL

# Applied twice: the second run must change nothing and fail nothing.
psql_in < "$schema" >/dev/null
psql_in < "$schema" >/dev/null
echo "schema applied twice"

psql_in -v live="$live" <<'SQL'
\set ON_ERROR_STOP on
-- Query results are not printed: each check prints its "ok:" notice, a failure stops the run with its message.
\o /dev/null
create schema if not exists tst;
grant usage on schema tst to public;

create or replace function tst.check(label text, ok boolean) returns void
language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

-- The statement must fail with a message containing `expected` (a plain substring).
create or replace function tst.expect_error(label text, stmt text, expected text) returns void
language plpgsql as $$
declare msg text;
begin
  begin
    execute stmt;
  exception when others then
    msg := sqlerrm;
  end;
  if msg is null then raise exception 'FAIL: % (no error, expected %)', label, expected; end if;
  if position(expected in msg) = 0 then raise exception 'FAIL: % (expected %, got: %)', label, expected, msg; end if;
  raise notice 'ok: %', label;
end $$;

-- A catalogue that calls catalogue.example.test (a reserved name: it never resolves, so the request gets no answer).
create or replace function tst.d1() returns jsonb
language sql immutable as $$
  select '{"transport":"server","format":"json","headers":{"X-Api-Key":"{key}"},"operations":{"isbn":{"method":"GET","url":"https://catalogue.example.test/isbn/{query}","items":"","fields":{"title":"title"}},"search":{"method":"POST","url":"https://catalogue.example.test/search","body":"{\"q\":\"{query}\"}","items":"items","fields":{"title":"title"}}}}'::jsonb
$$;

-- Session claims. auth.uid() reads request.jwt.claim.sub; has_app / app_role read app_access from the claims.
create or replace function tst.as_member() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', false);
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000001","app_access":{"library":"member"}}', false);
end $$;
create or replace function tst.as_admin() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', false);
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000002","app_access":{"library":"admin"}}', false);
end $$;

\warn == anon
do $$ begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
end $$;
set role anon;
select tst.expect_error('anon cannot read sources', 'select 1 from library.sources', 'permission denied');
select tst.expect_error('anon cannot fetch', $q$select library.source_fetch('custom', 'isbn', '9782070360246')$q$, 'permission denied');
reset role;

\warn == member, before any source exists
select tst.as_member();
set role authenticated;
select tst.check('member reads the list (empty)', (select count(*) from library.sources) = 0);
select tst.expect_error('member cannot insert a source', $q$insert into library.sources (id, name) values ('evil', 'Evil')$q$, 'row-level security');
select tst.expect_error('member cannot read secrets', 'select 1 from library.source_secrets', 'permission denied');
select tst.expect_error('member cannot read usage', 'select 1 from library.source_usage', 'permission denied');
select tst.expect_error('member cannot read answers', 'select 1 from library.source_answers', 'permission denied');
select tst.expect_error('member cannot test a source', $q$select library.test_source('{}'::jsonb, 'isbn', 'x', '', null)$q$, 'no_access');
select tst.expect_error('member cannot save a key', $q$select library.set_source_key('custom', 'x')$q$, 'no_access');
select tst.expect_error('member cannot call the sender', $q$select library.source_request('{}'::jsonb, 'isbn', 'x', '')$q$, 'permission denied');
reset role;

\warn == administrator: sources, switches and keys
select tst.as_admin();
set role authenticated;
select tst.expect_error('admin cannot write has_key on insert', $q$insert into library.sources (id, name, has_key) values ('nokey', 'x', true)$q$, 'permission denied');
insert into library.sources (id, name) values ('bnf', 'BnF (built-in)');
insert into library.sources (id, name, definition, daily_limit, cache_days) values ('custom', 'Custom catalogue', tst.d1(), 2, 30);
-- The statement PostgREST sends for an upsert (Prefer: resolution=merge-duplicates): it sets the id too.
insert into library.sources (id, name, enabled) values ('upserted', 'Upserted', false)
  on conflict (id) do update set id = excluded.id, name = excluded.name, enabled = excluded.enabled;
insert into library.sources (id, name, enabled) values ('upserted', 'Upserted', true)
  on conflict (id) do update set id = excluded.id, name = excluded.name, enabled = excluded.enabled;
select tst.check('admin switches a source with an upsert', (select enabled from library.sources where id = 'upserted'));
delete from library.sources where id = 'upserted';
select tst.check('admin lists both sources', (select count(*) from library.sources) = 2);
select tst.expect_error('admin cannot write has_key on update', $q$update library.sources set has_key = true where id = 'custom'$q$, 'permission denied');
select tst.expect_error('admin cannot call the sender', $q$select library.source_request('{}'::jsonb, 'isbn', 'x', '')$q$, 'permission denied');
select tst.expect_error('a built-in source has no key', $q$select library.set_source_key('bnf', 'x')$q$, 'bad_source');
select tst.expect_error('unknown source has no key', $q$select library.set_source_key('nope', 'x')$q$, 'unknown_source');
select library.set_source_key('custom', 'sekret-42');
select tst.check('saving a key sets has_key', (select has_key from library.sources where id = 'custom'));

-- Changing only the name keeps the key; changing only a body (same hosts) keeps it too.
update library.sources set name = 'Custom renamed' where id = 'custom';
select tst.check('renaming keeps the key', (select has_key from library.sources where id = 'custom'));
update library.sources set definition = jsonb_set(definition, '{operations,search,body}', to_jsonb('{"q":"{query}","n":1}'::text)) where id = 'custom';
select tst.check('changing a body keeps the key', (select has_key from library.sources where id = 'custom'));

-- Changing a host forgets the key.
update library.sources set definition = jsonb_set(definition, '{operations,isbn,url}', '"https://other.example.test/isbn/{query}"') where id = 'custom';
select tst.check('changing a host drops has_key', (select not has_key from library.sources where id = 'custom'));
update library.sources set definition = tst.d1() where id = 'custom';
select library.set_source_key('custom', 'sekret-42');
select tst.check('the key is saved again for the current hosts', (select has_key from library.sources where id = 'custom'));

-- Addresses refused before anything is sent: each one must raise bad_address.
do $$
declare
  u text;
  def jsonb;
begin
  foreach u in array array[
    'http://catalogue.example.test/x', 'https://127.0.0.1/x', 'https://10.0.0.1/x', 'https://[::1]/x',
    'https://localhost/x', 'https://catalogue.localhost/x', 'https://catalogue.example.local/x',
    'https://catalogue.example.internal/x', 'https://catalogue.example.test:8443/x',
    'https://user@catalogue.example.test/x', 'https://{query}.example.test/x', 'https://catalogue.example.test#x'
  ] loop
    def := jsonb_build_object('operations', jsonb_build_object('isbn', jsonb_build_object('method', 'GET', 'url', u, 'items', '', 'fields', '{}'::jsonb)));
    perform tst.expect_error('refused address ' || u, format('select library.test_source(%L::jsonb, %L, %L, %L, %L)', def::text, 'isbn', '9782070360246', '', null), 'bad_address');
  end loop;
end $$;
select tst.expect_error('a placeholder key needs a key', $q$select library.test_source('{"operations":{"isbn":{"url":"https://catalogue.example.test/{key}"}}}'::jsonb, 'isbn', 'x', '', null)$q$, 'key_needed');
select tst.expect_error('a key with a line break is refused', $q$select library.test_source(tst.d1(), 'isbn', '9782070360246', E'a\nb', null)$q$, 'bad_secret');
select tst.expect_error('a blank query is refused', $q$select library.test_source(tst.d1(), 'isbn', '   ', '', null)$q$, 'bad_query');
select tst.expect_error('a long query is refused', $q$select library.test_source(tst.d1(), 'isbn', repeat('x', 301), '', null)$q$, 'bad_query');
select tst.expect_error('a stored key is not used for other hosts', $q$select library.test_source(jsonb_set(tst.d1(), '{operations,isbn,url}', '"https://third.example.test/isbn/{query}"'), 'isbn', '9782070360246', '', 'custom')$q$, 'key_needed');
select tst.check('a stored key is used for its hosts (no answer: status 0)', ((library.test_source(tst.d1(), 'isbn', '9782070360246', '', 'custom'))->>'status')::int = 0);
reset role;

\warn == member: fetching through the database
select tst.as_member();
set role authenticated;
select tst.check('member reads both sources', (select count(*) from library.sources) = 2);
select tst.expect_error('a built-in source cannot be fetched', $q$select library.source_fetch('bnf', 'isbn', '9782070360246')$q$, 'source_off');
select tst.expect_error('an unknown source cannot be fetched', $q$select library.source_fetch('nope', 'isbn', '9782070360246')$q$, 'source_off');
select tst.expect_error('a blank query is refused by fetch', $q$select library.source_fetch('custom', 'isbn', '  ')$q$, 'bad_query');
select tst.check('a request with no answer returns status 0 (1st, counted)', ((library.source_fetch('custom', 'isbn', '9782070360246'))->>'status')::int = 0);
select tst.check('a request with no answer returns status 0 (2nd, counted)', ((library.source_fetch('custom', 'isbn', '9782070360246'))->>'status')::int = 0);
select tst.expect_error('the daily limit raises source_limit', $q$select library.source_fetch('custom', 'isbn', '9782070360246')$q$, 'source_limit');
reset role;

select tst.check('two requests counted today', (select requests from library.source_usage where source_id = 'custom' and day = (now() at time zone 'utc')::date) = 2);
select tst.check('no-answer requests are not kept', (select count(*) from library.source_answers where source_id = 'custom') = 0);

-- An answer kept for (isbn, query): the query is trimmed and lower-cased, the key holds the definition's md5.
insert into library.source_answers (source_id, key, status, body)
  select id, encode(sha256(convert_to('isbn' || chr(10) || lower('9782070360246') || chr(10) || md5(definition::text), 'UTF8')), 'hex'), 200, '{"title":"Kept"}'
  from library.sources where id = 'custom';

select tst.as_member();
set role authenticated;
select tst.check('a kept answer comes back with the limit reached, not counted', (library.source_fetch('custom', 'isbn', '  9782070360246  ')->>'body') = '{"title":"Kept"}');
reset role;
select tst.check('the kept answer did not count', (select requests from library.source_usage where source_id = 'custom' and day = (now() at time zone 'utc')::date) = 2);

update library.source_answers set fetched_at = now() - interval '31 days' where source_id = 'custom';
select tst.as_member();
set role authenticated;
select tst.expect_error('an answer older than cache_days is asked again (limit)', $q$select library.source_fetch('custom', 'isbn', '9782070360246')$q$, 'source_limit');
reset role;

\warn == pure helpers (no network)
select tst.check('a placeholder typed as the query is not expanded', library.source_fill('https://x.example.test/{query}', library.catalogue_encode('{key}'), library.catalogue_encode('SECRET')) = 'https://x.example.test/%7Bkey%7D');
select tst.check('a key containing {query} is not expanded', library.source_fill('k={key}&q={query}', library.catalogue_encode('abc'), library.catalogue_encode('{query}')) = 'k=%7Bquery%7D&q=abc');
select tst.check('the key fills {key} in the url, the query is encoded', library.source_fill('https://x.example.test/{key}/{query}', library.catalogue_encode('a b'), library.catalogue_encode('K 1')) = 'https://x.example.test/K%201/a%20b');
select tst.check('a body is escaped as a JSON string', library.source_fill('{"q":"{query}"}', library.source_json_text(E'a"b\\c'), '') = E'{"q":"a\\"b\\\\c"}');
select tst.check('the hosts are lower-case, distinct and sorted', library.source_hosts(jsonb_build_object('operations', jsonb_build_object(
  'isbn', jsonb_build_object('url', 'https://B.example.test/1'),
  'search', jsonb_build_object('url', 'https://a.example.test/2'),
  'series', jsonb_build_object('url', 'HTTPS://b.example.test/3')))) = '{a.example.test,b.example.test}');
select tst.check('the stored hosts are those of the definition', (select s.hosts = library.source_hosts(src.definition) from library.source_secrets s join library.sources src on src.id = s.source_id where s.source_id = 'custom'));

\warn == administrator: switches and removal
select tst.as_admin();
set role authenticated;
update library.sources set enabled = false where id = 'custom';
reset role;
select tst.as_member();
set role authenticated;
select tst.expect_error('a switched-off source is not fetched', $q$select library.source_fetch('custom', 'isbn', '9782070360246')$q$, 'source_off');
update library.sources set name = 'hacked' where id = 'custom';
delete from library.sources where id = 'custom';
reset role;
select tst.check('member writes have no effect', (select name = 'Custom renamed' and enabled is false from library.sources where id = 'custom'));
select tst.as_admin();
set role authenticated;
update library.sources set enabled = true where id = 'custom';
delete from library.sources where id = 'bnf';
select tst.check('admin removes a source', (select count(*) from library.sources) = 1);
reset role;
select tst.as_admin();
set role authenticated;
delete from library.sources where id = 'custom';
reset role;
select tst.check('removing a source removes its key, usage and answers', (select (select count(*) from library.source_secrets) + (select count(*) from library.source_usage) + (select count(*) from library.source_answers)) = 0);

\if :live
\warn == live: services.dnb.de
select tst.as_admin();
set role authenticated;
select tst.check('a live answer from services.dnb.de is 200', ((library.test_source(
  '{"operations":{"isbn":{"method":"GET","url":"https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=ISBN%3D{query}&maximumRecords=1&recordSchema=MARC21-xml","items":"","fields":{}}}}'::jsonb,
  'isbn', '9782070360246', '', null))->>'status')::int = 200);
reset role;
\else
\warn live check skipped (services.dnb.de not reachable: no HTTP answer)
\endif
SQL

echo "all sources database checks passed"
