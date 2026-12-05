# Libray

A personal library manager for books, BD (comics) and manga. Track what you own, are reading, have lent out or want to buy, organise items into collections, and add whole shelves quickly by scanning barcodes or photographing a shelf.

## Screenshots

| Library | Collections |
| --- | --- |
| ![Library](docs/screenshots/library.jpg) | ![Collections](docs/screenshots/collections.jpg) |

| Batch scan |
| --- |
| ![Batch scan](docs/screenshots/batch-scan.jpg) |

> Captured with demo data. The camera area shows "No camera" because the capture machine had no webcam; the books were added with the ISBN field.

## Features

- **Library**: cover grid or list view, full-text search (title, author, tag, press `/` to focus), sorting, and filters by status (owned, reading, borrowed, wishlist) and kind (Book, BD, Manga). Detail modal with metadata refresh and cover lookup.
- **Collections**: group items by theme, series, author or wishlist.
- **Batch scan**: scan ISBN barcodes with the camera (`barcode-detector` / `zxing-wasm`), type an ISBN, or upload a **shelf photo**: spines are read in the browser with Tesseract.js and matched to ISBNs through Open Library. Scanned items land in a review list before being added.
- **Accounts**: email/password sign-in, password reset, email change, avatar, language and account deletion.
- **Admin tools**: scan failure log for diagnosing bad scans.
- **i18n**: English, French and German.
- **Dark theme** UI.

## Technology Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Radix UI
- **Auth and data**: [Supabase](https://supabase.com) (email/password auth, Postgres with owner-only Row Level Security, storage for avatars). The frontend talks to Supabase directly through a small `fetch` client (`frontend/src/services/supabase.ts`).
- **Tests**: Vitest and Testing Library
- **Deployment**: GitHub Pages via GitHub Actions
- **Legacy**: an Express + Drizzle backend and Docker Compose setup remain in the repo but are no longer used by the frontend (the backend still provides the `db:setup` script). They can be deleted (or `db:setup` moved to a small `scripts/` folder) once the migration is done: see the manual steps in `infra/IMPLEMENTATION.md`.
- **Package management**: npm workspaces

More detail in [docs/technology-decisions.md](docs/technology-decisions.md).

## Project Structure

```
libray-app/
├── frontend/
│   └── src/
│       ├── pages/        # Books, Collections, Batch scan, Account, Login, Admin scan logs
│       ├── components/   # Book cards/rows, detail modal, barcode scanner, profile menu...
│       ├── services/     # Supabase client, library API, ISBN, covers, book lookup, shelf reader
│       ├── auth/         # Auth context, language sync
│       ├── i18n/         # en / fr / de dictionaries
│       └── data/         # Mock data
├── supabase/schema.sql   # Tables, Row Level Security, avatar storage policies
├── backend/              # Legacy Express API + db:setup script that applies supabase/schema.sql
├── shared/               # Shared types
├── docs/                 # Documentation and screenshots
├── mockups/              # Static HTML design mockups
└── .github/workflows/    # deploy-pages.yml (frontend), db.yml (schema)
```

## One Supabase project

Libray lives in the **same Supabase project as expense-split** (the "core" or "platform" project), in its own schema:

| Where | What |
| --- | --- |
| schema `library` | `books`, `collections`, `collection_books`, `scan_logs`, `library_shares` (`supabase/schema.sql`). The front-end sends `Accept-Profile` / `Content-Profile: library`; `profiles` and the `delete_my_account` RPC are in `public` and are sent there per call. |
| schema `ciam` (not exposed) | apps, groups, user rules, domains: who may use which app |
| `public` | shared `profiles`, `delete_my_account()`, the `avatars` bucket (all platform-owned), `has_app()` / `app_role()` |
| `public.keepalive` | keep-alive objects for the old project B; harmless in A. `.github/workflows/keepalive.yml` keeps B awake until it is deleted, then remove it |

**Access.** The token carries `app_access` (for example `{"library":"member"}`). Every policy in `library` starts with `public.has_app('library')`, so a user without the `library` app gets empty results, and the app shows a *No access to Library* page. `library.is_admin()` is true for `app_access.library = 'admin'` (the scan log). The old `admins` table is gone. By default every account has `library` (`ciam.apps.default_access = 'allow'`); change it, or add a deny rule for one person, in the Access section of the expense-split Administration tab (platform administrators only). Changes apply at the next token refresh (15 minutes).

**Sharing.** `library.shared_library(token)` stays callable without an account: the share page works signed out.

**Platform prerequisite.** The platform repo (`infra/`) must have applied `ciam.sql`, `shared.sql` and `admin.sql` to project A, enabled the token hook, and *Exposed schemas* must list `library`. `supabase/schema.sql` refuses to run otherwise.

**Moving from the old project.** The old libray-app project (B) is replaced by project A. `infra/scripts/migrate-library.js` copies users (by email; same password), books, collections, scan logs, shares, former admins and avatars. The repository variables `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` switch to project A only at cut-over. Order of operations: see `infra/IMPLEMENTATION.md`.

## Prerequisites

- Node.js 20+
- npm 10+
- The shared Supabase project ("project A", free tier). See [One Supabase project](#one-supabase-project) below.

## Quick Start

1. **Install dependencies**
   ```bash
   npm install --workspaces
   ```

2. **Configure Supabase**: copy the root template and fill it in.
   ```bash
   cp .env.example .env
   ```
   | Variable | Used by | Purpose |
   | --- | --- | --- |
   | `SUPABASE_URL` | frontend | Project URL |
   | `SUPABASE_PUBLISHABLE_KEY` | frontend | Publishable (anon) key |
   | `SUPABASE_DB_PASSWORD` | `db:setup` only | Database password, never exposed to the browser |
   | `SUPABASE_DB_HOST`, `SUPABASE_DB_PORT`, `SUPABASE_DB_USER` | `db:setup` (optional) | Pooler connection (`postgres.<project-ref>`) |

3. **Create the tables**
   ```bash
   npm run db:setup -w backend
   ```
   This applies `supabase/schema.sql` (safe to run repeatedly) to the project the `.env` points at (project A). Set `ADMIN_EMAILS` (comma separated) to give accounts the `library` admin role in the platform access tables.

4. **Create your account** in the Supabase dashboard (Authentication > Users > Add user). The app only offers sign-in, no sign-up. New accounts get `library` by default.

5. **Add redirect URLs** for password-reset and email-change links in Supabase (Authentication > URL Configuration), for example `http://localhost:5173/` and your GitHub Pages URL.

6. **Run the app**
   ```bash
   npm run dev -w frontend
   ```
   Open http://localhost:5173.

See [docs/environment.md](docs/environment.md) for details.

## Scripts

```bash
# Frontend
npm run dev -w frontend       # Vite dev server
npm run build -w frontend     # Type-check and production build
npm run preview -w frontend   # Preview the production build
npm run test -w frontend      # Vitest
npm run lint -w frontend      # ESLint

# Database
npm run db:setup -w backend   # Apply supabase/schema.sql to your Supabase project

# Root (all workspaces)
npm run build
npm run test
npm run lint
```

## Data Model

All tables are in schema `library`, belong to the signed-in user and are protected by Row Level Security that also requires the `library` app (see `supabase/schema.sql`).

- **books**: `id`, `kind` (Book / BD / Manga), `isbn`, `title`, `author`, `year`, `status` (owned / wishlist / reading / borrowed), `description`, `tags`, `cover`, `rating`, `created_at`
- **collections**: `id`, `name`, `description`, `accent`, `type` (Default / Series / Author / Theme / Wishlist), `created_at`
- **collection_books**: link table between collections and books

## Deployment

The frontend deploys to GitHub Pages through `.github/workflows/deploy-pages.yml` on every push to `dev` (or manually via `workflow_dispatch`).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
