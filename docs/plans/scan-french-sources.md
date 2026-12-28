# Scan: French sources, sharper labels, replacing a book

Work journal, started 2026-12-27 23:31. Times are local. An entry is written when something is done or learnt.

## What was wrong (from five screenshots of a real scan)

| Seen | Cause |
| --- | --- |
| Labels are blurry | The spine picture is saved 44 px high (`IMAGE_HEIGHT`), then stretched on a phone screen that needs about 150 |
| "LABYRINTHES": Franck Thilliez not offered | Only the first 20 of 1520 BnF records are looked at. The author, on two small rows, was not read |
| "labyrinthes frank thilliez" (sic) typed | The BnF wants every word exact ("Franck"): 0 records, then up to 5 requests one after the other. Found here in 5 s; not on a slow phone. The large-print edition comes first |
| "ANNA STUART" gives Roy Stuart | Only the author was read: the books of that author are never asked for |
| "CAnt de perche" selected "Le Perche" as sure | Wrong: "cant" is left unexplained. It must be a question |
| No way to replace a book | The search field is only shown while choosing, and no barcode can be scanned for one row |

## Sources tried (from the browser's point of view)

| Source | Result |
| --- | --- |
| Inventaire.io (free software, CC0) | Used: allows browser calls, tolerant search, good on French novels and comics |
| swisscovery SRU (Swiss libraries, many French books) | Used: allows browser calls, about 1 s |
| IdRef (authors of the French universities) | Used: allows browser calls, finds a misspelt author |
| Sudoc SRU | Knows the books, but does not allow browser calls: needs a proxy in the database |
| leslibraires.fr search | No: its robots.txt forbids `/recherche/` |
| Bedetheque, epagine | No: closed to programs (Cloudflare) |
| Google Books | No: the shared free quota is used up |
| Internet Archive, Wikidata, Open Library | Do not know "Labyrinthes" by Franck Thilliez |

## Plan

1. Sources: Inventaire.io, swisscovery, IdRef
2. Search: every catalogue at once, misspelt authors, books of an author, no false "sure"
3. Review list: sharp labels, search or scan a barcode to replace any book
4. Reading: two-row authors, blurred text, measured on our own photos (`ml/eval_own.py`)
5. Measure again, then improve what is still wrong

## Journal

- 23:31 Read the scan code, tried 15 sources, replayed the texts of the screenshots against the real catalogues.
- 23:33 Causes found (table above). Contracts shared by the steps: `services/catalogueSearch.ts`, `services/sources/types.ts`.
- 23:36 Four pieces of work started side by side, each on its own branch: sources (`feat/scan-sources`), search and ranking (`feat/scan-search`), replacing a book and sharp labels (`feat/scan-replace`), reading of blurred text (`feat/scan-reading`).
- 23:36 Mistake, put right before anything was pushed: the shared contract first overwrote `services/bookSearch.ts`, which already existed. Restored; the contract is `services/catalogueSearch.ts`.
- 23:39 Starting point measured with `ml/search_eval.ts` (15 texts of the screenshots, real catalogues): 9 selected right, 1 first in the list, 4 missing or not first (LABYRINTHES, ANNA STUART, the 100 planches misread, Natation), 1 selected wrong (CAnt de perche). 2 to 17 s per text.
- 00:04 (28/12) First version of the search reviewed. Better: 1 to 2 s when the book is known, Pocket before the large print, Anna Stuart's novels offered, "Le Perche" no longer selected. Not merged, sent back: FIDJI is no longer selected (spines print surnames only), and typing "harry potter" lists only the books of a historian with that name.
- 00:06 Sources written (Inventaire, swisscovery, IdRef), tested on 9 texts and 3 authors. swisscovery answers in 1 to 2 s. Inventaire blocks a client for 30 minutes after about 20 searches (429): it becomes a last resort, asked only when the others have nothing good, and left alone while it is blocked. Sent back for that. Neither source knows "Fidji".
- 00:10 Sources finished and joined to `feat/french-sources`: Inventaire pauses for 30 minutes when it is blocked and keeps its answers. Next: plug them in the typed search once its corrections are back.
- 00:18 Replacing a book and sharp labels reviewed on phone screenshots: good. Labels go from 44 px to 80 px high (median; up to 160), about 7 KB each. Sent back for one thing: the page's camera must stop while the dialog is open. Idea seen on the way: "VALERIE PERRN" gives books called "Valérie"; the scan could ask IdRef for the author too.
- 00:19 Replacing a book and sharp labels joined to `feat/french-sources` (1388 tests pass). The dialog needs the new search before it can go to `dev`.
- 00:29 Search corrected and joined, new sources plugged in. `ml/search_eval.ts`: 9 selected right, 0 wrong (1 before), 3 first in the list (LABYRINTHES and ANNA STUART were missing), 1 offered, 1 missing (the 100 planches, badly misread). Replay of 93 spines: 74 right, 1 wrong, as before.
- 00:29 Checked in a phone-sized browser with the real catalogues: "labyrinthes frank thilliez" gives Pocket first, everything answered in 3.5 s, one tap replaces the book. 1420 tests pass. Version 0.46.0 goes to `dev`.
- 00:33 0.46.0 is live on library.tdouillard.fr (CI and deployment passed, version read in the served script).
- 00:32 Next round started: misread authors during the photo scan ("VALERIE PERRN"), Natation, the 100 planches, "Compostelle CHEMINS DE". The reading of blurred spines is still being measured.
- 00:37 Reading of blurred text measured on 16 labelled photos (431 titles, 309 read). Splitting two rows, more contrast, sharpening, a bigger picture, lower thresholds: at most 3 titles more, within the noise, with more wrong letters or 2.7 times the time. Nothing kept. The cause is elsewhere: of 122 spines not read, 69 have a missing or badly placed box, 6 are blurred, 2 lack contrast.
- 00:37 Next: train a better spine detector, judged only on photos it was not trained on.
- 02:02 Misread authors, cut words and subtitles done. 20 texts on the real catalogues: 12 selected right, 6 first in the list, 0 wrong, 1 missing ("Compostelle CHEMINS DE", now a question). Every screenshot text whose book is known has it first. Replay of 93 spines: 74 right, 0 wrong (1 before); 13% more requests, all for spines nothing settles. IdRef can take 2 to 15 s. Version 0.46.1 goes to `dev`.
- 02:07 0.46.1 is live (both runs passed for that commit, version read in the served script).
- 02:07 Next, beside the detector training: the new sources for barcodes too, when the present ones do not know an ISBN.
- 02:39 Detector with a bigger input (1280 instead of 1024). On held-out folds of short trainings: 333 books found instead of 254. But the real network on 7 shelves it never saw: 133 titles instead of 135, wrong boxes 79 instead of 37. Big close-up books are cut in pieces, crowded shelves gain. NOT released. Sent back: choose the size per photo, and pass a fixed list of limits on the unseen shelves.
- 03:12 Barcodes: on 54 ISBNs of the Swiss catalogue the present sources missed 6 books, swisscovery has all 6. Asked after Leslibraires, only when the title or the author is missing. Inventaire by ISBN checked on real answers. No new covers: too little gain. Version 0.47.0 goes to `dev`.
- 03:16 Mistake: 0.47.0 was pushed although 3 tests had failed here. The same three files passed when run again (the machine was overloaded by the training), and the 1454 tests passed on GitHub. The release script now stops at the first failure.
- 03:19 0.47.0 is live. The detector training goes on.
- 03:40 Detector: nothing passed the limits, nothing released. Best variant: 346 own titles instead of 338, but 12 wrong volumes instead of 10 on unseen shelves. A longer training was worse. Tools kept in `ml/`.
- 03:52 Whole scan in a phone-sized browser, 5 photos, 0.45.0 then 0.47.0 without a pause: the BnF refused 114 and 134 requests (429) on two photos of the second run, and refused spines ended "not found".
- 04:07 Same two photos, one at a time, minutes apart, 0.47.0 first: no refusal. rn_deed152f 18 books selected (0.45.0: 17), IMG_0170 22 (22), one spine fewer not found on each; 2 s slower at most. No need to take the release back. Several photos in a row can still hit the limit: being fixed (wait and ask again, fewer requests).
- 04:50 Refused requests: the app waits and asks again (one gate for scan, barcodes and typed search), and asks less: 234 requests instead of 319 for 93 spines, same 74 right, 0 wrong. With a simulated limit of 20 requests in 10 s: 74 right instead of 46. 20 texts on the real catalogues: 12 selected, 0 wrong, as before. The 5 photos one after the other, that were refused before: no refusal, 11 to 31 s each.
- Correction: on rn_deed152f, "6 books, then 1" was partly an effect of the test: another photo of the same shelf came first, and its books counted as already in the batch.
- Version 0.47.1 goes to `dev`.
- 04:51 Spines still not found on the real photos: mostly authors read with several wrong letters ("Batrick Suskind", "SORT CRALANDON"). Being tried: a small list of authors kept in the app (Wikidata, CC0), to correct the name without a slow request. Released only if it brings at least 5 more books and no wrong one.
- 04:53 0.47.1 is live (tests passed on GitHub, version read in the served script).
- 06:04 Author list kept in the app: tried, not kept. 150 KB of names cover 85 of the 183 authors of the labelled shelves, and bring 1 more book.
- 06:17 Kept instead: with an unreadable title, the books of the author read are proposed, the closest to the text first, always as a question. The search check found a fault before the release: these proposals ended the search too early, and "Quand l'hiver s'empare de la Taïga finlandaise" was lost. Corrected, with a test.
- 06:22 Real scans: rn_deed152f 4 not found instead of 9, IMG_0170 3 instead of 5, not slower (13 to 19 s). Of 8 hard texts, the right book is first for 5, second for 1, absent for 2 (Sharko, Les oubliés du dimanche). Replay: 74 right, 0 wrong, 234 requests; 9 right, 0 wrong. Version 0.48.0 goes to `dev`.
- 06:27 0.48.0 is live.
- 06:49 All 18 own photos scanned with 0.48.0, 40 s apart: no refused request. image3 and rn_b8578bd5 give nothing: both are blurred by the movement of the phone, and the app already says so. IMG_0173 and rn_deed152f took 60 s: the end of the scan was waiting for IdRef.
- 06:55 IdRef gets 6 s at most, and is left alone after two late answers. IMG_0173 23 s, rn_deed152f 18 s, same books. IdRef may also have been faster in these runs; a test covers the silent case. Replays unchanged: 74 right and 9 right, 0 wrong. Version 0.48.1 goes to `dev`.
- 07:00 0.48.1 is live.
- 07:19 One word misread, and an author read as one word: added to the last request of a spine, so no more requests. 16 readable photos scanned again and compared with 0.48.0: 2 books more, both right, no selected book replaced by another book.
- 07:25 The list of selected books showed special editions taken for ordinary spines ("Éd. à tirage limité", "Éd. en gros caractères"): the edition field of the BnF was never read. Read now, those editions come after the others: 2 left instead of 11 on 5 photos. Replays: 74 right and 9 right, 0 wrong. Version 0.49.0 goes to `dev`.
- 07:29 0.49.0 is live. The four worktrees of this work are merged and removed.
- 07:46 Typed search on 40 French books not used before, many misspelt: 31 first, 2 in the first five, 7 missing, nearly all with a mistake in the title and no right author. French Wikipedia now gives the spelling, only when no book has every word typed: 38 first, 1 in the first five, 1 missing (a text that is no title). 14 more misspellings: 10 first. Inventaire left out of these tests. Version 0.50.0 goes to `dev`.
- 07:51 0.50.0 is live. Checked in a phone-sized browser before: "la hordre du contrevant" typed in Replace, found in 1.5 s, one tap replaces the book.
- 07:52 Same spelling help tried on 13 texts the photo scan still misses: useful for 2 at most, wrong but plausible titles for others ("Le retour du cang": "le retour du chang"). Not added to the scan.
- Left to do: a real barcode in the Replace window with a real phone; more labelled photos (blurred, flat piles) before training the detector again; "Compostelle CHEMINS DE" (Servais) is still not proposed; "Sharko" and "Les oubliés du dimanche" when badly misread.
