# Changelog

Eine Version pro Änderung, die Nutzer bemerken können, die neueste zuerst. Eine neue Funktion erhöht die Nebenversion (0.x.0), eine Korrektur die Patch-Version (0.x.y). Dokumentation, CI und andere interne Änderungen haben keine Version. Die oberste Version ist die in `package.json` und `frontend/package.json`; die App zeigt sie unten auf der Einstellungsseite an.

Die Versionen vor 0.39.0 wurden nachträglich aus dem Commit-Verlauf nummeriert: Bis dahin zeigte die App 0.1.0 an.

Die Datei CHANGELOG.md (auf Englisch) ist die Quelle; diese Übersetzung folgt ihr.

## 0.58.1 - 2026-12-30

### Patch Changes

- Stapel-Scan: Ein Buch, das Sie aus der Liste „Erneut scannen“ auflösen (eine neue ISBN oder ein Buch aus der Suche), landet in der Spalte „Bestätigt“ und nicht in „Automatisch gewählt“. Ein gefundenes Buch aus dieser Liste zurückzuholen bestätigt es ebenfalls.

## 0.58.0 - 2026-12-30

### Minor Changes

- Stapel-Scan: Die Kamera lässt sich in der Kameraansicht aus- und wieder einschalten, sodass sie nicht läuft, während Sie die Fotos oder die Bücher bearbeiten.
- Stapel-Scan: Die Kamera wird ausgeschaltet, wenn Regalfotos aufgenommen werden, und bleibt aus, bis Sie sie wieder einschalten.

## 0.57.0 - 2026-12-30

### Minor Changes

- Bücher: Ein Buch lässt sich in seinem Fenster als verliehen markieren, mit dem Namen der Person, die es hat. Ein Etikett auf der Karte und in der Liste zeigt, wer es hat, und „Zurückgegeben“ entfernt es.
- Bibliothek und Sammlungen: Ein Filter „Verliehen“ zeigt die verliehenen Bücher, egal welchen Status sie haben. Die Statistik zählt sie, und Tabellen-Export und -Import behalten den Namen.

## 0.56.0 - 2026-12-28

### Minor Changes

- Stapel-Scan: Die zu prüfenden Bücher stehen in drei Spalten: Auszuwählen (Band, Ausgabe oder nicht gefunden), Automatisch gewählt und Bestätigt.
- Stapel-Scan: „Zur Bibliothek hinzufügen“ fügt nur die mit ✓ bestätigten Bücher hinzu. Die anderen bleiben in der Liste.
- Stapel-Scan: Ein Buch, das Sie selbst in den Vorschlägen oder in der Suche wählen, wird sofort bestätigt.
- Stapel-Scan: Vor dem Hinzufügen der Bücher zur Bibliothek wird eine Bestätigung verlangt.

## 0.55.1 - 2026-12-28

### Patch Changes

- Suche in der Bibliothek und in einer geteilten Bibliothek: Eine 10-stellige ISBN findet das Buch, das mit seiner 13-stelligen ISBN gespeichert ist, und umgekehrt.
- Katalogsuche und ISBN-Felder: „ISBN-10:“ oder „ISBN-13:“ vor der Nummer wird ignoriert, und Open Library wird mit beiden Formen der ISBN abgefragt.

## 0.55.0 - 2026-12-28

### Minor Changes

- Der Bereich „Neuigkeiten“ zeigt die Änderungen in der Sprache der App: Englisch, Französisch oder Deutsch.

## 0.54.0 - 2026-12-28

### Minor Changes

- Stapel-Scan: Die Fotos und die Bilder der Buchrücken bleiben auf dem Gerät gespeichert. Nach dem Neuladen der Seite sind alle wieder da, und nicht fertige Fotos lassen sich fortsetzen.
- Stapel-Scan: Jedes Buch zeigt den Stapel und die Nummer seines Fotos („Stapel 1 · Foto 12“). Tippen Sie darauf, um das Foto zu sehen.
- Stapel-Scan: Die Liste der Fotos zeigt, welche fertig, gestoppt oder nicht fertig sind. Ein Foto kann erneut gelesen werden.

### Patch Changes

- Regalfotos: Ein langer Scan braucht weniger Speicher, sodass ein Tablet weniger Grund hat, die Seite neu zu laden.

## 0.53.0 - 2026-12-28

### Minor Changes

- Einstellungen, Quellen: Jede Antwort eines Katalogs zeigt nur die Felder, die sie verwendet. Die übrigen Felder, die Methode und der JSON-Inhalt stehen unter Erweitert, für jede Antwort einzeln.
- Einstellungen, Quellen: Eine hinzugefügte Quelle lässt sich anhand einer fertigen Vorlage aktualisieren. Name, Schlüssel und Limits bleiben erhalten.
- Einstellungen, Quellen: Hardcover sucht auch Bücher nach Wörtern und nennt die Anzahl der Bände einer Reihe.

### Patch Changes

- Einstellungen, Quellen: Ein Fehler der Liste bleibt nicht mehr auf dem Bildschirm, sobald die Liste gelesen werden kann.
- Einstellungen, Quellen: Liefert ein Katalog ein einziges Buch mit den ISBN aller seiner Ausgaben, wird zuerst eine französische Ausgabe genommen.

## 0.52.0 - 2026-12-28

### Minor Changes

- Einstellungen, für Administratoren: Ein neuer Bereich „Quellen“ listet jeden Katalog auf, den die App abfragt, jeweils mit einem Schalter.
- Einstellungen, für Administratoren: Jeder Katalog (JSON, XML oder CSV, mit oder ohne Schlüssel) wird in 3 Schritten hinzugefügt: Verbinden, Testen, Einschalten. Sofort nutzbar: Google Books, Hardcover, Grand Comics Database, Deutsche Nationalbibliothek, Manga-news, Kitsu.
- Die hinzugefügten Kataloge ergänzen die ISBN-Suche, die Suche und die Anzahl der Bände einer Reihe.

### Patch Changes

- Sammlungen: Wenn ein Katalog die Antwort verweigert, wird die Anzahl der Bände einer Reihe nach einer Stunde erneut abgefragt, nicht nach einer Woche.

## 0.51.0 - 2026-12-28

### Minor Changes

- Die Version unten auf der Einstellungsseite öffnet einen Bereich „Neuigkeiten“ mit den Änderungen jeder Version.

## 0.50.0 - 2026-12-28

### Minor Changes

- Suche: Ein Titel mit Tippfehlern wird gefunden („chanson douse“, „la hordre du contrevant“, „nimpheas noir busi“). Die französische Wikipedia liefert die richtige Schreibweise, wenn die Kataloge mit den eingegebenen Wörtern kein Buch finden.
- Suche: Das Buch, dessen Titel genau dem eingegebenen Text entspricht, steht zuerst („Le petit prince“).

## 0.49.0 - 2026-12-28

### Minor Changes

- Regalfotos: Die normale Ausgabe eines Buches wird vor einer limitierten, Sammler-, Schwarzweiß- oder Großdruck-Ausgabe gewählt.
- Regalfotos: Ein Titel mit einem falsch gelesenen Wort („Les 50 vovages à faire dans sa vie“) und ein Autor, der als ein einziges Wort gelesen wurde („MATHIEUBABLET“), werden gefunden.

## 0.48.1 - 2026-12-28

### Patch Changes

- Regalfotos: Das Ende eines Scans wartet nicht mehr bis zu eine Minute auf den Dienst, der die Namen der Autoren korrigiert, wenn er langsam ist.

## 0.48.0 - 2026-12-28

### Minor Changes

- Regalfotos: Kann der Titel nicht gelesen werden, der Autor aber schon, auch mit falschen Buchstaben („Batrick Suskind Le Rartum“), werden die Bücher des Autors vorgeschlagen, zuerst die, die dem Text am nächsten sind. Sie bestätigen die Auswahl immer.

## 0.47.1 - 2026-12-28

### Patch Changes

- Regalfotos: Bei mehreren Fotos hintereinander konnte die BnF Anfragen ablehnen, und Bücher endeten als „Nicht gefunden“. Die App wartet jetzt und fragt erneut nach und sendet etwa ein Viertel weniger Anfragen.
- Regalfotos: Ein Buch, dessen Suche abgelehnt wurde, wird als solches angezeigt und bleibt in der Liste, um erneut gesucht zu werden.

## 0.47.0 - 2026-12-28

### Minor Changes

- Strichcodes und ISBN: Wenn die üblichen Kataloge ein Buch nicht kennen oder nicht seinen Autor, werden auch swisscovery und Inventaire gefragt.

## 0.46.1 - 2026-12-28

### Patch Changes

- Regalfotos: Ein Autorenname, der mit falschen Buchstaben gelesen wurde, wird korrigiert („VALERIE PERRN“), und die Bücher dieses Autors werden vorgeschlagen.
- Regalfotos: Ein in Stücken gelesener Titel wird öfter gefunden, und ein auf dem Buchrücken gelesener Untertitel hilft bei der Wahl des Buches.
- Regalfotos: Ein Titel, den mehrere Bücher teilen, wird nachgefragt, statt automatisch gewählt zu werden.

## 0.46.0 - 2026-12-28

### Minor Changes

- Stapel-Scan: „Ersetzen“ bei jedem Buch der Liste: Suche nach Titel, Autor oder ISBN, oder Scan des Strichcodes dieses Buches. Das aktuelle Buch bleibt, bis ein anderes gewählt wird.
- Stapel-Scan: Die Suche fragt alle Kataloge gleichzeitig ab und zeigt die Bücher, sobald sie eintreffen. Neue kostenlose Kataloge: swisscovery und Inventaire; IdRef findet die richtige Schreibweise eines Autorennamens.
- Stapel-Scan: Eine allein eingegebene Reihe listet ihre Bände in der Reihenfolge auf, und der Name eines Autors listet dessen Bücher auf.

### Patch Changes

- Regalfotos: Die Bilder der Buchrücken sind auf dem Handy scharf.
- Regalfotos: Wenn nur der Autor gelesen werden konnte, werden die Bücher dieses Autors vorgeschlagen. Ein Titel, der nur ein Wort mit dem Buchrücken gemeinsam hat, wird nicht mehr als sicher gewählt.
- Regalfotos: Taschenbuch- und normale Ausgaben kommen vor Großdruck und Hörbüchern.
- Die Kamera fügt kein Buch mehr hinter einem offenen Fenster hinzu.

## 0.45.0 - 2026-12-27

### Minor Changes

- Bücher: Mehrere Bücher auswählen, um ihren Status zu ändern, sie einer Sammlung hinzuzufügen, sie zu aktualisieren oder zu entfernen. Das Entfernen lässt sich rückgängig machen.
- Bücher: Die Suche ignoriert Akzente und findet auch Verlage und ISBN; mehr Sortierungen; die Filter bleiben in der Adresse, sodass Zurück und geteilte Links sie behalten.
- Buchfenster: Jedes Detail eines Buches bearbeiten, Bewertung und Sammlungen ändern und zwischen den anderen Bänden seiner Reihe wechseln, mit den fehlenden Bänden als Liste. Auf dem Handy das Cover wischen, um das Buch zu wechseln.
- Buch hinzufügen: Die Angaben werden anhand der ISBN ausgefüllt, ein bereits vorhandenes Buch wird angezeigt, und „Weiteres hinzufügen“ lässt das Fenster offen.
- Statistik: eine neue Seite mit Arten, häufigsten Autoren, Verlagen und Schlagwörtern, Jahrzehnten, Bewertungen, pro Monat hinzugefügten Büchern und Reihen mit fehlenden Bänden.
- Einstellungen: Export der Bibliothek als Tabelle oder als vollständige Sicherung, Import einer CSV-Datei, einer Sicherung oder eines Goodreads-Exports, mit Vorschau vorab.
- Stapel-Scan: Texte auf Französisch und Deutsch; ein nicht gespeicherter Stapel kommt mit einer Meldung zurück, und bereits vorhandene Bücher bleiben außen vor, es sei denn, Sie fordern sie an.
- Die App lässt sich auf einem Handy oder Computer installieren, und jede Seite hat ihren eigenen Titel.

### Patch Changes

- Wenn die Bibliothek nicht geladen werden kann, sagt die App das und bietet an, es erneut zu versuchen, statt eine leere Bibliothek anzuzeigen.
- Bücher ohne Cover bekommen ein farbiges Cover mit ihrem Titel; Dunkelmodus und kleine Bildschirme sind besser lesbar.

## 0.44.5 - 2026-12-27

### Patch Changes

- Regalfotos: Bei einem Foto mit vielen dünnen Büchern sieht die App ein zweites Mal auf vergrößerte Teile des Fotos und findet mehr davon.

## 0.44.4 - 2026-12-27

### Patch Changes

- Regalfotos: Es werden weit mehr Bücher gefunden, vor allem dünne BD und Fotos, die zwei Regale zeigen; die Titel zweier Regale werden nicht mehr vermischt.
- Regalfotos: Wenn nur der Autor gelesen werden konnte, wird kein Buch mehr gewählt, das nach dem Autor benannt ist.

## 0.44.3 - 2026-12-26

### Patch Changes

- Abmelden beendet die Sitzung nur auf diesem Gerät, nicht mehr auf allen Geräten.
- Mehrere geöffnete Tabs beenden die Sitzung der anderen nicht mehr, wenn sie diese erneuern.

## 0.44.2 - 2026-12-26

### Patch Changes

- iPad und iPhone: Ein Buch aus einer Sammlung zu entfernen hat eine sichtbare Schaltfläche und fragt vorher nach.
- iPad und iPhone: Die Seite zoomt beim Antippen eines Feldes nicht mehr und scrollt nicht mehr hinter einem offenen Fenster; Bewertungen werden auf den Covern angezeigt.
- Strichcode-Scanner: Die Kamera startet nach dem Sperren des Geräts wieder, und große Fotos können gelesen werden.
- Regalfotos: Mehrere gemeinsam ausgewählte Fotos brauchen weniger Speicher, und ein Textleser, der sich nicht herunterladen lässt, wird gemeldet, statt endlos zu warten.
- Eine Seite, die nicht angezeigt werden kann, zeigt eine Meldung und eine Schaltfläche Neu laden, statt weiß zu bleiben.
- Anmeldung: Die Schaltfläche funktioniert nach der Rückkehr vom Hub wieder.
- Die App hat ein eigenes Symbol, auch auf dem Startbildschirm.

## 0.44.1 - 2026-12-26

### Patch Changes

- Die in der App gewählte Sprache bleibt nach dem Neuladen erhalten, statt zur Sprache des Hub-Kontos zurückzukehren.

## 0.44.0 - 2026-12-26

### Minor Changes

- Einstellungen: Administratoren sehen die Fehler der App für alle Nutzer, mit Details zum Kopieren.

## 0.43.6 - 2026-12-26

### Patch Changes

- Regalfotos und hinzugefügte Bücher funktionieren auf iPads und iPhones mit einer älteren iOS-Version als 15.4, denen eine von der App genutzte Funktion fehlt.
- Fehler der App werden mit ihren technischen Details erfasst (nie ein Foto oder ein Dateiname), damit sie behoben werden können.

## 0.43.4 - 2026-12-26

### Patch Changes

- Regalfotos: Fotos werden auf älteren iPads und iPhones wieder gelesen, statt mit „Type error“ zu scheitern.

## 0.43.3 - 2026-12-26

### Patch Changes

- Browser übersetzen die App nicht mehr über ihre eigenen Sprachen hinweg: „Hub“ bleibt „Hub“, statt zu „Nabe“ zu werden.

## 0.43.2 - 2026-12-26

### Patch Changes

- Die App öffnet sich auf iPads und iPhones mit einer älteren iOS-Version als 16.4 wieder, statt auf einer weißen Seite hängen zu bleiben.

## 0.43.1 - 2026-12-26

### Patch Changes

- Regalfotos: Der Leser bereitet sich vor, während Sie das Foto machen, und Buchrücken werden auf Geräten mit 8 GB Speicher und 8 Kernen etwa 10 % schneller gelesen.

## 0.43.0 - 2026-12-25

### Minor Changes

- Regalfotos: Bücher werden etwa doppelt so schnell gefunden, mit denselben Treffern: Es laufen mehr Katalogsuchen gleichzeitig, und die nächsten Versuche für einen schwierigen Buchrücken starten gemeinsam.
- Regalfotos: Die Antworten der Kataloge werden für alle gespeichert, sodass ein früher gesuchtes Buch oder eine Reihe fast sofort wieder erscheint.

### Patch Changes

- Regalfotos: Ein Katalog, der nicht antwortet, wird früher aufgegeben und bekommt gleichzeitig weniger Suchanfragen, solange er überlastet ist.

## 0.42.1 - 2026-12-25

### Patch Changes

- Regalfotos: Die Dauer jedes Schritts wird erfasst (nur Dauern und Zahlen, nie ein Titel oder ein Bild), um Scans schneller zu machen.

## 0.42.0 - 2026-12-25

### Minor Changes

- Regalfotos: Das passendste Buch wird automatisch gewählt, mit dem Kennzeichen „Automatisch gewählt“, und seine übrigen Vorschläge stehen hinter einer Schaltfläche.
- Regalfotos: Die Ausgaben eines Buches zählen als ein Vorschlag, und wenn die Bandnummer nicht gelesen wurde, werden alle Bände einer Reihe vorgeschlagen.
- Regalfotos: Weit mehr Bücher und BD werden gefunden, indem Titel und Autor zusammen gesucht werden und die anderen Bücher des Regals genutzt werden.
- Regalfotos: Ein Hinweis, wenn Sie bereits eine andere Ausgabe besitzen, und ein Rat, wenn ein Foto unscharf ist oder zu viele Bücher zeigt.

### Patch Changes

- Regalfotos: Die Vorschläge der ersten Suche bleiben erhalten, wenn die längere Suche nichts findet.

## 0.41.0 - 2026-12-24

### Minor Changes

- Regalfotos: Schnellere Ergebnisse: Die längeren Katalogsuchen starten, während das Foto noch gelesen wird. (`c894298`)

## 0.40.0 - 2026-12-24

### Minor Changes

- Regalfotos: Weitere Fotos können aufgenommen oder ausgewählt werden, während die anderen verarbeitet werden, jedes mit eigenem Fortschritt und eigener Stopp-Schaltfläche. (`32fec8a`)

## 0.39.0 - 2026-12-24

### Minor Changes

- Das KI-Lesen ist im Stapel-Scan und in den Einstellungen ausgeblendet: Regalfotos werden immer auf dem Gerät gelesen.

## 0.38.0 - 2026-12-24

### Minor Changes

- Regalfotos: Vorschläge öffnen und schließen sich nur nach einer manuellen Auswahl. (`59b89df`)

## 0.37.0 - 2026-12-24

### Minor Changes

- Regalfotos: Cover der möglichen Bücher, und eine Auswahl kann geändert werden. (`c2b06a0`)

## 0.36.0 - 2026-12-24

### Minor Changes

- Die Version der App wird unten auf der Einstellungsseite angezeigt. (`1b274b9`)

## 0.35.1 - 2026-12-24

### Patch Changes

- Regalfotos: Der Katalogtitel bleibt erhalten, wenn die ISBN-Suche fehlschlägt. (`ac19a39`)

## 0.35.0 - 2026-12-24

### Minor Changes

- Regalfotos: Auch ein kleiner Rand um jeden Buchrücken wird mitgelesen. (`a1daa3b`)

## 0.34.0 - 2026-12-24

### Minor Changes

- Regalfotos: Kürzere Zusammenfassung, ohne Zähler mit null. (`dcfb084`)

## 0.33.0 - 2026-12-24

### Minor Changes

- Regalfotos: Endgültiger Buchrücken-Detektor, und höchstens zwei Leser gleichzeitig in Safari. (`654cb7d`)

## 0.32.0 - 2026-12-24

### Minor Changes

- Regalfotos: Der Bildschirm bleibt während eines Scans an, und sehr große Fotos werden verkleinert. (`0085ee7`)

## 0.31.0 - 2026-12-24

### Minor Changes

- Regalfotos: Ein eigener Buchrücken-Detektor, eine bessere Katalogsuche und die Reihen werden in der Liste angezeigt. (`e0ea226`)

## 0.30.0 - 2026-12-24

### Minor Changes

- Regalfotos: Die Buchrücken werden mit neuronalen Netzen auf dem Gerät gelesen; der Stapel-Scan erhält ein Layout für das Handy. (`06c10bd`, `609d587`)

## 0.29.0 - 2026-12-24

### Minor Changes

- Regalfotos: Schnellerer Scan mit Live-Fortschritt, besseren Ausschnitten und optionalem KI-Lesen mit Claude. (`f0394b2`, `9d8f7ef`)

## 0.28.0 - 2026-12-23

### Minor Changes

- Regalfotos: Jeder Buchrücken wird einzeln gelesen; ein nicht lesbarer wird mit seinem Foto angezeigt. (`ffa10ca`)

## 0.27.0 - 2026-12-23

### Minor Changes

- Regalfotos: Die Buchrücken werden zuerst mit der BnF abgeglichen, und Sie wählen die Ausgabe, wenn mehrere passen. (`ccc43b8`)

## 0.26.0 - 2026-12-21

### Minor Changes

- Seitenaufrufe werden mit Statistik gezählt. (`ac9caf7`)

## 0.25.3 - 2026-12-12

### Patch Changes

- Die Bandübersicht zählt jeden Band. (`3df8700`)

## 0.25.2 - 2026-12-12

### Patch Changes

- Gespeicherte Sammlungen vom Typ Reihe folgen der neuen Erkennung von Reihen. (`2b9a78d`)

## 0.25.1 - 2026-12-12

### Patch Changes

- Sammlungen: Jeder Band einer Reihe wird zusammengefasst. (`521d497`)

## 0.25.0 - 2026-12-12

### Minor Changes

- Aktuelle BD werden über Sudoc gefunden, dann über eine Seite einer Buchhandlung. (`ccd60e4`)

## 0.24.0 - 2026-12-09

### Minor Changes

- Sammlungen: Filter nach Buchart; die Leiste „Fast geschafft“ wird entfernt. (`2b03b57`)

## 0.23.0 - 2026-12-09

### Minor Changes

- Automatische Sammlungen aus der Bibliothek (Reihe, Autor, Zeichner, Verlag, Verlagsreihe, Schlagwort), mit einer Bandübersicht. (`3a1b759`)

## 0.22.0 - 2026-12-09

### Minor Changes

- Kontomenü, Einstellungsseite, Design und Sprache kommen aus dem Hub-Kit. Die Seite Konto wurde entfernt: Sie befindet sich im Hub. (`63925e5`)

## 0.21.0 - 2026-12-06

### Minor Changes

- Die Anmeldung läuft über das Hub-Kit. Das Passwortformular wurde entfernt: Konten gibt es im Hub. (`237c879`)

## 0.20.1 - 2026-12-05

### Patch Changes

- Links zum Zurücksetzen des Passworts führen zurück in die App. (`a32409e`)

## 0.20.0 - 2026-12-05

### Minor Changes

- Single Sign-on über den Hub, mit einem Link zum Hub im Kontomenü. (`45dc760`, `80a2380`)

## 0.19.2 - 2026-12-05

### Patch Changes

- Zugriffstoken werden in allen Umgebungen gleich decodiert. (`a3d8e2b`)

## 0.19.1 - 2026-12-05

### Patch Changes

- Eine Sitzung aus dem vorherigen Supabase-Projekt wird verworfen: Bitte melden Sie sich erneut an. (`dfc5718`)

## 0.19.0 - 2026-12-05

### Minor Changes

- Die Bibliotheksdaten wandern in das gemeinsame Supabase-Projekt, mit Zugriff pro App. (`cc28e13`)

## 0.18.0 - 2026-11-21

### Minor Changes

- Geteilte Bibliothek: Ein öffentlicher Link zu Ihren Büchern, nur zum Lesen, vom Eigentümer verwaltet. (`b59ee21`)

## 0.17.0 - 2026-11-09

### Minor Changes

- Regalansicht: Höhere Buchrücken, damit mehr vom Titel lesbar ist. (`54effce`)

## 0.16.0 - 2026-11-09

### Minor Changes

- Regalansicht: Export als PNG und Kopieren einer Zusammenfassung der Gesamtzahlen der Bibliothek. (`f07788c`)

## 0.15.2 - 2026-11-09

### Patch Changes

- Regalansicht: Lesbarer Buchrückentext, der mit dem Titel beginnt. (`dd5aab2`)

## 0.15.1 - 2026-11-09

### Patch Changes

- Sauberere BD- und Manga-Titel, mit dem Band neben dem Titel. (`8a87dc7`)

## 0.15.0 - 2026-11-09

### Minor Changes

- Eine Sammlung vom Typ Reihe wird angelegt und aktuell gehalten, sobald eine Reihe mehr als einen Band hat. (`fa0b5b3`)

## 0.14.0 - 2026-11-09

### Minor Changes

- Originaltitel und Verlagsreihe in den Buchdetails; sauberere Titel aus der BnF. (`a2b0746`)

## 0.13.0 - 2026-11-08

### Minor Changes

- Band, Verlag, Szenarist und Zeichner in den Buchdetails; die gesamte Bibliothek kann für eine Aktualisierung ausgewählt werden. (`1264857`)

## 0.12.0 - 2026-11-08

### Minor Changes

- Regalansicht: Die gesamte Bibliothek als Regale, mit Buchrücken, deren Farben aus den Covern stammen. (`b97b161`)

## 0.11.0 - 2026-11-08

### Minor Changes

- Titel, Autor, Kategorie und Cover von Hand bearbeiten und wählen, welche Felder eine Aktualisierung der Metadaten ändert. (`5c3579c`)

## 0.10.1 - 2026-11-08

### Patch Changes

- Regalfotos: Reihen mit stilisierten Buchrücken werden gelesen, mit ihren Bandnummern. (`be4db0a`)

## 0.10.0 - 2026-11-08

### Minor Changes

- Stapel-Scan aus einem Regalfoto: Buchrücken werden im Browser gelesen und ISBN zugeordnet. (`6de4147`)

## 0.9.0 - 2026-11-08

### Minor Changes

- Fehlerprotokoll der Scans: Diagnose im Stapel-Scan und eine Seite Scan-Protokoll für Administratoren, ein kurzer Hinweis für Nutzer. (`87b9fdf`)

## 0.8.0 - 2026-11-07

### Minor Changes

- Neugestaltung der Bibliothek: Buchkarten mit Buchrücken, Filterleiste, Cover, Aktualisierung der Metadaten, dunkles Design. (`86fa323`)

## 0.7.1 - 2026-11-07

### Patch Changes

- Das Kontomenü wird nicht mehr von der Werkzeugleiste verdeckt. (`13b44c4`)

## 0.7.0 - 2026-11-07

### Minor Changes

- Sprachauswahl (Englisch, Französisch, Deutsch) und Kontomenü. (`ade0469`)

## 0.6.0 - 2026-11-07

### Minor Changes

- Passwortänderung über einen per E-Mail gesendeten Link zum Zurücksetzen und einen Bildschirm für das neue Passwort. (`7e79e21`)

## 0.5.0 - 2026-11-07

### Minor Changes

- Seite Konto: Foto, Nutzername, Änderung von E-Mail und Passwort, Abmelden anderer Geräte, Löschen des Kontos. (`df855de`)

## 0.4.0 - 2026-11-07

### Minor Changes

- Seite Stapel-Scan: fortlaufendes Scannen, Arten Buch / BD / Manga und gesammeltes Speichern. (`ebacb3f`)

## 0.3.1 - 2026-11-07

### Patch Changes

- Der Hinweis „Supabase ist nicht konfiguriert“ verweist auf die .env im Stammverzeichnis. (`17bcd15`)

## 0.3.0 - 2026-11-07

### Minor Changes

- Konten und Bibliotheksdaten in Supabase gespeichert; jeder Nutzer sieht nur die eigene Bibliothek. (`81088d4`)

## 0.2.0 - 2026-11-07

### Minor Changes

- Strichcode-Scanner mit ISBN-Prüfung, Hochladen eines Fotos und manueller ISBN-Eingabe; Buchdetails von Google Books, Open Library und der BnF. (`1c40625`)

## 0.1.0 - 2026-08-19

### Minor Changes

- Erste Version: Projektaufbau, Bibliotheksseite mit Buchscan, Veröffentlichung auf GitHub Pages (`e88755f`, `2ebf039`)
