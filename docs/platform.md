# Platform, sign-in, data and deployment

## Platform

Libray lives in the same Supabase project as the other apps (see [Hub](https://github.com/tdouillard/hub) and `infra/`), in its own schema:

| Where | What |
| --- | --- |
| schema `library` | `books`, `collections`, `collection_books`, `scan_logs`, `library_shares`. The client sends `Accept-Profile` / `Content-Profile: library`. |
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

`supabase/schema.sql` is idempotent; `npm run db:setup` applies it (the `db` workflow does the same on merges to `dev`).

## Deployment

The frontend deploys to GitHub Pages (custom domain `library.tdouillard.fr`) through `.github/workflows/deploy-pages.yml` on every push to `dev` (or manually). The build reads the repository variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `OAUTH_CLIENT_ID`, and copies `index.html` to `404.html`.

Other workflows:

- `ci.yml`: lint and unit tests with coverage on pushes to `dev` and on every pull request; publishes the tests and coverage badges (Hub `test-badges` action) from `dev`.
- `db.yml`: tests, then applies `supabase/schema.sql` on merges to `dev` that touch the database files (environment `core-db`).
- `keepalive.yml`: pings the Supabase project every 2 days so the free project is not paused.
