# Changelog

Une version par changement visible par les utilisateurs, la plus récente en premier. Une nouvelle fonction augmente le numéro mineur (0.x.0), une correction le numéro de correctif (0.x.y). La documentation, la CI et les autres changements internes n’ont pas de version. La version en haut est celle de `package.json` et de `frontend/package.json` ; l’application l’affiche en bas de la page Paramètres.

Les versions antérieures à 0.39.0 ont été numérotées après coup, d’après l’historique des commits : jusque-là, l’application affichait 0.1.0.

Le fichier CHANGELOG.md, en anglais, fait foi : cette traduction le suit.

## 0.58.1 - 2026-12-30

### Patch Changes

- Scan par lot : un livre résolu depuis la liste « À rescanner » (un nouvel ISBN, ou un livre choisi dans la recherche) passe dans la colonne « Validés », et non dans « Sélection auto ». Renvoyer un livre trouvé depuis cette liste le valide aussi.

## 0.58.0 - 2026-12-30

### Minor Changes

- Scan en lot : la caméra peut être éteinte et rallumée depuis la vue de la caméra, pour qu’elle ne tourne pas pendant que vous manipulez les photos ou les livres.
- Scan en lot : la caméra est éteinte quand des photos d’étagère sont prises, et reste éteinte jusqu’à ce que vous la rallumiez.

## 0.57.0 - 2026-12-30

### Minor Changes

- Livres : un livre peut être marqué comme prêté, avec le nom de la personne qui l’a, depuis sa fenêtre. Une pastille sur la carte et dans la liste indique qui l’a, et « Rendu » l’efface.
- Bibliothèque et collections : un filtre « Prêtés » garde les livres prêtés, quel que soit leur statut. Les statistiques les comptent, et l’export et l’import en tableur gardent le nom.

## 0.56.0 - 2026-12-28

### Minor Changes

- Scan en lot : les livres à vérifier sont dans trois colonnes : à choisir (tome, édition ou introuvable), sélection automatique, et validés.
- Scan en lot : « Ajouter à la bibliothèque » n’ajoute que les livres validés avec ✓. Les autres restent dans la liste.
- Scan en lot : un livre que vous choisissez vous-même dans les suggestions ou dans la recherche est validé aussitôt.
- Scan en lot : une confirmation est demandée avant que les livres soient ajoutés à la bibliothèque.

## 0.55.1 - 2026-12-28

### Patch Changes

- Recherche dans la bibliothèque et dans une bibliothèque partagée : un ISBN à 10 chiffres trouve le livre enregistré avec son ISBN à 13 chiffres, et inversement.
- Recherche dans les catalogues et champs ISBN : « ISBN-10 : » ou « ISBN-13 : » devant le numéro est ignoré, et Open Library est interrogé avec les deux formes de l’ISBN.

## 0.55.0 - 2026-12-28

### Minor Changes

- Le panneau « Nouveautés » affiche les changements dans la langue de l’application : anglais, français ou allemand.

## 0.54.0 - 2026-12-28

### Minor Changes

- Scan en lot : les photos et les images des dos de livres sont conservées sur l’appareil. Après un rechargement de la page, elles sont toutes là, et les photos pas terminées peuvent être reprises.
- Scan en lot : chaque livre affiche le lot et le numéro de sa photo (« Lot 1 · Photo 12 »). Touchez-le pour voir la photo.
- Scan en lot : la liste des photos indique lesquelles sont terminées, arrêtées ou pas terminées. Une photo peut être relue.

### Patch Changes

- Photos d’étagère : un long scan prend moins de mémoire, une tablette a donc moins de raisons de recharger la page.

## 0.53.0 - 2026-12-28

### Minor Changes

- Paramètres, Sources : chaque réponse d’un catalogue n’affiche que les champs qu’elle utilise. Les autres champs, la méthode et le corps JSON sont sous Avancé, un par réponse.
- Paramètres, Sources : une source ajoutée peut être mise à jour à partir d’un modèle prêt à l’emploi. Son nom, sa clé et ses limites sont conservés.
- Paramètres, Sources : Hardcover cherche aussi des livres par mots et donne le nombre de tomes d’une série.

### Patch Changes

- Paramètres, Sources : une erreur de la liste ne reste plus affichée dès que la liste peut être lue.
- Paramètres, Sources : quand un catalogue donne un seul livre avec les ISBN de toutes ses éditions, une édition française est prise en premier.

## 0.52.0 - 2026-12-28

### Minor Changes

- Paramètres, pour les administrateurs : une nouvelle section « Sources » liste chaque catalogue interrogé par l’application, avec un interrupteur pour chacun.
- Paramètres, pour les administrateurs : tout catalogue (JSON, XML ou CSV, avec ou sans clé) s’ajoute en 3 étapes : connexion, essai, activation. Prêts à l’emploi : Google Books, Hardcover, Grand Comics Database, Deutsche Nationalbibliothek, Manga-news, Kitsu.
- Les catalogues ajoutés complètent la recherche par ISBN, la recherche et le nombre de tomes d’une série.

### Patch Changes

- Collections : quand un catalogue refuse de répondre, le nombre de tomes d’une série est redemandé au bout d’une heure, et non d’une semaine.

## 0.51.0 - 2026-12-28

### Minor Changes

- La version en bas de la page Paramètres ouvre le panneau « Nouveautés », avec les modifications de chaque version.

## 0.50.0 - 2026-12-28

### Minor Changes

- Recherche : un titre tapé avec des fautes est trouvé (« chanson douse », « la hordre du contrevant », « nimpheas noir busi »). Wikipedia en français donne la bonne orthographe quand les catalogues ne trouvent aucun livre avec les mots tapés.
- Recherche : le livre dont le titre est exactement le texte tapé vient en premier (« Le petit prince »).

## 0.49.0 - 2026-12-28

### Minor Changes

- Photos d’étagère : l’édition ordinaire d’un livre est choisie avant une édition limitée, collector, en noir et blanc ou en gros caractères.
- Photos d’étagère : un titre avec un mot mal lu (« Les 50 vovages à faire dans sa vie ») et un auteur lu comme un seul mot (« MATHIEUBABLET ») sont retrouvés.

## 0.48.1 - 2026-12-28

### Patch Changes

- Photos d’étagère : la fin d’un scan n’attend plus jusqu’à une minute le service qui corrige les noms d’auteurs quand il est lent.

## 0.48.0 - 2026-12-28

### Minor Changes

- Photos d’étagère : quand le titre ne peut pas être lu mais l’auteur oui, même avec des lettres fausses (« Batrick Suskind Le Rartum »), les livres de cet auteur sont proposés, le plus proche du texte en premier. Vous confirmez toujours le choix.

## 0.47.1 - 2026-12-28

### Patch Changes

- Photos d’étagère : avec plusieurs photos à la suite, la BnF pouvait refuser les requêtes, et des livres finissaient en « Introuvable ». L’application attend maintenant et redemande, et envoie environ un quart de requêtes en moins.
- Photos d’étagère : un livre dont la recherche a été refusée le dit et reste dans la liste, pour être recherché de nouveau.

## 0.47.0 - 2026-12-28

### Minor Changes

- Codes-barres et ISBN : quand les catalogues habituels ne connaissent pas un livre, ou pas son auteur, swisscovery et Inventaire sont interrogés aussi.

## 0.46.1 - 2026-12-28

### Patch Changes

- Photos d’étagère : le nom d’un auteur lu avec des lettres fausses est corrigé (« VALERIE PERRN »), et les livres de cet auteur sont proposés.
- Photos d’étagère : un titre lu en morceaux est retrouvé plus souvent, et un sous-titre lu sur la tranche aide à choisir le livre.
- Photos d’étagère : un titre partagé par plusieurs livres est demandé, au lieu d’être sélectionné.

## 0.46.0 - 2026-12-28

### Minor Changes

- Scan en lot : « Remplacer » sur chaque livre de la liste : recherche par titre, auteur ou ISBN, ou scan du code-barres de ce livre. Le livre actuel reste en place tant qu’un autre n’a pas été choisi.
- Scan en lot : la recherche interroge tous les catalogues à la fois et affiche les livres au fur et à mesure. Nouveaux catalogues gratuits : swisscovery et Inventaire ; IdRef trouve la bonne orthographe d’un nom d’auteur.
- Scan en lot : une série tapée seule liste ses tomes dans l’ordre, et le nom d’un auteur liste ses livres.

### Patch Changes

- Photos d’étagère : les images des tranches sont nettes sur téléphone.
- Photos d’étagère : quand seul l’auteur a pu être lu, les livres de cet auteur sont proposés. Un titre qui ne partage qu’un mot avec la tranche n’est plus sélectionné comme certain.
- Photos d’étagère : les éditions de poche et ordinaires passent avant les gros caractères et les livres audio.
- La caméra n’ajoute plus de livre derrière une fenêtre ouverte.

## 0.45.0 - 2026-12-27

### Minor Changes

- Livres : sélection de plusieurs livres pour changer leur statut, les ajouter à une collection, les actualiser ou les supprimer. Une suppression peut être annulée.
- Livres : la recherche ignore les accents et trouve aussi les éditeurs et les ISBN ; davantage de tris ; les filtres restent dans l’adresse, donc le bouton Retour et les liens partagés les conservent.
- Fenêtre du livre : modification de chaque détail d’un livre, changement de sa note et de ses collections, et passage aux autres tomes de sa série, avec la liste des tomes manquants. Sur téléphone, glisser la couverture pour changer de livre.
- Ajout d’un livre : les détails se remplissent à partir de l’ISBN, un livre déjà possédé est signalé, et « En ajouter un autre » garde la fenêtre ouverte.
- Statistiques : une nouvelle page avec les types, les auteurs et les éditeurs les plus présents, les étiquettes, les décennies, les notes, les livres ajoutés par mois et les séries avec des tomes manquants.
- Paramètres : export de la bibliothèque en tableur ou en sauvegarde complète, import d’un CSV, d’une sauvegarde ou d’un export Goodreads, avec un aperçu d’abord.
- Scan en lot : textes en français et en allemand ; un lot non enregistré revient avec un message, et les livres que vous avez déjà sont laissés de côté, sauf si vous les demandez.
- L’application s’installe sur un téléphone ou un ordinateur, et chaque page a son propre titre.

### Patch Changes

- Quand la bibliothèque ne peut pas être chargée, l’application le dit et propose de réessayer, au lieu d’afficher une bibliothèque vide.
- Les livres sans couverture reçoivent une couverture colorée avec leur titre ; le mode sombre et les petits écrans sont plus faciles à lire.

## 0.44.5 - 2026-12-27

### Patch Changes

- Photos d’étagère : sur une photo avec beaucoup de livres fins, l’application regarde une seconde fois des parties agrandies de la photo et en trouve davantage.

## 0.44.4 - 2026-12-27

### Patch Changes

- Photos d’étagère : beaucoup plus de livres sont trouvés, surtout les BD fines et les photos montrant deux étagères ; les titres de deux étagères ne sont plus mélangés.
- Photos d’étagère : quand seul l’auteur a pu être lu, un livre qui porte le nom de l’auteur n’est plus sélectionné.

## 0.44.3 - 2026-12-26

### Patch Changes

- Se déconnecter ne met fin à la session que sur cet appareil, et plus sur tous les appareils.
- Plusieurs onglets ouverts ne mettent plus fin à la session des autres quand ils la renouvellent.

## 0.44.2 - 2026-12-26

### Patch Changes

- iPad et iPhone : retirer un livre d’une collection a un bouton visible et demande d’abord confirmation.
- iPad et iPhone : la page ne zoome plus quand vous touchez un champ et ne défile plus derrière une fenêtre ouverte ; les notes sont affichées sur les couvertures.
- Scanner de codes-barres : la caméra redémarre après le verrouillage de l’appareil, et les grandes photos peuvent être lues.
- Photos d’étagère : plusieurs photos choisies ensemble prennent moins de mémoire, et un lecteur de texte qui ne peut pas être téléchargé le dit au lieu d’attendre sans fin.
- Une page qui ne peut pas s’afficher montre un message et un bouton Recharger au lieu de rester blanche.
- Connexion : le bouton fonctionne à nouveau après un retour depuis le Hub.
- L’application a sa propre icône, aussi sur l’écran d’accueil.

## 0.44.1 - 2026-12-26

### Patch Changes

- La langue choisie dans l’application est conservée après un rechargement, au lieu de revenir à la langue du compte Hub.

## 0.44.0 - 2026-12-26

### Minor Changes

- Paramètres : les administrateurs voient les erreurs de l’application, pour tous les utilisateurs, avec leurs détails à copier.

## 0.43.6 - 2026-12-26

### Patch Changes

- Photos d’étagère et livres ajoutés fonctionnent sur les iPad et iPhone plus anciens qu’iOS 15.4, qui n’ont pas une fonction utilisée par l’application.
- Les erreurs de l’application sont enregistrées avec leurs détails techniques (jamais une photo ni un nom de fichier), pour pouvoir être corrigées.

## 0.43.4 - 2026-12-26

### Patch Changes

- Photos d’étagère : les photos sont à nouveau lues sur les anciens iPad et iPhone, au lieu d’échouer avec « Type error ».

## 0.43.3 - 2026-12-26

### Patch Changes

- Les navigateurs ne traduisent plus l’application par-dessus ses propres langues : « Hub » reste « Hub » au lieu de devenir « Moyeu ».

## 0.43.2 - 2026-12-26

### Patch Changes

- L’application s’ouvre à nouveau sur les iPad et iPhone plus anciens qu’iOS 16.4, au lieu de rester sur une page blanche.

## 0.43.1 - 2026-12-26

### Patch Changes

- Photos d’étagère : le lecteur se prépare pendant que vous prenez la photo, et les tranches sont lues environ 10 % plus vite sur les appareils avec 8 Go de mémoire et 8 cœurs.

## 0.43.0 - 2026-12-25

### Minor Changes

- Photos d’étagère : les livres sont trouvés environ deux fois plus vite, avec les mêmes résultats : davantage de recherches dans les catalogues se font en même temps, et les essais suivants pour une tranche difficile démarrent ensemble.
- Photos d’étagère : les réponses des catalogues sont conservées pour tout le monde, si bien qu’un livre ou une série déjà cherché revient presque aussitôt.

### Patch Changes

- Photos d’étagère : un catalogue qui ne répond pas est abandonné plus tôt, et reçoit moins de recherches en même temps tant qu’il est surchargé.

## 0.42.1 - 2026-12-25

### Patch Changes

- Photos d’étagère : la durée de chaque étape est enregistrée (seulement des durées et des nombres, jamais un titre ni une image), pour rendre les scans plus rapides.

## 0.42.0 - 2026-12-25

### Minor Changes

- Photos d’étagère : le livre le plus pertinent est sélectionné automatiquement, avec un badge « Sélection auto », et ses autres suggestions derrière un bouton.
- Photos d’étagère : les éditions d’un livre ne forment qu’une suggestion, et tous les tomes d’une série sont proposés quand leur numéro n’a pas été lu.
- Photos d’étagère : bien plus de livres et de BD sont trouvés, en cherchant titre et auteur ensemble et en utilisant les autres livres de l’étagère.
- Photos d’étagère : une mention quand vous possédez déjà une autre édition, et un conseil quand une photo est floue ou contient trop de livres.

### Patch Changes

- Photos d’étagère : les suggestions de la première recherche sont gardées quand la recherche plus longue ne trouve rien.

## 0.41.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : résultats plus rapides, les recherches longues dans les catalogues démarrent pendant que la photo est encore lue. (`c894298`)

## 0.40.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : d’autres photos peuvent être prises ou choisies pendant que les autres sont traitées, chacune avec sa progression et son bouton Arrêter. (`32fec8a`)

## 0.39.0 - 2026-12-24

### Minor Changes

- La lecture par IA est masquée dans le scan en lot et les paramètres : les photos d’étagère sont toujours lues sur l’appareil.

## 0.38.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : les suggestions ne s’ouvrent et ne se ferment qu’après un choix manuel. (`59b89df`)

## 0.37.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : couvertures des livres possibles, et un choix peut être modifié. (`c2b06a0`)

## 0.36.0 - 2026-12-24

### Minor Changes

- La version de l’application s’affiche en bas de la page Paramètres. (`1b274b9`)

## 0.35.1 - 2026-12-24

### Patch Changes

- Photos d’étagère : le titre du catalogue est gardé quand la recherche par ISBN échoue. (`ac19a39`)

## 0.35.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : une petite marge autour de chaque tranche est lue aussi. (`a1daa3b`)

## 0.34.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : résumé plus court, sans les compteurs à zéro. (`dcfb084`)

## 0.33.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : détecteur final des tranches, et deux lecteurs au plus à la fois sur Safari. (`654cb7d`)

## 0.32.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : l’écran reste allumé pendant un scan, et les photos énormes sont réduites. (`0085ee7`)

## 0.31.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : notre propre détecteur de tranches, une meilleure recherche dans les catalogues, et les séries affichées dans la liste. (`e0ea226`)

## 0.30.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : les tranches sont lues sur l’appareil grâce à des réseaux de neurones ; le scan en lot prend une mise en page pour téléphone. (`06c10bd`, `609d587`)

## 0.29.0 - 2026-12-24

### Minor Changes

- Photos d’étagère : scan plus rapide avec une progression en direct, de meilleurs recadrages et une lecture par IA facultative avec Claude. (`f0394b2`, `9d8f7ef`)

## 0.28.0 - 2026-12-23

### Minor Changes

- Photos d’étagère : chaque tranche est lue séparément ; une tranche qui ne peut pas être lue est affichée avec sa photo. (`ffa10ca`)

## 0.27.0 - 2026-12-23

### Minor Changes

- Photos d’étagère : les tranches sont d’abord rapprochées de la BnF, et vous choisissez l’édition quand plusieurs conviennent. (`ccc43b8`)

## 0.26.0 - 2026-12-21

### Minor Changes

- Les visites de pages sont comptées dans Stats. (`ac9caf7`)

## 0.25.3 - 2026-12-12

### Patch Changes

- Le suivi des tomes compte chaque tome. (`3df8700`)

## 0.25.2 - 2026-12-12

### Patch Changes

- Les collections de type Série enregistrées suivent la nouvelle détection des séries. (`2b9a78d`)

## 0.25.1 - 2026-12-12

### Patch Changes

- Collections : chaque tome d’une série est regroupé avec les autres. (`521d497`)

## 0.25.0 - 2026-12-12

### Minor Changes

- Les BD récentes sont trouvées grâce à Sudoc, puis sur une page de librairie. (`ccd60e4`)

## 0.24.0 - 2026-12-09

### Minor Changes

- Collections : filtre par type de livre ; le bandeau « Presque là » est supprimé. (`2b03b57`)

## 0.23.0 - 2026-12-09

### Minor Changes

- Collections automatiques construites à partir de la bibliothèque (série, auteur, dessinateur, éditeur, collection éditoriale, étiquette), avec un suivi des tomes. (`3a1b759`)

## 0.22.0 - 2026-12-09

### Minor Changes

- Menu du compte, page Paramètres, thème et langue viennent du kit du Hub. La page Compte est supprimée : elle est sur le Hub. (`63925e5`)

## 0.21.0 - 2026-12-06

### Minor Changes

- La connexion passe par le kit du Hub. Le formulaire de mot de passe est supprimé : les comptes sont sur le Hub. (`237c879`)

## 0.20.1 - 2026-12-05

### Patch Changes

- Les liens de réinitialisation du mot de passe ramènent dans l’application. (`a32409e`)

## 0.20.0 - 2026-12-05

### Minor Changes

- Connexion unique via le Hub, avec un lien vers le Hub dans le menu du compte. (`45dc760`, `80a2380`)

## 0.19.2 - 2026-12-05

### Patch Changes

- Les jetons d’accès sont décodés de la même façon dans tous les environnements. (`a3d8e2b`)

## 0.19.1 - 2026-12-05

### Patch Changes

- Une session enregistrée depuis l’ancien projet Supabase est abandonnée : reconnectez-vous. (`dfc5718`)

## 0.19.0 - 2026-12-05

### Minor Changes

- Les données de la bibliothèque passent sur le projet Supabase partagé, avec un accès accordé par application. (`cc28e13`)

## 0.18.0 - 2026-11-21

### Minor Changes

- Bibliothèque partagée : un lien public en lecture seule vers vos livres, géré par le propriétaire. (`b59ee21`)

## 0.17.0 - 2026-11-09

### Minor Changes

- Affichage en étagère : tranches plus hautes, pour lire davantage du titre. (`54effce`)

## 0.16.0 - 2026-11-09

### Minor Changes

- Affichage en étagère : export en PNG et copie d’un résumé des totaux de la bibliothèque. (`f07788c`)

## 0.15.2 - 2026-11-09

### Patch Changes

- Affichage en étagère : texte des tranches lisible, commençant par le titre. (`dd5aab2`)

## 0.15.1 - 2026-11-09

### Patch Changes

- Titres BD et Manga plus propres, avec le tome affiché à côté du titre. (`8a87dc7`)

## 0.15.0 - 2026-11-09

### Minor Changes

- Une collection Série est créée et mise à jour quand une série compte plus d’un tome. (`fa0b5b3`)

## 0.14.0 - 2026-11-09

### Minor Changes

- Titre original et collection éditoriale dans le détail des livres ; titres BnF plus propres. (`a2b0746`)

## 0.13.0 - 2026-11-08

### Minor Changes

- Tome, éditeur, scénariste et dessinateur dans le détail des livres ; toute la bibliothèque peut être sélectionnée pour une actualisation. (`1264857`)

## 0.12.0 - 2026-11-08

### Minor Changes

- Affichage en étagère : toute la bibliothèque en étagères, avec des tranches colorées d’après les couvertures. (`b97b161`)

## 0.11.0 - 2026-11-08

### Minor Changes

- Modification à la main du titre, de l’auteur, de la catégorie et de la couverture, et choix des champs mis à jour par une actualisation des métadonnées. (`5c3579c`)

## 0.10.1 - 2026-11-08

### Patch Changes

- Photos d’étagère : les séries aux tranches stylisées sont lues, avec leurs numéros de tome. (`be4db0a`)

## 0.10.0 - 2026-11-08

### Minor Changes

- Scan en lot à partir d’une photo d’étagère : les tranches sont lues dans le navigateur et rapprochées d’ISBN. (`6de4147`)

## 0.9.0 - 2026-11-08

### Minor Changes

- Journal des échecs de scan : diagnostic dans le scan en lot et une page Journal des scans pour les administrateurs, une courte indication pour les utilisateurs. (`87b9fdf`)

## 0.8.0 - 2026-11-07

### Minor Changes

- Refonte de la bibliothèque : fiches de livres avec une tranche, barre d’outils de filtres, couvertures, actualisation des métadonnées, thème sombre. (`86fa323`)

## 0.7.1 - 2026-11-07

### Patch Changes

- Le menu du compte n’est plus recouvert par la barre d’outils. (`13b44c4`)

## 0.7.0 - 2026-11-07

### Minor Changes

- Choix de la langue (anglais, français, allemand) et menu du compte. (`ade0469`)

## 0.6.0 - 2026-11-07

### Minor Changes

- Changement de mot de passe par un lien de réinitialisation envoyé par email, et un écran de nouveau mot de passe. (`7e79e21`)

## 0.5.0 - 2026-11-07

### Minor Changes

- Page Compte : photo, nom d’utilisateur, changement d’email et de mot de passe, déconnexion des autres appareils, suppression du compte. (`df855de`)

## 0.4.0 - 2026-11-07

### Minor Changes

- Page Scan en lot : scan en continu, types Livre / BD / Manga et enregistrement en masse. (`ebacb3f`)

## 0.3.1 - 2026-11-07

### Patch Changes

- Le message « Supabase n’est pas configuré » renvoie au fichier `.env` à la racine. (`17bcd15`)

## 0.3.0 - 2026-11-07

### Minor Changes

- Comptes et données de la bibliothèque stockés dans Supabase, chaque utilisateur ne voyant que sa propre bibliothèque. (`81088d4`)

## 0.2.0 - 2026-11-07

### Minor Changes

- Scanner de codes-barres avec validation de l’ISBN, envoi d’une photo et saisie manuelle de l’ISBN ; détails des livres depuis Google Books, Open Library et la BnF. (`1c40625`)

## 0.1.0 - 2026-08-19

### Minor Changes

- Première version : mise en place du projet, page de la bibliothèque avec scan de livres, publication sur GitHub Pages (`e88755f`, `2ebf039`)
