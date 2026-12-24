# Platform, sign-in, data and deployment

## Platform

Libray lives in the same Supabase project as the other apps (see [Hub](https://github.com/tdouillard/hub) and `infra/`), in its own schema:

| Where | What |
| --- | --- |
| schema `library` | `books`, `collections`, `collection_books`, `scan_logs`, `library_shares`, `ai_usage`. The client sends `Accept-Profile` / `Content-Profile: library`. |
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

## Deployment

The frontend deploys to GitHub Pages (custom domain `library.tdouillard.fr`) through `.github/workflows/deploy-pages.yml` on every push to `dev` (or manually). The build reads the repository variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `OAUTH_CLIENT_ID`, and copies `index.html` to `404.html`.

The Edge Function `library-read-shelf` is not deployed by a workflow. Deploy it by hand when its code changes (see [Reading shelf photos with Claude](#reading-shelf-photos-with-claude)).

Other workflows:

- `ci.yml`: lint and unit tests with coverage on pushes to `dev` and on every pull request; publishes the tests and coverage badges (Hub `test-badges` action) from `dev`.
- `db.yml`: tests, then applies `supabase/schema.sql` on merges to `dev` that touch the database files (environment `core-db`).
- `keepalive.yml`: pings the Supabase project every 2 days so the free project is not paused.
