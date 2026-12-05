# Setup Steps

Libray is a static React app that talks to Supabase directly. There is no backend or Docker setup any more
(the Express backend was removed on 2026-12-05).

## 1. Clone and install

```bash
git clone https://github.com/tdouillard/libray-app.git
cd libray-app
npm install
```

## 2. Configure the environment

Copy `.env.example` to `.env` at the repo root and fill it in (see [environment.md](environment.md)).

## 3. Database

```bash
npm run db:setup
```

This applies `supabase/schema.sql` to the Supabase project the `.env` points at. It needs the platform
schema (infra repo) to be applied first.

## 4. Start the app

```bash
npm run dev -w frontend
```

Open http://localhost:5173.

## Troubleshooting

- Database connection issues: check `SUPABASE_URL`, `SUPABASE_DB_PASSWORD` and, for the pooler, `SUPABASE_DB_HOST` / `SUPABASE_DB_USER` in `.env`.
- Port 5173 in use: change it in `frontend/vite.config.ts`.
- Module not found: run `npm install` at the repo root.

See [README.md](../README.md) for the overview.
