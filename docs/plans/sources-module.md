# Sources module: add a catalogue from the admin settings

## Goal

An administrator adds any catalogue (JSON, XML or CSV, with or without a key) in 3 steps in the settings, and switches
every source on or off, the built-in ones too. No code, no deployment, no key in the browser.

## The 3 steps

1. **Connect**: start from a template (or empty), give the name, the address and the key.
2. **Test**: type an ISBN, words or a series. The app shows the books it read; the fields it could not place are chosen
   in lists filled from the answer itself.
3. **Switch on**: daily limit, how long answers are kept, save.

## Parts

| Part | File | Role |
| --- | --- | --- |
| Contract | `services/sources/types.ts` | The definition of a source, as data |
| Registry | `services/sources/registry.ts` | The only list of sources; on / off |
| Engine | `services/sources/readAnswer.ts` | Answer (JSON, XML, CSV) + paths = records. Suggests the paths |
| Requests | `services/sources/custom.ts` | Browser or database; shapes for the app |
| Templates | `services/sources/templates.ts` | Ready definitions, data only |
| Admin calls | `services/sources/admin.ts` | Save, switch, delete, set the key |
| Database | `supabase/schema.sql` | `sources`, `source_secrets`, `source_usage`, `source_answers`, `source_fetch`, `test_source`, `set_source_key` |
| Screen | `components/sources/` | List with switches, 3-step form |

## Fields of each answer

`OPERATION_FIELDS` (`types.ts`) says which fields the app uses in each answer: the main ones (shown), the ones that
complete them (under Advanced) and the required ones. The form, the suggestion and the check read this table only.

## Paths

One syntax for the three formats. XML is first turned into objects (attributes and child elements by local name, text as
`#text`), a CSV row is an object keyed by its header.

- `a.b.c`: names one after the other. Lists are flattened, there is no index.
- `a[k=v].b`: only the elements of `a` whose `k` is `v`: `datafield[tag=245].subfield[code=a]`,
  `industryIdentifiers[type=ISBN_13].identifier`.
- `a|b`: the first path that has a value.

## Database

- `library.sources (id text pk, name, enabled, definition jsonb null, daily_limit int null, cache_days int, has_key bool, created_at)`:
  library users read, administrators write.
- `library.source_secrets (source_id pk, secret)`: no grant, no policy. Written by `set_source_key(source_id, secret)`.
- `library.source_usage (source_id, day, requests)` and `library.source_answers (source_id, key, status, body, fetched_at)`: no grant.
- `source_fetch(source_id, capability, query) returns jsonb {status, body}`: library users. Kept answer, else limit, else request.
- `test_source(definition, capability, query, secret, source_id) returns jsonb {status, body}`: administrators. Nothing kept.
- Both send through one private function. A stored key only goes to the hosts it was saved for: changing a host in the
  definition forgets the key.

## Where the sources are used

ISBN lookup, typed search and series totals. Sources added by an administrator come after the built-in ones and fill what
is missing. The shelf photo search respects the switches but does not ask the added sources yet: it sends many requests.
