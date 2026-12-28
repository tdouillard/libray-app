# Platform, sign-in, data and deployment

## Platform

Libray lives in the same Supabase project as the other apps (see [Hub](https://github.com/tdouillard/hub) and `infra/`), in its own schema:

| Where | What |
| --- | --- |
| schema `library` | `books`, `collections`, `collection_books`, `scan_logs`, `scan_timings`, `error_logs`, `library_shares`, `ai_usage`, `catalogue_pages`. The client sends `Accept-Profile` / `Content-Profile: library`. |
| schema `ciam` (not exposed) | apps, groups, user rules, domains: who may use which app |
| `public` | shared `profiles`, `delete_my_account()`, the `avatars` bucket, `has_app()` / `app_role()` |

- **Access**: the token carries `app_access` (for example `{"library":"member"}`). Every policy starts with `public.has_app('library')`; without it the app shows *No access to Library*. `app_access.library = 'admin'` unlocks the scan log. Change defaults or add rules in the Hub's access admin; changes apply at the next token refresh (15 minutes).
- **Sharing**: `library.shared_library(token)` works signed out, so share links open without an account.
- **Prerequisites**: the platform must have applied `ciam.sql`, `shared.sql` and `admin.sql`, enabled the token hook, and listed `library` in *Exposed schemas*. `supabase/schema.sql` refuses to run otherwise.
- **Migration from the old standalone project**: `infra/scripts/migrate-library.js`; order of operations in `infra/IMPLEMENTATION.md`.

## Sign-in through the Hub

The app uses the Hub kit (`hub/kit`, `github:tdouillard/hub#semver:^0.3.0` in `frontend/package.json`): OAuth 2.1 authorization code + PKCE with Supabase Auth as the OAuth server and the Hub as consent page. The app's wrapper is `frontend/src/services/hub.ts`.

1. `auth.signIn()` stores a PKCE verifier and `state` in `sessionStorage` and opens `{SUPABASE_URL}/auth/v1/oauth/authorize` with `redirect_uri = <app origin>/auth/callback.html`.
2. The Hub signs the user in if needed and checks `library` access. Without access the browser comes back with `error=access_denied`.
3. `auth/callback.html` (static page from the kit, `frontend/public/auth/callback.html`) checks `state`, exchanges the one-time code at `/auth/v1/oauth/token`, and opens the wanted page. The session is stored under `libray.session`; access and the admin role come from the token's `app_access.library` and follow each refresh.
4. `auth.signOut()` ends the session, then goes to the Hub's `/signout/` page, which shows the sign-in card and brings the user back to the app.

Register the OAuth client as public (no secret) with the redirect URIs `https://library.tdouillard.fr/auth/callback.html` and `http://localhost:5173/auth/callback.html`. For GitHub Pages, set the repository variable `OAUTH_CLIENT_ID` (mapped in `deploy-pages.yml`). The build writes `config.js` and copies the kit scripts to `vendor/hub-kit/` (`frontend/hubAssets.ts`).

Accounts live on the Hub. Add `http://localhost:5173/` and the production URL as redirect URLs for email-change links.

## Data model

All tables are in schema `library`, owned by the signed-in user and protected by RLS that also requires the `library` app.

- **books**: `kind` (Book / BD / Manga), `isbn`, `title`, `author`, `year`, `status` (owned / wishlist / reading / borrowed), `description`, `tags`, `cover`, `rating`
- **collections**: `name`, `description`, `accent`, `type` (Default / Series / Author / Theme / Wishlist)
- **collection_books**: link table
- **ai_usage**: one row per user and day (UTC): the shelf photos sent to Claude with the shared key. Only `library.claim_ai_photo()` writes it; no one reads the table directly.

## Reading shelf photos with Claude

**Currently hidden.** `AI_READING_AVAILABLE` in `frontend/src/aiSettings.ts` is `false`: the settings do not show AI reading and every photo is read on the device. Set it to `true` to offer it again, as described below.

By default a shelf photo is read on the device (neural networks, or Tesseract.js when they cannot run). Claude can read it instead, which is more accurate for spines. Claude is optional and off until the user turns it on in the settings.

**What leaves the device.** Only the photo, as a JPEG copy that the app makes, resized to fit Claude's image limits. The title and the other spine text come back from Claude. Nothing else is sent.

**Two keys.**

- **Own key**: the user pastes their own Anthropic key in the settings. It stays in that browser (`localStorage`) and is removed on sign-out. The browser calls Anthropic directly.
- **Shared key**: the library's key, kept as a secret of the Supabase project. The browser calls the Edge Function `library-read-shelf` (`supabase/functions/library-read-shelf/`). It needs a signed-in user with the `library` app. The key never reaches the browser.

**Limits (shared key only).** Each one is in the database, so they hold for every client:

- 10 photos per person per day. The constant is `user_limit` in `library.claim_ai_photo()` (`supabase/schema.sql`).
- 100 photos per day for all users together: `total_limit` in the same function.
- Days are UTC. The function deletes the caller's `ai_usage` rows older than 30 days (`keep_days`).
- The function always uses the Haiku model, accepts request bodies up to 8 MB, and answers 503 `not_configured` when the key is not set.

A failed call to Claude still uses one photo of the quota. The quota is taken before Claude is called, so a bad request does not use one.

**Set up the shared key.** Do this once, by the project owner.

1. In the Claude Console, create a workspace named `Library`. Set a monthly spending limit, for example $5, on that workspace.
2. In that workspace, create an API key. Copy it. It is shown once.
3. Log in to the Supabase CLI once on this machine: `npx supabase login`.
4. Store the key as a secret of the project. Typing it in the dashboard (Edge Functions → Secrets) keeps it out of the shell history. From the CLI:
   `npx supabase secrets set ANTHROPIC_API_KEY=<key> --project-ref <ref>`
5. Deploy the function: `npx supabase functions deploy library-read-shelf --project-ref <ref>`. `supabase/config.toml` sets `verify_jwt = false` for it, so the deploy needs no extra flag.
6. The quota table and function come from `supabase/schema.sql`. They are created by `npm run db:setup` or by the `db` workflow on the next merge to `dev`, which applies the schema to the shared project.

The function does not check the caller's token itself. It passes the caller's token to PostgREST when it takes the quota. An invalid or expired token fails there, so the function needs no service key.

**Switch it off.** Remove the secret: `npx supabase secrets unset ANTHROPIC_API_KEY --project-ref <ref>`. The function then answers `not_configured`, and the app says the shared key is not configured and reads on the device. Users with their own key are not affected. To stop the function altogether, delete it in the dashboard.

**Until it is set up** the shared key option says that it is not configured. Shelf photos are read on the device as before.

`supabase/schema.sql` is idempotent; `npm run db:setup` applies it (the `db` workflow does the same on merges to `dev`).

## Scan timings

`library.scan_timings` has one row per shelf photo once it is over (`kind = 'photo'`), and one row per burst of ISBN lookups of shelf entries (`kind = 'lookup'`, `photos` and `spines` are 0). Written by `services/scanTimings.ts` from `services/scanTimer.ts`; the steps are timed in `shelfSearch.ts`, `shelfDeviceReader.ts`, `useShelfQueue.ts` and `useScanBatch.ts`.

- `outcome`: `done`, `stopped` (the user or leaving the page stopped it) or `failed`. A photo stopped before its reading started has no row.
- `engine`: `ai` (Claude read it), `models` (the device networks) or `tesseract` (the fallback). `null` for lookups.
- `queued_ms`: waiting for its turn to be read. `prepare_ms`: download, detection and cut of the photo. `read_ms`: reading the spines. `search_ms`: what is still waited for once every spine is read. `total_ms`: from the moment the photo was picked to its end. A stage whose marks are missing is `null`.
- `photos`, `spines`, `books`: counts of the batch so far, of the spines of the photo, and of the books added (added, likely and to choose).
- `app_version`, `user_agent` (300 characters), and `details.device` (`cores`, `memory`, `connection`, when the browser gives them).
- `details.marks`: `download`, `detect`, `firstRead`, `firstAdded` (ms from the start). `details.spans`: each step, with `n` (times), `ms` (total), `max`, and `hits` (how many gave the wanted result: a step settled the match, a catalogue answered, a spine was read to a book). `details.statuses`: the spines per result. `details.hidden`: the page was hidden at some point (phones slow a hidden page down).
- Spans (`bnf.fetch`, `bnf.parse`, `bnf.wait`, `bnf.cached` (asked twice in one scan), `bnf.kept` (looked up in the catalogue cache, `hits`: found there), `openLibrary.*`, `pool.wait`, `series`, `rank`, `quick`, `thorough`, `step.titled`, `step.whole`, `step.unnumbered`, `step.titleAuthor`, `step.pairs`, `step.variant`, `step.series`, `step.openLibrary`, `spine.read`, `lookup`, `lookup.wait`) are fixed labels of the code.
- Never stored: a title, a text read on a spine, a query, a URL, an ISBN, a file name, an error message, a picture. Nor the user's email: the row has the `user_id` only.

Admin queries, over the last 30 days:

```sql
-- (a) Photos by app version and engine: count, median and 90th percentile of each stage, in ms.
select app_version, engine,
  count(*) as photos,
  percentile_cont(0.5) within group (order by prepare_ms) as prepare_median,
  percentile_cont(0.9) within group (order by prepare_ms) as prepare_p90,
  percentile_cont(0.5) within group (order by read_ms) as read_median,
  percentile_cont(0.9) within group (order by read_ms) as read_p90,
  percentile_cont(0.5) within group (order by search_ms) as search_median,
  percentile_cont(0.9) within group (order by search_ms) as search_p90,
  percentile_cont(0.5) within group (order by total_ms) as total_median,
  percentile_cont(0.9) within group (order by total_ms) as total_p90
from library.scan_timings
where kind = 'photo' and outcome = 'done' and created_at > now() - interval '30 days'
group by app_version, engine
order by app_version desc, engine;

-- (b) Each span of the photos: how many times, the average duration (sum ms / sum n), the longest, and the hits.
select s.key as span,
  sum((s.value ->> 'n')::int) as times,
  round(sum((s.value ->> 'ms')::numeric) / nullif(sum((s.value ->> 'n')::int), 0)) as average_ms,
  max((s.value ->> 'max')::int) as max_ms,
  sum(coalesce((s.value ->> 'hits')::int, 0)) as hits
from library.scan_timings t,
  jsonb_each(t.details -> 'spans') as s(key, value)
where t.kind = 'photo' and t.created_at > now() - interval '30 days'
group by s.key
order by s.key;
```

## Error log

`library.error_logs` has one row per error of the app, written by `services/errorLogs.ts`. Members add their own errors; only admins read or delete them.

- `source`: where it was caught: `shelf-photo` (the message the user saw), `shelf-models` (the networks failed and Tesseract took over, the user saw nothing), `shelf-ai`, `camera`, `barcode-photo`, `save-books`, `window` and `promise` (nothing caught it).
- `name`, `message`, `stack`, `page` (path only), `app_version`, `user_agent`, `occurred_at` (on the device) and `created_at` (received).
- `context.steps`: the last 40 steps (`services/breadcrumbs.ts`), in ms since the page was opened. Safari often says only "Type error" with no stack: the last step then tells where. `context.workerStep`: the same for an error of the shelf worker.
- `context.browser`: cores, memory, screen, and `has`: which functions the browser has. For a shelf photo, also its type and size, the engine, and the counts.
- An error waits in `localStorage` (20 at most) while the device is offline or nobody is signed in. At most 30 rows per page load, and the same error twice.
- Never stored: a photo, a file name, the query of a URL, a key, a token, an email address. A message is free text of the browser or a library, with those taken out.
- Not seen: an error that stops the app's script from loading at all (a syntax the browser does not know).

Administrators read the errors in the app: Settings, section Errors (`components/ErrorLogPanel.tsx`): filter, details, copy, delete.

Or as the project owner, in the SQL editor:

```sql
-- The latest errors, with their last steps.
select created_at, app_version, source, name, message, context ->> 'workerStep' as worker_step,
  (select string_agg(s ->> 'step', ' > ' order by (s ->> 'at')::int) from jsonb_array_elements(context -> 'steps') s) as steps,
  context -> 'browser' -> 'has' as browser_has, stack, user_agent
from library.error_logs
order by created_at desc
limit 50;

-- The most frequent ones, over the last 30 days.
select source, name, message, count(*) as times, count(distinct user_id) as users, max(app_version) as version, max(created_at) as last
from library.error_logs
where created_at > now() - interval '30 days'
group by source, name, message
order by times desc;
```

## Catalogue cache

`library.catalogue_pages` keeps the BnF catalogue answers (the SRU requests of the shelf scan), so that a query already asked by anyone comes back at once.

- **What is kept**: the search words read on the spines, as the query, and the public catalogue answer to it. No user id, no email, no user agent: a row is the same for everybody.
- **Who writes**: only the database. `library.keep_catalogue_page()` starts the request with `pg_net` (`net.http_get`, asynchronous, 30 s at most). Each call of `keep_catalogue_page()` and `catalogue_page()` stores the answers that came in (`collect_catalogue_pages()`, private). Members can call the two functions and nothing else: no grant on the table, RLS on with no policy.
- **When an answer is stored**: the app calls `keep_catalogue_page()` for each query, then once more for the last one, 40 s after the last call of the scan. Each call stores every answer that came in, so a scan is kept even though nobody reads it. pg_net keeps its responses about 6 hours; an answer no call collects in that time is lost, and its query is asked again.
- **Limits**: an answer is kept 30 days, an answer with no record 7 days. A pending request older than 2 minutes is lost and asked again. At most 60 requests a minute for everybody (the others are skipped). Each call of `keep_catalogue_page()` deletes the pages older than 30 days, then the oldest pages while the newest 3000 pages, or more than 60 MB of bodies (`pg_column_size`, compressed on disk), are kept. An answer that is not a 200 SRU answer without a search diagnostic, is over 1 MB, or has a `numberOfRecords` of more than 9 digits, is forgotten and can be asked again. A diagnostic inside one record does not fail the search.
- **In the app**: `services/catalogueCache.ts`. A search waits at most 800 ms for the kept answer. After 3 failures in a row (or a 404 before the migration) the app stops asking until the page is reloaded.
- **Empty it**: as the project owner, in the SQL editor: `delete from library.catalogue_pages;`. The next searches fill it again.
- **Never expose `net`.** The `pg_net` tables (`net._http_response`, `net.http_request_queue`) are readable and writable by every role on the Supabase image. `net` must never be added to the exposed schemas (Settings → API → Exposed schemas). Checked on production: `net` answers PGRST106 (not exposed). If pg_net is missing, the cache does nothing and raises no error.

## Sources

Catalogues an administrator adds in the settings (`docs/plans/sources-module.md`). Schema: `library.sources`, `source_secrets`, `source_usage`, `source_answers`.

- **Who reads and writes**: members read `library.sources`; administrators write it (RLS on `library.is_admin()`). `has_key` is set only by `library.set_source_key(source_id, secret)`: a column grant refuses the direct write. An empty secret forgets the key.
- **The key**: `library.source_secrets`, no grant and no policy. It goes only to the hosts it was saved for: changing a host in the definition forgets it (trigger `sources_forget_key`). Only `library.source_request()` sends, and it is private: `source_fetch()` (members, server transport) and `test_source()` (administrators, nothing kept) are the only callers.
- **Addresses**: `https` only, a public DNS name, no port, no user info, no IP literal, no `localhost`, `.local`, `.internal` or `.localhost`. Checked on the template, before `{query}` and `{key}` are replaced. The query and the key are encoded for their place (URL, JSON string, header). A typed `{key}` is not expanded.
- **Limits**: `daily_limit` requests a day for everybody (UTC, counted before the request, `source_limit` when reached). An answer is kept `cache_days` days (0 to 365) when its status is 2xx; a kept answer is returned without a count. Timeout 8 s, answers over 2 000 000 characters are not returned (status 413). A request with no answer returns status 0 and is counted.
- **Test**: `scripts/test-sources-db.sh` starts a disposable `supabase/postgres` container, applies `schema.sql` twice and runs the checks as anon, a member and an administrator. The live request to services.dnb.de runs only when that host answers.
- **Not covered by the test**: the 413 path. A public name that resolves to a private address is not refused: only administrators add addresses.

## Deployment

The frontend deploys to GitHub Pages (custom domain `library.tdouillard.fr`) through `.github/workflows/deploy-pages.yml` on every push to `dev` (or manually). The build reads the repository variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `OAUTH_CLIENT_ID`, and copies `index.html` to `404.html`.

The Edge Function `library-read-shelf` is not deployed by a workflow. Deploy it by hand when its code changes (see [Reading shelf photos with Claude](#reading-shelf-photos-with-claude)).

Other workflows:

- `ci.yml`: lint and unit tests with coverage on pushes to `dev` and on every pull request; publishes the tests and coverage badges (Hub `test-badges` action) from `dev`.
- `db.yml`: tests, then applies `supabase/schema.sql` on merges to `dev` that touch the database files (environment `core-db`).
- `keepalive.yml`: pings the Supabase project every 2 days so the free project is not paused.
