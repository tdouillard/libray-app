# Changelog

One version per change that users can notice, newest first. A feature bumps the minor version (0.x.0), a fix bumps the
patch version (0.x.y). Documentation, CI and other internal changes have no version. The version at the top is the one
in `package.json` and `frontend/package.json`; the app shows it at the bottom of the settings page.

Versions before 0.39.0 were numbered afterwards from the commit history: the app said 0.1.0 until then.

## 0.58.1 - 2026-12-30

### Patch Changes

- Batch scan: a book you resolve from the rescan list (a new ISBN, or a book picked in the search) goes to the validated column, not to auto-selected. Moving a found book back from the rescan list validates it too.

## 0.58.0 - 2026-12-30

### Minor Changes

- Batch scan: the camera can be turned off and on from the camera view, so it is not running while you handle the photos or the books.
- Batch scan: the camera is turned off when shelf photos are taken, and stays off until you turn it on.

## 0.57.0 - 2026-12-30

### Minor Changes

- Books: a book can be marked as lent, with the name of the person who has it, from its window. A chip on the card and in the list says who has it, and "Returned" clears it.
- Library and collections: a "Lent" filter keeps the lent books, whatever their status. The statistics count them, and the spreadsheet export and import keep the name.

## 0.56.0 - 2026-12-28

### Minor Changes

- Batch scan: the books to review are in three columns: to choose (volume, edition or not found), auto-selected, and validated.
- Batch scan: "Add to library" only adds the books you have validated with ✓. The others stay in the list.
- Batch scan: a book you pick yourself in the suggestions or in the search is validated at once.
- Batch scan: a confirmation is asked before the books are added to the library.

## 0.55.1 - 2026-12-28

### Patch Changes

- Library and shared library search: a 10-digit ISBN finds the book saved with its 13-digit ISBN, and the other way round.
- Catalogue search and ISBN fields: "ISBN-10:" or "ISBN-13:" in front of the number is ignored, and Open Library is asked for both forms of the ISBN.

## 0.55.0 - 2026-12-28

### Minor Changes

- The What's new panel shows the changes in the app's language: English, French or German.

## 0.54.0 - 2026-12-28

### Minor Changes

- Batch scan: the photos and the pictures of the spines are kept on the device. After a reload they are all back, and the photos not finished can be resumed.
- Batch scan: each book shows the lot and the number of its photo ("Lot 1 · Photo 12"). Tap it to see the photo.
- Batch scan: the list of the photos says which ones are done, stopped or not finished. A photo can be read again.

### Patch Changes

- Shelf photos: a long scan takes less memory, so that a tablet has less reason to reload the page.

## 0.53.0 - 2026-12-28

### Minor Changes

- Settings, Sources: each answer of a catalogue shows only the fields it uses. The other fields, the method and the JSON body are under Advanced, one per answer.
- Settings, Sources: an added catalogue can be updated from a ready-made one. Its name, key and limits are kept.
- Settings, Sources: Hardcover also searches books by words and gives the number of volumes of a series.

### Patch Changes

- Settings, Sources: an error of the list no longer stays on the screen once the list can be read.
- Settings, Sources: when a catalogue gives one book with the ISBNs of all its editions, a French edition is taken first.

## 0.52.0 - 2026-12-28

### Minor Changes

- Settings, for administrators: a new "Sources" section lists every catalogue the app asks, each with a switch.
- Settings, for administrators: any catalogue (JSON, XML or CSV, with or without a key) is added in 3 steps: connect, test, switch on. Ready to use: Google Books, Hardcover, Grand Comics Database, Deutsche Nationalbibliothek, Manga-news, Kitsu.
- The added catalogues complete the ISBN lookup, the search and the number of volumes of a series.

### Patch Changes

- Collections: when a catalogue refuses to answer, the number of volumes of a series is asked again after an hour, not after a week.

## 0.51.0 - 2026-12-28

### Minor Changes

- The version at the bottom of the settings page opens a What's new panel with the changes of each version.

## 0.50.0 - 2026-12-28

### Minor Changes

- Search: a title typed with mistakes is found ("chanson douse", "la hordre du contrevant", "nimpheas noir busi"). French Wikipedia gives the right spelling when the catalogues find no book with the words typed.
- Search: the book whose title is exactly the text typed comes first ("Le petit prince").

## 0.49.0 - 2026-12-28

### Minor Changes

- Shelf photos: the ordinary edition of a book is chosen before a limited, collector, black and white or large print one.
- Shelf photos: a title with one word misread ("Les 50 vovages à faire dans sa vie") and an author read as one word ("MATHIEUBABLET") are found.

## 0.48.1 - 2026-12-28

### Patch Changes

- Shelf photos: the end of a scan no longer waits up to a minute for the service that corrects the names of authors when it is slow.

## 0.48.0 - 2026-12-28

### Minor Changes

- Shelf photos: when the title cannot be read but the author can, even with wrong letters ("Batrick Suskind Le Rartum"), the author's books are proposed, the closest to the text first. You always confirm the choice.

## 0.47.1 - 2026-12-28

### Patch Changes

- Shelf photos: with several photos in a row, the French national library could refuse requests and books ended as "not found". The app now waits and asks again, and sends about a quarter fewer requests.
- Shelf photos: a book whose search was refused says so and stays in the list, to search again.

## 0.47.0 - 2026-12-28

### Minor Changes

- Barcodes and ISBNs: when the usual catalogues do not know a book, or not its author, swisscovery and Inventaire are asked too.

## 0.46.1 - 2026-12-28

### Patch Changes

- Shelf photos: an author's name read with wrong letters is corrected ("VALERIE PERRN"), and the books of that author are proposed.
- Shelf photos: a title read in pieces is found more often, and a subtitle read on the spine helps to choose the book.
- Shelf photos: a title that several books share is asked instead of selected.

## 0.46.0 - 2026-12-28

### Minor Changes

- Batch scan: "Replace" on every book of the list: search by title, author or ISBN, or scan the barcode of that book. The current book stays until another one is picked.
- Batch scan: the search asks every catalogue at once and shows the books as they come. New free catalogues: swisscovery and Inventaire; IdRef finds the right spelling of an author's name.
- Batch scan: a series typed alone lists its volumes in order, and an author's name lists their books.

### Patch Changes

- Shelf photos: the pictures of the spines are sharp on a phone.
- Shelf photos: when only the author could be read, the books of that author are proposed. A title that shares one word with the spine is no longer selected as sure.
- Shelf photos: pocket and ordinary editions come before large print and audio books.
- The camera no longer adds a book behind an open window.

## 0.45.0 - 2026-12-27

### Minor Changes

- Books: select several books to change their status, add them to a collection, refresh them or remove them. A removal can be undone.
- Books: search ignores accents and also finds publishers and ISBNs; more sort orders; the filters stay in the address, so Back and shared links keep them.
- Book window: edit every detail of a book, change its rating and collections, and move through the other volumes of its series, with the missing ones listed. On a phone, swipe the cover to change book.
- Adding a book: the details fill in from the ISBN, a book you already have is pointed out, and "Add another" keeps the window open.
- Statistics: a new page with types, top authors, publishers and tags, decades, ratings, books added per month, and series with missing volumes.
- Settings: export the library as a spreadsheet or a full backup, and import a CSV, a backup or a Goodreads export, with a preview first.
- Batch scan: in French and German; a batch that was not saved comes back with a message, and books you already have are left out unless you ask for them.
- The app can be installed on a phone or a computer, and each page has its own title.

### Patch Changes

- When the library cannot be loaded, the app says so and offers to try again, instead of showing an empty library.
- Books without a cover get a coloured one with their title; dark mode and small screens are easier to read.

## 0.44.5 - 2026-12-27

### Patch Changes

- Shelf photos: on a photo with many thin books, the app looks a second time at enlarged parts of the photo and finds more of them.

## 0.44.4 - 2026-12-27

### Patch Changes

- Shelf photos: far more books are found, above all thin comics and photos that show two shelves; the titles of two shelves are no longer mixed.
- Shelf photos: when only the author could be read, a book named after the author is no longer selected.

## 0.44.3 - 2026-12-26

### Patch Changes

- Signing out ends the session on this device only, no longer on every device.
- Several open tabs no longer end each other's session when they renew it.

## 0.44.2 - 2026-12-26

### Patch Changes

- iPad and iPhone: removing a book from a collection has a visible button and asks first.
- iPad and iPhone: the page no longer zooms in when you tap a field, or scrolls behind an open window; ratings are shown on the covers.
- Barcode scanner: the camera starts again after the device was locked, and large photos can be read.
- Shelf photos: several photos picked together take less memory, and a text reader that cannot be downloaded says so instead of waiting for ever.
- A page that cannot be displayed shows a message and a Reload button instead of staying white.
- Sign-in: the button works again after going back from the Hub.
- The app has its own icon, also on the home screen.

## 0.44.1 - 2026-12-26

### Patch Changes

- The language chosen in the app is kept after a reload, instead of going back to the language of the Hub account.

## 0.44.0 - 2026-12-26

### Minor Changes

- Settings: administrators see the errors of the app, for all users, with their details to copy.

## 0.43.6 - 2026-12-26

### Patch Changes

- Shelf photos and added books work on iPads and iPhones older than iOS 15.4, which lack a function the app used.
- Errors of the app are recorded with their technical details (never a photo or a file name), so that they can be fixed.

## 0.43.4 - 2026-12-26

### Patch Changes

- Shelf photos: photos are read again on older iPads and iPhones, instead of failing with "Type error".

## 0.43.3 - 2026-12-26

### Patch Changes

- Browsers no longer translate the app on top of its own languages: "Hub" stays "Hub" instead of becoming "Moyeu".

## 0.43.2 - 2026-12-26

### Patch Changes

- The app opens again on iPads and iPhones older than iOS 16.4, instead of staying on a white page.

## 0.43.1 - 2026-12-26

### Patch Changes

- Shelf photos: the reader gets ready while you take the photo, and spines are read about 10% faster on devices with 8 GB of memory and 8 cores.

## 0.43.0 - 2026-12-25

### Minor Changes

- Shelf photos: books are found about twice as fast, with the same matches: more catalogue searches run at once, and the next tries for a hard spine start together.
- Shelf photos: catalogue answers are kept for everybody, so a book or series searched before comes back almost at once.

### Patch Changes

- Shelf photos: a catalogue that does not answer is given up sooner, and gets fewer searches at once while it is overloaded.

## 0.42.1 - 2026-12-25

### Patch Changes

- Shelf photos: the time each step takes is recorded (durations and counts only, never a title or a picture), to make scans faster.

## 0.42.0 - 2026-12-25

### Minor Changes

- Shelf photos: the best matching book is selected automatically, with an "Auto-selected" badge and its other suggestions behind a button.
- Shelf photos: the editions of a book are one suggestion, and every volume of a series is listed when its number was not read.
- Shelf photos: many more books and BD found, by searching title and author together and using the other books of the shelf.
- Shelf photos: a note when you already own another edition, and advice when a photo is blurry or holds too many books.

### Patch Changes

- Shelf photos: the suggestions of the first search are kept when the longer one finds nothing.

## 0.41.0 - 2026-12-24

### Minor Changes

- Shelf photos: faster results, the longer catalogue searches start while the photo is still being read. (`c894298`)

## 0.40.0 - 2026-12-24

### Minor Changes

- Shelf photos: take or pick more photos while the others are being processed, each with its own progress and Stop button. (`32fec8a`)

## 0.39.0 - 2026-12-24

### Minor Changes

- AI reading is hidden from batch scan and the settings: shelf photos are always read on the device.

## 0.38.0 - 2026-12-24

### Minor Changes

- Shelf photos: suggestions open and close only after a manual choice. (`59b89df`)

## 0.37.0 - 2026-12-24

### Minor Changes

- Shelf photos: covers on the possible books, and a choice can be changed. (`c2b06a0`)

## 0.36.0 - 2026-12-24

### Minor Changes

- The app version is shown at the bottom of the settings page. (`1b274b9`)

## 0.35.1 - 2026-12-24

### Patch Changes

- Shelf photos: the catalogue title is kept when the ISBN lookup fails. (`ac19a39`)

## 0.35.0 - 2026-12-24

### Minor Changes

- Shelf photos: a small margin around each spine is read too. (`a1daa3b`)

## 0.34.0 - 2026-12-24

### Minor Changes

- Shelf photos: shorter summary, without counts of zero. (`dcfb084`)

## 0.33.0 - 2026-12-24

### Minor Changes

- Shelf photos: final spine detector, and at most two readers at once on Safari. (`654cb7d`)

## 0.32.0 - 2026-12-24

### Minor Changes

- Shelf photos: the screen stays on during a scan, and huge photos are made smaller. (`0085ee7`)

## 0.31.0 - 2026-12-24

### Minor Changes

- Shelf photos: our own spine detector, a better catalogue search, and the series shown in the list. (`e0ea226`)

## 0.30.0 - 2026-12-24

### Minor Changes

- Shelf photos: spines are read on the device with neural networks; batch scan gets a phone layout. (`06c10bd`, `609d587`)

## 0.29.0 - 2026-12-24

### Minor Changes

- Shelf photos: faster scan with live progress, better crops and optional AI reading with Claude. (`f0394b2`, `9d8f7ef`)

## 0.28.0 - 2026-12-23

### Minor Changes

- Shelf photos: every spine is read separately; one that cannot be read is listed with its photo. (`ffa10ca`)

## 0.27.0 - 2026-12-23

### Minor Changes

- Shelf photos: spines are matched on the BnF first, and you pick the edition when several fit. (`ccc43b8`)

## 0.26.0 - 2026-12-21

### Minor Changes

- Page views are counted with Stats. (`ac9caf7`)

## 0.25.3 - 2026-12-12

### Patch Changes

- The volume tracker counts every volume. (`3df8700`)

## 0.25.2 - 2026-12-12

### Patch Changes

- Saved Series collections follow the new series detection. (`2b9a78d`)

## 0.25.1 - 2026-12-12

### Patch Changes

- Collections: every volume of a series is grouped together. (`521d497`)

## 0.25.0 - 2026-12-12

### Minor Changes

- Recent BD are found through Sudoc, then a bookstore page. (`ccd60e4`)

## 0.24.0 - 2026-12-09

### Minor Changes

- Collections: filter by book type; the "Almost there" strip is removed. (`2b03b57`)

## 0.23.0 - 2026-12-09

### Minor Changes

- Smart collections built from the library (series, author, artist, publisher, imprint, tag), with a volume tracker. (`3a1b759`)

## 0.22.0 - 2026-12-09

### Minor Changes

- Profile menu, settings page, theme and language from the Hub kit. The account page is removed: it is on the Hub. (`63925e5`)

## 0.21.0 - 2026-12-06

### Minor Changes

- Sign-in uses the Hub kit. The password form is removed: accounts live on the Hub. (`237c879`)

## 0.20.1 - 2026-12-05

### Patch Changes

- Password reset links return to the app. (`a32409e`)

## 0.20.0 - 2026-12-05

### Minor Changes

- Single sign-on through the Hub, with a link to the Hub in the profile menu. (`45dc760`, `80a2380`)

## 0.19.2 - 2026-12-05

### Patch Changes

- Access tokens are decoded the same way in every environment. (`a3d8e2b`)

## 0.19.1 - 2026-12-05

### Patch Changes

- A session saved from the previous Supabase project is dropped: sign in again. (`dfc5718`)

## 0.19.0 - 2026-12-05

### Minor Changes

- Library data moves to the shared Supabase project, with access granted per app. (`cc28e13`)

## 0.18.0 - 2026-11-21

### Minor Changes

- Shared library: a public read-only link to your books, managed by the owner. (`b59ee21`)

## 0.17.0 - 2026-11-09

### Minor Changes

- Shelf view: taller spines, so more of the title is readable. (`54effce`)

## 0.16.0 - 2026-11-09

### Minor Changes

- Shelf view: export as PNG and copy a summary of the library totals. (`f07788c`)

## 0.15.2 - 2026-11-09

### Patch Changes

- Shelf view: readable spine text that starts with the title. (`dd5aab2`)

## 0.15.1 - 2026-11-09

### Patch Changes

- Cleaner BD and Manga titles, with the volume shown next to the title. (`8a87dc7`)

## 0.15.0 - 2026-11-09

### Minor Changes

- A Series collection is created and kept up to date when a series has more than one volume. (`fa0b5b3`)

## 0.14.0 - 2026-11-09

### Minor Changes

- Original title and publisher's collection in the book details; cleaner BnF titles. (`a2b0746`)

## 0.13.0 - 2026-11-08

### Minor Changes

- Volume, publisher, writer and artist in the book details; the whole library can be selected for a refresh. (`1264857`)

## 0.12.0 - 2026-11-08

### Minor Changes

- Shelf view: the whole library as bookcases, with spines coloured from the covers. (`b97b161`)

## 0.11.0 - 2026-11-08

### Minor Changes

- Edit title, author, category and cover by hand, and choose which fields a metadata refresh updates. (`5c3579c`)

## 0.10.1 - 2026-11-08

### Patch Changes

- Shelf photos: series with stylised spines are read, with their volume numbers. (`be4db0a`)

## 0.10.0 - 2026-11-08

### Minor Changes

- Batch scan from a shelf photo: spines are read in the browser and matched to ISBNs. (`6de4147`)

## 0.9.0 - 2026-11-08

### Minor Changes

- Scan failure log: diagnostics in batch scan and a scan log page for admins, a short hint for users. (`87b9fdf`)

## 0.8.0 - 2026-11-07

### Minor Changes

- Library redesign: book cards with a spine, filter toolbar, covers, metadata refresh, dark theme. (`86fa323`)

## 0.7.1 - 2026-11-07

### Patch Changes

- The profile menu is no longer covered by the toolbar. (`13b44c4`)

## 0.7.0 - 2026-11-07

### Minor Changes

- Language chooser (English, French, German) and profile menu. (`ade0469`)

## 0.6.0 - 2026-11-07

### Minor Changes

- Password change through an emailed reset link and a new-password screen. (`7e79e21`)

## 0.5.0 - 2026-11-07

### Minor Changes

- Account page: photo, username, email and password change, signing out other devices, account deletion. (`df855de`)

## 0.4.0 - 2026-11-07

### Minor Changes

- Batch scan page: continuous scanning, Book / BD / Manga types and bulk save. (`ebacb3f`)

## 0.3.1 - 2026-11-07

### Patch Changes

- The "Supabase is not configured" notice points to the root `.env`. (`17bcd15`)

## 0.3.0 - 2026-11-07

### Minor Changes

- Accounts and library data stored in Supabase, each user seeing only their own library. (`81088d4`)

## 0.2.0 - 2026-11-07

### Minor Changes

- Barcode scanner with ISBN validation, photo upload and manual ISBN; book details from Google Books, Open Library and the BnF. (`1c40625`)

## 0.1.0 - 2026-08-19

### Minor Changes

- First version: project setup, library page with book scan, deployment to GitHub Pages (`e88755f`, `2ebf039`)
