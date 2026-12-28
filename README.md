# Libray

[![Hub](https://img.shields.io/badge/listed%20on-Hub-5b6cff)](https://tdouillard.github.io/hub/)
[![tests](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftdouillard%2Flibray-app%2Fbadges%2Ftests.json)](https://github.com/tdouillard/libray-app/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftdouillard%2Flibray-app%2Fbadges%2Fcoverage.json)](https://github.com/tdouillard/libray-app/actions/workflows/ci.yml)
[![CI](https://github.com/tdouillard/libray-app/actions/workflows/ci.yml/badge.svg)](https://github.com/tdouillard/libray-app/actions/workflows/ci.yml)

The family Library app: a personal library manager for books, BD (comics) and manga. Track what you own, are reading, have lent out or want to buy, let collections build themselves, and add whole shelves by scanning barcodes or photographing a shelf. Sign-in goes through the Hub.

**Live:** https://library.tdouillard.fr/

## Screenshots

| Library | Collections | Sources (administrators) |
|---|---|---|
| ![Library](screenshots/library.png) | ![Collections](screenshots/collections.png) | ![Sources](screenshots/sources.png) |

## Features

- **Library**: cover grid, list or shelf view, accent-free search (title, author, publisher, tag, ISBN; `/` to focus), sorting, filters by status (owned, reading, borrowed, wishlist) and kind (Book, BD, Manga) kept in the address, bulk changes with undo, and a book window to edit details, rate, refresh metadata and step through a series.
- **Collections**: built automatically from series, author, artist, publisher, imprint or tag, plus saved collections (theme, series, wishlist) and a volume tracker for series.
- **Batch scan**: scan ISBN barcodes with the camera, type an ISBN, or upload a **shelf photo** (spines are found and read in the browser by small neural networks and matched to ISBNs through the BnF, then Open Library; when several editions fit, you pick yours). Scans go to a review list before being added, where any book can be replaced by a search (BnF, Open Library, swisscovery, Inventaire) or by its barcode.
- **Statistics**: kinds, top authors, publishers and tags, decades, ratings, books added per month, series with gaps.
- **Import and export**: CSV or JSON backup out; CSV, JSON backup or Goodreads export in, with a preview.
- **Sharing**: share links open a read-only view of the library, without an account.
- **Accounts**: single sign-on through the [Hub](https://github.com/tdouillard/hub) (no password form in the app); the Account page keeps name, language, email change, password, other sessions, avatar and account deletion. An admin view lists scan failures.
- **What's new**: the version at the bottom of the settings page opens the changes of each version, in the app's language (English, French or German); a dot marks the versions not yet seen.
- English, French, German.

## Getting started

### Prerequisites

- Node 22+
- For real data: access to the shared Supabase project and Libray's OAuth client id on the Hub. Without them the app starts but only shows the sign-in page with a "Supabase is not configured" notice.

### Setup

```sh
git clone https://github.com/tdouillard/libray-app.git
cd libray-app
npm install                 # installs the frontend workspace too
cp .env.example .env        # fill in the variables below
npm run db:setup            # applies supabase/schema.sql to the shared project (safe to repeat)
```

### Run

```sh
npm run dev                 # http://localhost:5173
npm run build               # type-check and production build (frontend/dist)
```

### Test

```sh
npm test                    # unit tests (Vitest + Testing Library)
npm run test:coverage       # same, with coverage (frontend/coverage/lcov.info)
npm run lint                # ESLint
```

### Configuration

Read from the repo-root `.env` (see `.env.example`) or from the process environment. The frontend build only picks up the browser-safe values (`frontend/supabaseEnv.ts`).

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | yes | Project URL of the shared Supabase project |
| `SUPABASE_PUBLISHABLE_KEY` | yes | Publishable key (frontend) |
| `SUPABASE_DB_PASSWORD` | for `db:setup` | Database password. Never exposed to the browser |
| `SUPABASE_DB_HOST`, `SUPABASE_DB_PORT`, `SUPABASE_DB_USER` | no | Pooler connection for `db:setup` |
| `VITE_OAUTH_CLIENT_ID` | for sign-in | Libray's public OAuth client id on the Hub. Empty = no sign-in |
| `VITE_HUB_URL` | no | Hub URL, default `https://hub.tdouillard.fr/` |
| `ADMIN_EMAILS` | no | Comma-separated accounts given the `library` admin role by `db:setup` |

GitHub Pages reads the repository variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `OAUTH_CLIENT_ID`. Platform, sign-in flow, data model and deployment: [docs/platform.md](docs/platform.md). More on the environment: [docs/environment.md](docs/environment.md).

## Project structure

```
frontend/src/   pages, components, services (Hub kit client, library API, ISBN, covers, shelf reader), auth, i18n
frontend/public/auth/callback.html   OAuth callback page from the Hub kit
supabase/       schema.sql: tables, RLS, avatar storage policies, daily AI quota; functions/library-read-shelf: Edge Function that reads shelf photos with the shared key
scripts/        setup-db.mjs: applies the schema (+ ADMIN_EMAILS)
docs/           documentation (platform, environment, technology decisions, plans)
mockups/        static HTML design mockups
screenshots/    README screenshots
```

Stack: React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Radix UI, the Hub kit (OAuth 2.1 + PKCE), Supabase (Postgres with RLS, storage), Vitest. See [docs/technology-decisions.md](docs/technology-decisions.md).

## Contributing

1. Create a branch from `dev`: `feat/<topic>` or `fix/<topic>`.
2. `npm test` passes and coverage does not drop.
3. Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`).
4. Open a PR against `dev` with a short description, and a screenshot for UI changes.

Details in [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents: see [AGENTS.md](AGENTS.md).

## License

No license file in the repository yet.
