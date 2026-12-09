# Smart collections — implementation plan

Mockups: `mockups/collections-smart.html` (index), `mockups/collection-detail.html` (one collection),
`mockups/collections-redesign.html` (card / cover look).

## Decisions

| Topic | Decision |
| --- | --- |
| Where auto collections live | Derived in the browser from the book list on every render. Never stored in the database, so no schema change. |
| Groupings | series, author, artist, publisher, imprint (`editorCollection`), tag, plus saved ("manual") collections. |
| Thresholds | ≥ 2 books; publisher and tag ≥ 3. Editable in settings, never below 2. |
| Tag grouping | Off by default. |
| Default view | Series. View, sort and layout remembered on the device. |
| Series membership | A book joins a series only if it has a volume or an original title. Key = normalized original title, else the title with the volume stripped. Name = most frequent (volume-less) local title. |
| Author / artist | Book: `author`. BD / Manga: `writer` and `artist` (or `author` when both are empty); one book can be in two author collections. An artist collection whose book set equals the author collection with the same key is dropped. Activity lines name the grouping. |
| Wishlist | Wishlist books do not count by default (setting). |
| Spelling variants | Keys are case, accent, punctuation and whitespace insensitive (`seriesKey`). Merged spellings are listed on the card. |
| Saved vs auto | A saved collection whose normalized name equals an auto collection's key shadows it (saved wins). "Convert to manual" saves the auto collection (type from `GROUPING_TO_TYPE`), which then shadows it. |
| Legacy Series sync | `useLibraryData` no longer creates Series collections; it still completes the saved ones that exist. |
| Per-collection choices (pin, hide, rename), settings, activity | `localStorage` on the device (keys `libray.autoCollections.settings`, `.prefs`, `.snapshot`, `.activity`). Moving them to the database is a follow-up. |
| Series totals | From APIs: AniList `volumes` / `status` for manga (through the shared `anilistSlot` queue), Wikidata (P2635 "number of parts of this work", P1113 "number of episodes" not used) for BD and books, then "unknown". Cached in `localStorage` (`libray.seriesTotals`): 30 days, 7 days when ongoing or unknown. The user can type a total, which wins. |
| Routes | `/collections` (index) and `/collections/:id` where id is a saved uuid or an auto id `grouping:key` (URL-encoded). |

## Shared contracts (already in the repo)

- `src/collections/types.ts` — every shared type.
- Stubs with final signatures: `services/autoCollections.ts`, `hooks/useAutoCollections.ts`,
  `services/seriesTotals.ts`, `hooks/useSeriesTotals.ts`, `components/collections/{DesignedCover,CoverMosaic}.tsx`,
  `components/collections/accent.ts`, `pages/CollectionDetailPage.tsx`.
- `useLibraryData` now also returns `updateCollection`, `deleteCollection`, `addBooksToCollection`,
  `removeBooksFromCollection` (done).
- i18n: each workstream owns one file in `src/i18n/parts/` (`en`, `fr`, `de`; keys start with `collections.`).
  They are already spread into `en.ts`, `fr.ts`, `de.ts`.

## Workstreams (parallel)

| | Owner files | Depends on |
| --- | --- | --- |
| A — grouping engine | `services/autoCollections.ts` (+ test), `hooks/useAutoCollections.ts` | contracts |
| B — series totals | `services/seriesTotals.ts` (+ test), `hooks/useSeriesTotals.ts` | contracts |
| C — covers | `components/collections/{DesignedCover,CoverMosaic}.tsx`, `accent.ts`, `i18n/parts/collectionsShared.ts` | contracts |
| D — index page | `pages/CollectionsPage.tsx`, `components/collections/*` new files prefixed `Index…`/listed in its brief, `i18n/parts/collectionsIndex.ts`, delete `components/CollectionCard.tsx` | A, B, C signatures |
| E — detail page | `pages/CollectionDetailPage.tsx`, `components/collections/{VolumeTracker,AddBooksDrawer,EditCollectionModal}.tsx`, `i18n/parts/collectionDetail.ts` | A, B, C signatures |

Integration (after all): `npx tsc --noEmit`, `npx vitest run`, `npm run lint`, click-through in the dev server.

## Out of scope / follow-ups

- Persisting pins, hides, renames and settings in the database (sync across devices).
- Splitting merged spellings by hand (alias editor is read-only).
- Shelf view on the detail page (grid and list only).
