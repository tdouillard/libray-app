# Libray

A personal library manager for books, BD (comics) and manga. Track what you own, are reading, have lent out or want to buy, group items into collections, and add whole shelves by scanning barcodes or photographing a shelf.

| Library | Collections |
| --- | --- |
| ![Library](docs/screenshots/library.png) | ![Collections](docs/screenshots/collections.png) |

## Features

- **Library**: cover grid or list, full-text search (title, author, tag; `/` to focus), sorting, filters by status (owned, reading, borrowed, wishlist) and kind (Book, BD, Manga), detail modal with metadata refresh and cover lookup.
- **Collections**: group items by theme, series, author or wishlist.
- **Batch scan**: scan ISBN barcodes with the camera, type an ISBN, or upload a **shelf photo** (spines are read in the browser with Tesseract.js and matched to ISBNs through Open Library). Scans go to a review list before being added.
- **Accounts**: single sign-on through the [Hub](https://github.com/tdouillard/hub) (no password form in the app); the Account page keeps name, language, email change, password, other sessions, avatar and account deletion. An admin view lists scan failures.
- English, French, German; dark UI.

## Stack

React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Radix UI. Sign-in through the Hub kit (OAuth 2.1 + PKCE). Data on [Supabase](https://supabase.com) (Postgres with owner-only RLS, storage for avatars) through a small `fetch` client (`frontend/src/services/supabase.ts`). Tests with Vitest and Testing Library. Deployed to GitHub Pages by GitHub Actions. More in [docs/technology-decisions.md](docs/technology-decisions.md).

```
frontend/src/   pages, components, services (Supabase, library API, ISBN, covers, shelf reader), auth, i18n
supabase/       schema.sql: tables, RLS, avatar storage policies
scripts/        setup-db.mjs: applies the schema (+ ADMIN_EMAILS)
docs/           documentation and screenshots
mockups/        static HTML design mockups
```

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

## Quick start

Requires Node.js 20+ and the shared Supabase project.

```bash
npm install --workspaces
cp .env.example .env        # fill in the variables below
npm run db:setup            # applies supabase/schema.sql (safe to repeat)
npm run dev -w frontend     # http://localhost:5173
```

| Variable | Used by | Purpose |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | frontend | Project URL and publishable key |
| `SUPABASE_DB_PASSWORD` | `db:setup` only | Never exposed to the browser |
| `SUPABASE_DB_HOST`, `_PORT`, `_USER` | `db:setup` (optional) | Pooler connection |
| `VITE_OAUTH_CLIENT_ID` | frontend | Libray's public OAuth client id on the Hub. **Empty = no sign-in** |
| `VITE_HUB_URL` | frontend (optional) | Hub URL, default `https://hub.tdouillard.fr/` |
| `ADMIN_EMAILS` | `db:setup` (optional) | Comma-separated accounts given the `library` admin role |

Accounts live on the Hub. Add `http://localhost:5173/` and your Pages URL as redirect URLs for email-change links. Details in [docs/environment.md](docs/environment.md).

```bash
npm run build -w frontend     # type-check and production build
npm run test -w frontend      # Vitest
npm run lint -w frontend      # ESLint
```

## Sign-in through the Hub

The app uses the Hub kit (`hub/kit`, `npm install github:tdouillard/hub#semver:^0.2.0` in `frontend/`): OAuth 2.1 authorization code + PKCE with Supabase Auth as the OAuth server and the Hub as consent page.

1. `auth.signIn()` stores a PKCE verifier and `state` in `sessionStorage` and opens `{SUPABASE_URL}/auth/v1/oauth/authorize` with `redirect_uri = <app origin>/auth/callback.html`.
2. The Hub signs the user in if needed and checks `library` access. Without access the browser comes back with `error=access_denied`.
3. `auth/callback.html` (static page from the kit, `frontend/public/auth/callback.html`) checks `state`, exchanges the one-time code at `/auth/v1/oauth/token`, and opens the wanted page. The session is stored under `libray.session`; access and the admin role come from the token's `app_access.library` and follow each refresh.
4. `auth.signOut()` ends the session, then goes to the Hub's `/signout/` page, which shows the sign-in card and brings the user back to the app.

Register the OAuth client as public (no secret) with the redirect URIs `https://library.tdouillard.fr/auth/callback.html` and `http://localhost:5173/auth/callback.html`. For GitHub Pages, set the repository variable `OAUTH_CLIENT_ID` (mapped in `deploy-pages.yml`). The build writes `config.js` and copies the kit scripts to `vendor/hub-kit/` (`frontend/hubAssets.ts`).

## Data model

All tables are in schema `library`, owned by the signed-in user and protected by RLS that also requires the `library` app.

- **books**: `kind` (Book / BD / Manga), `isbn`, `title`, `author`, `year`, `status` (owned / wishlist / reading / borrowed), `description`, `tags`, `cover`, `rating`
- **collections**: `name`, `description`, `accent`, `type` (Default / Series / Author / Theme / Wishlist)
- **collection_books**: link table

## Deployment and contributing

The frontend deploys to GitHub Pages through `.github/workflows/deploy-pages.yml` on every push to `dev` (or manually). The build reads the repository variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `OAUTH_CLIENT_ID`, and copies `index.html` to `404.html`. See [CONTRIBUTING.md](CONTRIBUTING.md). License: MIT.
