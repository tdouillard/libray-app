# Scan: keep the photos and the spine pictures

Started 2026-12-28, after a scan of 35 photos on an iPad: the page reloaded by itself during the scan.

## What was wrong

| Seen | Cause |
| --- | --- |
| Most spine pictures gone after the reload | They were kept in `localStorage` (about 5 MB) with the books: the ones that did not fit were dropped |
| The photos not read yet were lost | The queue was only in the memory of the page |
| No way to know which photo a book comes from, nor which photos were done | Neither was recorded |
| The page reloaded | Not proven. Nothing in the app reloads it, so probably iPadOS closed the page for its memory. Two costs grow with the batch: the draft, rewritten up to a dozen times per change once the storage is full, and the reader's workers, whose WebAssembly memory never shrinks |

## Plan

1. `services/scanStore.ts`: the photos and the spine pictures in IndexedDB (Dexie, already a dependency)
2. `useScanBatch`: the spine pictures go to the store, the draft keeps only the books. A picture stays in the draft until the store has it
3. `useShelfQueue`: each photo is kept before it is read, with its lot, its number and its status. After a reload the photos not finished can be resumed, when the user asks: a photo that crashes the page must not crash it in a loop
4. Memory: the photo is measured during its turn, not next to the reading of another one; the workers are restarted every few photos
5. Page: "Lot 1 · Photo 12" on each book (opens the photo), and the list of the photos with their status

`fake-indexeddb` (development only) is there because jsdom has no IndexedDB.

## Checked

- Built app in Chrome and in WebKit (Linux), made-up account, no network, generated shelf photos of 12 megapixels: page reloaded in the middle of the scan, then resumed. Every book came back with its spine picture and its photo number, none twice.
- Not checked: the memory on a real iPad. The number of photos between two restarts of the workers (`PHOTOS_PER_POOL`) is a guess.
- The pictures lost before this version cannot be found again, and the books scanned before it have no photo number.
