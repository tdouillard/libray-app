# Contributing

## Development setup

See the [README](README.md#getting-started) and [docs/setup.md](docs/setup.md). Coding agents: [AGENTS.md](AGENTS.md).

## Branch naming

Branch from `dev` (the default branch):

- `feat/<topic>` - New features
- `fix/<topic>` - Bug fixes
- `docs/<topic>` - Documentation updates
- `refactor/<topic>` - Code refactoring
- `chore/<topic>` - Maintenance

## Commit messages

Follow Conventional Commits:

```
feat: add new feature
fix: fix bug
docs: update documentation
refactor: refactor code
test: add tests
chore: maintenance tasks
```

## Pull request process

1. Create a branch from `dev`.
2. Make your changes, one topic per PR.
3. Run `npm run lint`, `npm test` and `npm run build`.
4. Open a PR against `dev` with a clear description, and a screenshot for UI changes (refresh `screenshots/` when the main screens change).
5. CI (`ci.yml`) must pass: lint and unit tests with coverage. It then publishes the tests and coverage badges in the README (Hub test badges, see below).
6. Get code review approval, then merge to `dev` (which deploys to GitHub Pages).

## Code style

### TypeScript

- Use strict mode
- No `any` types
- Prefer interfaces over types for objects
- Document complex logic with comments

### React

- Functional components only
- Use hooks for state management
- Keep components under 200 lines

### i18n

- Every user-facing string goes through `frontend/src/i18n` and exists in English, French and German.
- Each new `CHANGELOG.md` entry is also translated into `CHANGELOG.fr.md` and `CHANGELOG.de.md` in the same PR: the same versions, dates and sections, and the same number of items in each section (the CI check compares them).

## Testing

- Write tests for new features, next to the code (`*.test.ts(x)`)
- Coverage must not drop (`npm run test:coverage`; the tests and coverage badges in the README show the last run on `dev`, and the CI job summary shows it on each PR)
- Test edge cases
- Use descriptive test names

```bash
npm test
npm run test:coverage
```

## Documentation

- Update README.md for user-facing changes
- Update docs/ for architectural changes (platform, sign-in, data model: [docs/platform.md](docs/platform.md))
- Add JSDoc comments for public APIs

## Database changes

When modifying the database schema:

1. Edit `supabase/schema.sql` (it must stay idempotent: safe to run repeatedly)
2. Apply it with `npm run db:setup` (the `db` workflow does the same on merges to `dev`)
3. Update the frontend services and tests that touch the changed tables
4. Commit the schema with the code that needs it

## Release process

1. Add the version to `CHANGELOG.md`, translate its entries into `CHANGELOG.fr.md` and `CHANGELOG.de.md`, and set the version in `package.json`, `frontend/package.json` and `package-lock.json`
2. Update documentation
3. Tag the release on GitHub
4. Merging to `dev` deploys to production (https://library.tdouillard.fr/)

## Secrets

Never commit `.env` or any secret. The frontend only receives the browser-safe values (URL, publishable key, OAuth client id, Hub URL).

## Questions?

Open an issue or contact the maintainers.

## Code of conduct

Be respectful and inclusive. Harassment will not be tolerated.
