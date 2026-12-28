# AGENTS.md

## Commands
- Install: `npm install` (root; npm workspaces, the only workspace is `frontend/`)
- Run: `npm run dev` (Vite, port 5173; `npm run dev -- -- --port <port> --strictPort` for another port)
- Test: `npm test` (Vitest, must pass before every commit); `npm run test:coverage` writes `frontend/coverage/lcov.info`; `npm run test:ci` also writes `junit.xml` (CI uses it for the Hub test badges)
- Lint / format: `npm run lint` (ESLint); `npm run build` type-checks with `tsc`
- Database: `npm run db:setup` applies `supabase/schema.sql` (needs `SUPABASE_DB_PASSWORD`; never run it against production by accident)

## Stack and layout
- Static React 18 + TypeScript + Vite + Tailwind app in `frontend/`; no backend. Data on the shared Supabase project, schema `library`, through the Hub kit's PostgREST client (`frontend/src/services/hub.ts`, `libraryApi.ts`).
- Sign-in only through the Hub (OAuth 2.1 + PKCE, `hub/kit`); no password form in the app.
- `frontend/src/pages`, `components`, `services`, `auth`, `i18n` (en, fr, de: add every new string to all three).
- `supabase/schema.sql` must stay idempotent. Platform and sign-in details: `docs/platform.md`.
- Tests sit next to the code (`*.test.ts(x)`), jsdom environment, setup in `frontend/src/test/setup.ts`.
- Default branch is `dev`; pushes to `dev` deploy to GitHub Pages (https://library.tdouillard.fr/).

## Conventions
- Default branch is `dev`: branch from `dev`, open PRs into `dev` (there is no `main`).
- Conventional Commits, one topic per PR, PRs against `dev`.
- Every change merged to `dev` updates the changeset in the same PR: add a version at the top of `CHANGELOG.md` (feature = minor, fix = patch; docs, CI and internal changes need none) and set that version in `package.json`, `frontend/package.json` and `package-lock.json`.
- The app's UI is translated, so each new `CHANGELOG.md` entry is translated into `CHANGELOG.fr.md` and `CHANGELOG.de.md` in the same commit or PR: the same versions, dates and sections, and the same number of items in each section (the CI check reads them and shows the "What's new" panel in the app's language).
- No new dependency without a reason in the PR.
- Browser code only reads browser-safe values (`frontend/supabaseEnv.ts`); never expose the whole env.

## Don't
- Don't remove the Hub badge from the README: it lists the repo on the Hub.
- Don't commit secrets (`.env` is git-ignored; `SUPABASE_DB_PASSWORD` lives there).
- Don't switch `package-lock.json` git URLs to `git+ssh://`: CI installs over https.

## Verification
- After a UI change: refresh `screenshots/`.
- Before pushing: `npm run lint`, `npm test`, `npm run build`.
