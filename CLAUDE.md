# Club Ping — Claude Code Project Guide

## Project overview
Mobile-friendly web app for managing table tennis club players, teams, availability, and match scheduling. French-language UI.

## Tech stack
- **Frontend:** React 18 + TypeScript 5.6 + Vite
- **Styling:** Tailwind CSS 3.4
- **State:** React Context (AuthContext, DataContext)
- **Routing:** React Router 6
- **Backend:** Cloudflare Pages Functions (Hono) + D1 (SQLite)
- **Unit tests:** Vitest + React Testing Library (happy-dom)
- **E2E tests:** Playwright (Chromium only)
- **CI:** GitHub Actions (build, lint, unit tests, E2E on PR/push to main)
- **Deploy:** Cloudflare Pages (auto-deploy on push to main)

## Key commands
- `npm run dev` — Start frontend dev server only (http://localhost:5173)
- `npm run dev:full` — Start full dev server with API + D1 (http://localhost:8788)
- `npm run build` — TypeScript check + Vite build
- `npm run lint` — ESLint
- `npm run test:run` — Unit tests (single run)
- `npm run test:e2e` — E2E tests (auto-starts dev server)
- `npm run test:coverage` — Unit tests with coverage
- `npm run db:migrate:local` — Run D1 migrations locally
- `npm run db:seed:local` — Seed local D1 database with mock data

## Project structure
- `src/pages/` — Page components
- `src/components/` — Reusable components (AppShell, ClubDetailView)
- `src/contexts/` — React contexts (Auth, Data)
- `src/mock/data.ts` — Mock data for tests and auth (users)
- `src/types/index.ts` — All TypeScript interfaces and enums
- `src/lib/` — Utilities (round-robin algorithm, brulage)
- `functions/api/` — Cloudflare Pages Functions (Hono API)
- `migrations/` — D1 SQL schema migrations
- `seed.sql` — Database seed data
- `e2e/` — Playwright E2E tests (two projects: `chromium` against `npm run dev`,
  and `pwa` against `vite preview`, since the service worker only exists in a build)
- `scripts/service-worker.js` — the PWA shell cache, built into `dist/sw.js` by
  `scripts/vite-plugin-service-worker.mjs` with the build's hashed file names
- `docs/SPEC.md` — Business specification
- `docs/IMPLEMENTATION_PLAN.md` — Phased roadmap with GitHub issues

## Path alias
`@` maps to `src/` (configured in both vite.config.ts and tsconfig.json)

## Data architecture
- **D1 (SQLite)** stores all persistent data (seasons, phases, clubs, teams, players, games, etc.)
- **Hono API** in `functions/api/[[path]].ts` handles CRUD operations
- **DataContext** fetches its reader's part of the data (`GET /api/data?scope=club`, #889) on mount, updates state optimistically, and persists mutations via API calls in the background
- **DataContext** accepts `initialData` prop for tests (skips API fetch)
- JSON columns used for array fields (playerIds, teamIds, etc.) in D1

## Workflow rules
For any new feature or substantial change:
1. **Check for an existing GitHub issue** — search open/recently closed issues first
2. **Create an issue if none exists** — use it as the single tracking place
3. **Branch from issue** — e.g. `23-add-unit-and-e2e-tests`
4. **Never push directly to main** — all changes go through a PR from a feature branch
5. **Put `Closes #N` in the PR body** — on its own line, and in English
6. **Clean up after merge** — switch to main, pull, delete local and remote feature branches

Summary: Issue first → branch → implement → PR → merge → clean up branches.

### Le mot-clé de fermeture est dans le *corps* de la PR, et en anglais
GitHub ne lit les mots-clés de fermeture que dans le **corps** d'une PR et dans
les messages de commit. Jamais dans le **titre** : un titre qui se termine par
« … (Closes #561) » a exactement l'air de ce qu'il faut, ne lie rien, et laisse
l'issue ouverte après la fusion. C'est ce qui est arrivé à #561, restée ouverte
une journée alors que son correctif était déjà en production.

Anglais, aussi : « Corrige #342 » ne produit qu'une référence ordinaire. Les
titres et le corps des PR restent en français — cette ligne-là est la seule
exception, parce qu'elle s'adresse à GitHub et non à un relecteur.

**Après une fusion, vérifier que l'issue s'est bien fermée** plutôt que de le
supposer : c'est le seul moyen de voir la différence entre les deux, et elle est
invisible dans le diff comme dans la revue.

## Conventions
- UI text must be in French
- Code comments and technical docs: English preferred
- All new features should include unit tests; user-facing flows should have E2E tests

### Offline (#387)
- Two caches, deliberately separate. **DataContext** owns the API response —
  keyed to the member and cleared at logout, because clubs share phones. The
  **service worker** owns the shell only and never touches `/api`; a second,
  unkeyed copy of the data there would outlive the session.
- The worker precaches the entry chunk and CSS, not dynamic imports: pdf.js and
  tesseract.js are ~2.6 MB for one admin flow.
- Cache lookups pass `ignoreVary: true`. Vite marks module scripts
  `crossorigin`, so they carry an `Origin` the precached copy lacks, and any
  server answering `Vary: Origin` otherwise makes every asset miss.
- **Seul un 401 est un refus de la session** (#872). Ni une requête qui
  n'aboutit pas (#387 sur le web, #513 sur mobile : `fetch` rejette avec un
  `TypeError` nu), ni un serveur en panne : un 500 ou un 429 porte un statut
  sans rien dire de la session, et une base au-delà de son quota de lectures en
  répond à tout le monde. Ni un 403 : la garde et `/auth/me` ne refusent une
  session que par 401 ; un 403 dit « pas le droit de faire ça », ou vient d'un
  pare-feu devant l'API. `isSessionRefused` (`src/lib/sessionRefusal.ts`) est
  la seule copie de la règle, web et app : tout le reste se traite comme une
  absence de réseau. Les confondre a coûté exactement ce que le cache existait pour
  éviter : un démarrage en sous-sol supprimait le jeton, donc déconnectait
  d'une app où l'on ne peut plus entrer (le code arrive par email), et ce
  `setSession(null, null)` atteignait le gestionnaire de déconnexion de
  `DataContext`, qui vidait le cache.
- **L'identité du membre est gardée localement** (`pp-club-user`), séparément de
  la donnée : un démarrage sans réseau doit savoir *qui* est connecté sans le
  demander à `/auth/me`. Identité seulement — tout ce qui s'affiche vient du
  cache de `DataContext`.
- Quand rien n'est connu — un install antérieur au changement, un stockage qui
  refuse — on montre l'écran de connexion mais **on ne détruit rien** : ni le
  jeton dans SecureStore (`localStorage` sur le web), ni le holder, dont le
  passage à `null` serait lu comme une déconnexion. Le prochain lancement qui
  obtient une réponse tranche.
- Le cache n'est vidé que sur une déconnexion **réelle** : le membre s'est
  déconnecté, ou le serveur a refusé sa session. Les clubs partagent des
  téléphones, donc ce vidage-là doit rester. **« Personne de connecté » ne se
  lit qu'une fois la session tranchée** (`authLoading`, #872) : le web vidait
  pendant la restauration, donc à chaque démarrage, juste avant de lire. Les
  suites de chaque contexte simulent l'autre et n'y voyaient rien ;
  `src/test/sessionRestore.test.tsx` monte les deux, comme
  `offline-cold-start.test.tsx` dans l'app.
- **L'entrée nomme son membre, et la séparation se joue à la LECTURE** (#509 sur
  mobile, comme #387 sur le web). Vider à la déconnexion suppose qu'une
  déconnexion ait lieu et qu'elle aboutisse — `clearCache` avale ses propres
  échecs, et un basculement de profil n'y passerait pas du tout. `readCache`
  refuse l'entrée d'un autre : ça ne suppose rien. Le vidage reste, en filet.
- **Refuser n'est pas supprimer.** Une entrée qui n'est pas la nôtre est laissée
  en place : elle appartient toujours à quelqu'un, et la prochaine écriture
  l'écrasera de toute façon. Le cache tient un membre à la fois.
- Rien n'est attribué à personne, dans les deux sens : sans membre connu,
  `readCache` ne rend rien et `writeCache` n'écrit rien. Une entrée sans
  propriétaire est exactement ce que ce cache ne doit plus jamais contenir — les
  entrées d'avant #509 en sont, et sont donc refusées une fois, puis
  réécrites par le premier fetch.
- Le membre voyage **avec le jeton**, dans le holder de `utils/api.ts` :
  `DataProvider` enveloppe `AuthProvider`, donc `DataContext` ne peut pas
  atteindre `useAuth()`. Un seul setter pour les deux (`setSession`), pour qu'un
  jeton ne puisse jamais être publié sans dire de qui il est.
- Au démarrage, `AuthContext` publie le membre **avant** d'interroger le réseau,
  depuis `pp-club-user` : sur un boot sans signal il n'y aura pas de réponse
  plus tard, et sans membre il n'y a pas de cache à lire. `DataContext`
  n'hydrate donc rien tant qu'aucun membre n'est connu — et ce n'est pas une
  déconnexion : seul le jeton qui passe à `null` en est une.

### Une modification qui n'a pas été enregistrée (#884)
- **L'écran change avant l'envoi, et un échec se dit.** Hors ligne, un refus ou
  une panne du serveur laissaient la valeur à l'écran jusqu'au prochain
  chargement, qui la reprenait sans un mot. « Non enregistré : disponibilité »,
  la raison, et « Réessayer » là où ça peut servir : `src/lib/saveFailures.ts`
  porte les mots, web et app. **Rien ne part plus tard tout seul** : c'est le
  membre qui redemande.
- **Une nouvelle écriture optimiste passe par `save`** (app, `DataContext`) **ou
  `api()`** (web, `src/lib/apiWrite.ts`), jamais par un `fetch` avec
  `.catch(() => {})`. Ce qui est attendu (une adresse, le créneau d'un match,
  un import) garde sa phrase dans son formulaire. `quiet` : une écriture que
  personne n'a demandée (le score d'une feuille ouverte, #865).
- **Dans l'app, l'écran revient à ce que le serveur tient.** `SaveLedger`
  (`mobile/utils/saveLedger.ts`) garde ce qui est enregistré, et ce qui est en
  route par-dessus ; un échec retire sa modification, sans défaire à la main ce
  que les autres ont fait. `apply` est donc **idempotent** : un chargement
  parti avant une écriture la fait rejouer par-dessus sa réponse.
- **Juste après le lancement**, l'écran est celui du cache et le premier
  chargement est en route : une réponse donnée là n'était pas envoyée, et le
  chargement la remplaçait. Elle l'attend maintenant, puis part.
- **Dans l'app, l'avis est la feuille de l'app** (`Sheet`, `SaveFailureNotice`) :
  du bas sur un téléphone, centrée sur une tablette. Elle s'ouvre toute seule,
  et iOS ignore en silence un `Modal` demandé pendant qu'un autre est là ou s'en
  va — c'est justement « Enregistrer », qui ferme la feuille de composition, qui
  la provoque. Tout `Modal` déclare donc sa présence (`useOverlay`,
  `utils/overlays.ts`), et une feuille que personne n'a ouverte attend
  (`useOverlayFree`).
- **« Réessayer » n'écrase jamais plus récent.** L'app recharge d'abord, puis ne
  renvoie que si `read` rend encore ce qu'il rendait ; une composition refaite
  entre-temps reste, et l'app le dit. Le web n'a pas ce `read` : il ne compare
  qu'à ses propres écritures (`saveTargets`, par champ, routes simple et `batch`
  confondues).
- **Sur le web, la valeur reste à l'écran**, donc l'avis n'a pas de « Fermer » :
  « Recharger » montre ce qui est enregistré, et l'avis ne part qu'à ce
  moment-là. `reloadData` ne repasse ni par le cache ni par l'écran
  d'attente ; sans réseau, « Recharger » rend les dernières données connues, sans
  quoi l'avis resterait sur le pied de chaque feuille.
- Un échec est à la session qui l'a eu : une déconnexion ou un autre profil
  l'oublie, sans quoi « Réessayer » l'enverrait au nom de quelqu'un d'autre.
- « Une réponse Oui » n'appelle la demande d'avis (#781) qu'une fois enregistrée.

### Quand quelque chose plante (#887)
- **Une erreur d'affichage se dit** : « Quelque chose s'est mal passé »,
  « Recharger », « Signaler un problème ». Sur le web, `ErrorBoundary` est posé
  deux fois : autour de la page (le menu reste, aller ailleurs réessaie) et
  autour de tout. Dans l'app, une fois, autour des contextes ; le même écran
  répond à une erreur levée par un geste, qui fermait l'app (`onFatalError`).
- **Et elle se sait** : `POST /api/error-reports`, puis un e-mail à
  `CONTACT_EMAIL` (`src/lib/contact.ts`). `src/lib/errorReports.ts` est la
  règle, web, app et API ; les 500 de l'API passent par `app.onError`, et une
  route qui rattrape sa propre erreur appelle `reportServerError`.
- **Un rapport ne dit jamais qui** : ni session, ni membre, ni club, et l'écran
  par sa forme (`/joueurs/:id`, `match/[gameId]`), une adresse pouvant porter un
  jeton d'invitation. Le message est nettoyé par qui l'envoie **et** par l'API
  (`scrubErrorText`). La politique de confidentialité et les formulaires des
  stores le disent : y ajouter un champ, c'est changer les trois.
- **Une ligne par erreur, pas par occurrence** (`error_reports`, 0090) : un
  e-mail par jour et par erreur, dix par jour en tout. La route est publique, et
  ces e-mails partagent leur quota avec les codes de connexion. Oubliée 90 jours
  après sa dernière apparition.
- **Une base qui ne répond plus n'envoie rien** : c'est elle qui compte.
- Une perte de réseau, un refus de l'API ou une extension du navigateur ne sont
  pas des pannes (`isWorthReporting`). Rien ne part d'un build de développement
  de l'app.
- **Lire une pile du web** : le rapport porte le commit ; `npx vite build
  --sourcemap` sur ce commit, avec le même `COMMIT_SHA`, rend les positions.

### Mobile UI
- **Page-header actions use `HeaderAction`** (`src/components/Button.tsx`) — icon
  only below `md:`, icon + label above. Their labels are long ("Importer depuis
  la FFTT" is 205px); two side by side push the header onto extra rows on a
  phone. Never add a bare text button to a `PageHeader`'s `actions`.
- **Row actions use `RowActions`** — the "…" menu, which is a bottom sheet. Pass
  `menuOnly` on cards so it is the menu at every width. Mark an action
  `desktopOnly` when it has no usable mobile form yet.
- Interactive targets are 44px below `md:`; the shared button classes already
  handle it. See `src/components/Button.tsx`.
- **Tout style de `TextInput` fixe son `letterSpacing`.** iOS invente un
  interlettrage sur le *placeholder* si le style n'en déclare pas :
  « R e c h e r c h e r   u n   j o u e u r » à la place de « Rechercher un
  joueur ». Invisible partout sauf sur un appareil, et invisible à tout test de
  rendu — la chaîne est correcte, ce sont les glyphes qui sont mal posés.
  Corrigé en #118 sur `login.tsx`, puis oublié sur quatre champs de recherche
  ajoutés depuis, dont un repéré sur une capture de store (#520).
  `mobile/__tests__/text-input-letter-spacing.test.ts` lit les sources et
  casse le build sur le suivant.
- **Tout `Modal` tourne avec le téléphone (#625).** Sur un iPhone, iOS
  présente un `Modal` en portrait seul si on ne lui passe pas
  `supportedOrientations` : ouvrir une feuille téléphone couché redressait
  l'écran sous les mains du membre. `Sheet` passe `MODAL_ORIENTATIONS`, et tout
  autre `Modal` aussi — quatre orientations et non trois, parce qu'un iPad
  les admet toutes par défaut et qu'une liste plus courte lui en retirerait
  une ; l'Info.plist garde l'iPhone à l'endroit. Invisible à tout test de
  rendu : `__tests__/modal-orientations.test.ts` lit les sources.
- **Couchée, une feuille reste une feuille, réglée pour ~400 pt de haut**
  (`Sheet`) : le panneau tient dans la zone sûre (l'encoche est à un bout ou à
  l'autre), s'arrête à une colonne de lecture (`SHEET_MAX_WIDTH`, centrée — à
  874 pt, une ligne étirée est un nom à un bout et sa case à l'autre), et prend
  la hauteur moins une lisière de fond (`SIDEWAYS_GAP`), **quel que soit le
  `maxHeight` de l'appelant** : c'est une part d'un téléphone debout, et 60 %
  de 402 pt ne tient pas trois boutons. Ce qui dépasse défile — d'où la règle
  du `flexShrink` ci-dessous. `dense` (#623) prend toute la largeur et règle
  ses marges lui-même. Une page sheet (`presentationStyle="pageSheet"`)
  devient plein écran couchée : son `SafeAreaView` garde aussi les côtés, ce
  qui éloigne son en-tête et son pied du bord et des coins arrondis.
- **Le fond d'une feuille est derrière le panneau, pas autour** (#625). Quand
  le `Pressable` du fond enveloppait le panneau, le panneau devait réclamer
  chaque toucher (`onStartShouldSetResponder`) pour qu'un tap sur lui ne
  ferme pas la feuille — et une vue qui tient le *responder* prive de son
  geste la `ScrollView` native en dessous. Une feuille ne défilait donc que
  si le doigt partait d'un bouton : glisser sur un libellé, un texte ou un
  vide ne faisait rien. Debout, presque tout tient et ça ne se voyait pas ;
  couché, toutes les feuilles défilent, et l'éditeur d'entraînement ne
  laissait plus atteindre ses dates. Le fond est maintenant le frère du
  panneau, en `absoluteFill` sous lui : rien n'a plus à avaler un toucher.
- **Et VoiceOver lisait la feuille d'un bloc.** Un `Pressable` est *un*
  élément d'accessibilité : en enveloppant le panneau, il en faisait un seul,
  dont le libellé était toutes les lignes mises bout à bout (« Désigner un
  administrateur, Rechercher un joueur, Camille Bernard… »), et aucune ligne
  ne s'atteignait seule. Derrière le panneau, chaque ligne est la sienne, et
  le fond est un bouton « Fermer » : VoiceOver n'a pas de tap à côté, et
  plusieurs feuilles n'ont pas d'autre sortie.
- **Le clavier est l'affaire de `Sheet`** (#628), pas de chaque feuille.
  Chacune décidait seule, et quatre sur six ne faisaient rien : couché, le
  clavier prend ~200 pt sur 402, et le lien d'un canal se tapait à l'aveugle
  dessous. Le panneau monte au-dessus du clavier, plafonné à ce qu'il laisse,
  et ce qui ne tient plus défile — d'où, là aussi, le `flexShrink`. **Plus de
  `KeyboardAvoidingView` dans une feuille** : il ajouterait la hauteur du
  clavier une seconde fois. Sur iOS seulement : Android ouvre un `Modal` en
  `SOFT_INPUT_ADJUST_RESIZE`, sa fenêtre rétrécit déjà. Mesuré au bord haut
  du clavier et non à sa hauteur, pour qu'un clavier flottant d'iPad ne
  soulève rien.
- **L'agenda passe par `expo-calendar/legacy`** (#751). Depuis Expo SDK 57
  (#589), la racine du paquet exporte encore `createEventInCalendarAsync`, mais
  comme un bouchon qui **lève toujours** : de 1.5.0 à 1.8.0, « Ajouter à mon
  agenda » répondait « Impossible d'ouvrir le calendrier » sur tout appareil,
  match comme séance. Les tests remplaçaient tout le module et n'y voyaient
  rien. La nouvelle API (`calendar.addEventWithForm()`) demande un calendrier,
  donc la permission refusée exprès (#418). `__tests__/expo-calendar-legacy.test.ts`
  lit les sources. **Après une montée de SDK, chercher les « will throw in
  runtime » des paquets** : un mock de module entier les rend invisibles.
- Dialogs go through `ModalShell`, which makes them bottom sheets below `sm:`.
  Never use `window.confirm` — it is silently inert on iOS Safari once a member
  blocks dialogs. Use `useConfirm` (#375).
- **Une liste défilante dans une feuille déclare `flexShrink`.** React Native
  met `flexShrink` à 0 par défaut, contrairement au web : sous le panneau
  plafonné de `Sheet`, une `ScrollView` réclame alors toute la hauteur de son
  contenu et pousse le pied de page *dehors*, par-dessus le fond. Trouvé sur la
  feuille de composition d'un club à neuf équipes — invisible sur le club de
  démo, qui en a deux, et invisible à tout test de rendu, jest n'ayant pas de
  moteur de mise en page. `__tests__/sheet-scroll-shrink.test.ts` lit les
  sources et casse le build sur la suivante.
- **Le bouton « Annuler / Fermer » d'une feuille est dans `selection.actions`**,
  même seul : `selection.cancelBtn` déclare `flex: 1`, une largeur dans la
  rangée, mais une hauteur partant de zéro dans la colonne de la feuille — le
  libellé est rogné et il reste un bouton gris vide (#747, et « Changer de
  profil » depuis #640). `__tests__/sheet-cancel-row.test.ts` lit les sources.
- **A licensee's coordinates are `EmailRow` / `PhoneRow`** in the app
  (`mobile/components/ContactRows.tsx`, #503) — the fiche joueur and Mon compte
  had drifted into two identical copies of them, wa.me URL included. Copying is
  an explicit button, never a long-press: the gesture has to be findable on
  someone else's phone. Tapping the number still opens WhatsApp — the club
  already has that one in its fingers, and a second affordance must not move the
  first.

### Passer d'un match à l'autre (#552)
- **L'écran de match est une étape, pas une feuille.** On y arrivait des
  Journées ou d'une équipe, et on en repartait par le bouton retour pour ouvrir
  celui d'à côté — un dirigeant qui relève les dispos d'une journée, un
  capitaine qui prépare sa phase. Le voisinage était connu au moment de
  l'ouverture, et jeté.
- **Deux axes, et c'est l'écran d'appel qui tranche**, jamais une déduction
  faite sur place : `from=round` depuis les Journées — les autres matchs du
  club sur cette journée-là, dans l'ordre des équipes — et la phase de l'équipe
  partout ailleurs, y compris quand rien n'est dit (l'accueil, Mes matchs, une
  notification). Les proposer tous les deux à la fois mettrait deux sens sur un
  même geste, et aucun ne serait devinable.
- **Un voisin est une paire (rencontre, équipe)**, jamais un `gameId` : l'écran
  est la vue d'*une* équipe sur une rencontre — c'est déjà pourquoi la
  notification de #495 ne porte pas d'équipe — et sur l'axe journée le voisin
  est justement une autre équipe.
- `gameNeighbours` (`src/lib/gameNeighbours.ts`) est la seule dérivation, et
  elle rend `null` quand l'axe ne tient que ce match : un bouton qui ne mène
  nulle part ne s'affiche pas, et le dire là évite que chaque appelant le
  redécide. L'axe équipe passe par `teamPhaseEntries`, donc le balayage
  parcourt exactement la liste qu'affiche « Tous les matchs de l'équipe » —
  une seconde dérivation de la même chose les laisserait diverger.
- **Une journée est par poule** (#474) : « Journée 5 » est autant de lignes
  `MatchDay` que le club a de poules, et la ligne d'une équipe est celle de son
  propre groupe. Filtrer sur le numéro seul attraperait la phase suivante, qui
  renumérote à partir de 1.
- **Deux équipes du club l'une contre l'autre font une seule carte** sur les
  Journées du téléphone (#886) : les deux badges, dans l'ordre du titre, et une
  ligne « Compo » par équipe. Elle s'ouvre sur l'équipe du membre, sinon sur le
  plus petit numéro ; l'autre côté reste une étape du balayage, l'écran du
  match étant la vue d'une équipe.
- L'ordre de l'axe journée est celui des équipes par numéro — celui de la
  matrice, et celui dans lequel les cartes du téléphone sont construites. Le
  match du membre qui regarde passe en tête de cette liste-là, mais c'est une
  mise en avant, pas un second ordre.
- **Un lien sans `?equipe=` ouvre quand même le match** (#819) : il
  répondait « Match introuvable » pour une rencontre qui existe.
  `gameViewTeamId` (`src/lib/gameShare.ts`) choisit le côté comme
  `sharedGameOpening` le ferait pour le seul profil à l'écran — l'équipe où
  il joue, puis une équipe de son club, puis la recevante — et une équipe
  demandée qui n'est pas du match compte pour aucune. L'URL est réécrite en
  place pour nommer le côté choisi. « Introuvable » ne dit plus que la
  rencontre n'existe pas.
- **Le déplacement se fait en place** (`setParams`), jamais empilé : le retour
  doit ramener à la liste d'où l'on vient, pas rejouer les dix matchs
  traversés. Le scroller est clavé sur la rencontre, sans quoi on arrive au
  milieu du match suivant, là où le doigt a laissé le précédent.
- **Les points du carrousel de l'accueil, sous la carte d'en-tête** — mêmes
  6 pt, même point courant allongé, même rang. Un carrousel existe déjà dans
  cette app et c'en est un, donc c'est celui-là.
- Ils restent un **indicateur et non une commande**, pour la raison même des
  points de l'accueil : 6 pt n'est pas une cible, et ce qui déplace est le
  geste. Qui cherche un match précis a toujours la liste d'où il vient, à un
  retour — c'est-à-dire exactement ce qu'il avait avant, donc rien n'est
  retiré.
- Ils portent plus loin qu'il n'y paraît : `12n + 6` points de large, donc le
  rang d'un club à neuf équipes fait 114 pt d'une colonne de 343, et
  vingt-huit tiendraient encore. Une bande d'étiquettes nommées a été essayée
  et écartée : elle réglait un problème de repérage au prix de deux carrousels
  dissemblables dans la même app.
- **L'onglet allumé suit l'axe**, pas le fait d'être un match. `from=round`
  allume Journées, tout le reste allume Équipes — y compris quand rien n'est
  dit, puisque l'axe est alors la phase de l'équipe. Un match ouvert depuis
  l'accueil ou depuis une notification allume donc Équipes et non plus
  Journées : ce qu'on y feuillette est le calendrier d'une équipe.
- `gameAxisFromParam` est le seul endroit qui lit ce paramètre, et **deux
  choses l'appellent** : l'écran, qui décide de ce que fait un balayage, et
  `pathToTab`, qui décide de l'onglet allumé dessous. Deux copies de la valeur
  par défaut finiraient par diverger, et le menu contredirait les points.
- **Le balayage ne prend rien au défilement vertical** : il n'est réclamé que
  franchement latéral (`claimsSwipe` — au-delà de 16 pt, et deux fois plus en
  travers qu'en hauteur), et jamais au poser du doigt, qui est un tap
  appartenant à la ligne en dessous. Il couvre tout l'écran et non la seule
  carte, donc la zone de geste est plus grande que celle d'un carrousel
  paginé. Sa règle est testée à part (`claimsSwipe`, `swipeDirection`) : le
  `gestureState` d'un `PanResponder` se construit sur un historique tactile
  qu'aucun événement synthétique ne porte, donc ce que le test d'écran
  vérifie, c'est ce que l'écran *fait* d'un balayage, pas comment RN le
  détecte.

### La fiche équipe de l'app, et les actions d'un match (#868)
- **La fiche se balaie d'une équipe du club à l'autre**, comme un match à
  l'autre (#552) : `teamNeighbours` (`src/lib/teamNeighbours.ts`) suit l'ordre
  de la liste des Équipes, dans la phase de l'équipe — donc une seule
  fédération. En place (`setParams`), points sous l'en-tête, et le retour par
  balayage du navigateur est coupé tant qu'il y a une voisine. Rien dans un
  volet : la liste est à côté.
- **Planning et Matchs sont dans « Calendrier »**, plus au pied de la fiche,
  sous la poule. Sur une tablette, un seul bouton : « Tous les matchs » y
  porte déjà le planning dans son volet.
- **Un match de « Tous les matchs » tient en deux lignes sur un téléphone**
  (#869, `CompactGameCard`) : journée et date, adversaire, puis le score — ou
  l'heure d'un match à venir. Ni division, ni poule, ni badge d'équipe : ce
  sont ceux de toute la liste. Ni joueurs : le planning les montre, pour tous
  les matchs à la fois. Cette liste-là seulement ; Journées et « Mes matchs »
  gardent `MatchHeader`.
- **Les points de l'effectif sont ceux de la phase de l'équipe**
  (`formatRankingShort` : le classement à l'AGR), sur la fiche et dans
  « Modifier l'équipe ». Rien pour qui n'en a pas.
- **« Composer » et « Feuille » sont côte à côte dans « Disponibilités »**,
  au-dessus des joueurs. Une composition importée (#866) laisse « Composer »
  en place, cadenassé, plutôt qu'une phrase ; qui ne compose pas ne le voit
  pas, et « Feuille » prend la rangée.

### Modifier le match depuis l'app (#861)
- **La date, l'heure, et qui reçoit**, sur l'écran du match
  (`GameSlotSheet`) ; l'adversaire et la création restent sur le web.
- `mayMoveGame` (`src/lib/teamAuthority.ts`) est la règle du créneau, web et
  app : administrateur général, ou administrateur du club **recevant**.
- **Inverser la rencontre** (deux clubs qui échangent, ou qui jouent toujours
  chez le même) est à l'administrateur de **l'un ou l'autre** club
  (`maySwapGameSides`) : un échange fait aussi d'un match à l'extérieur un
  match à domicile. À l'extérieur, la feuille n'offre que cela ; le créneau
  s'ouvre une fois l'inversion choisie, puisqu'on reçoit. La date annoncée est
  gardée, une date devinée ne devient pas confirmée.
- **Le score suit ses équipes** (`withSides`, et dans l'`UPDATE` de `PATCH
  /games/:id` : rejoué, il n'inverse qu'une fois).
- **Le calendrier ne sort pas de la saison** (`seasonBounds`), et un match
  enregistré hors de la sienne s'ouvre sur la bonne année, en le disant (#859).
- **Attendu, pas optimiste** (`moveGame`), et refusé hors connexion. Une date
  sans heure n'est pas acceptée là où elle resterait « à confirmer » (#287).

### Partager un match (#747)
- **Le lien est `/match/<id>?equipe=<équipe>`**, pas `/journees/<id>` : l'ouvrir
  pose la question « sous quel profil ? », et passer d'un match à l'autre dans
  l'app ne doit jamais la poser. C'est aussi le **seul chemin** que réclament
  les liens universels (`apple-app-site-association`, `assetlinks.json`,
  `associatedDomains` et `intentFilters` dans `mobile/app.json`) :
  `src/test/universalLinks.spec.ts` tient les quatre d'accord. L'équipe n'est
  qu'un indice — celle de qui partage.
- **Le profil qui ouvre est une seule règle, `sharedGameOpening`**
  (`src/lib/gameShare.ts`), web et app : parmi les profils que la session
  atteint (`reaches`, délégations comprises), celui qui **joue** le match
  (effectif, capitaine, ou nommé dans la composition — un renfort). Un seul :
  on bascule. Plusieurs (un parent et son enfant dans la même équipe) : **on
  demande**. Aucun : un profil d'un des deux clubs, le courant d'abord. Rien :
  le profil courant. Le club tranche, et la fédération vient avec : Gilles
  resté sur Rixheim ouvre un match AGR sous Landser.
- **Pas de ligne « groupe de l'équipe »** : WhatsApp n'a aucun lien qui écrive
  dans un groupe donné — un lien d'invitation (`whatsappLink`) ne fait que
  l'ouvrir. Une première version copiait le message puis ouvrait le groupe, et
  le membre devait coller ; retirée. « Envoyer sur WhatsApp » (`wa.me/?text=`)
  ouvre le « envoyer à » de WhatsApp, message écrit, et le groupe de l'équipe
  y est une conversation parmi les autres.
- **Sur le web, le bouton est sur l'écran du match et dans la fenêtre d'un
  match** (`GameQuickView`) : sur un ordinateur, « Détails » mène à la matrice
  et non à l'écran du match, donc la fenêtre est le seul endroit où il serait
  trouvé. Il s'y ouvre au-dessus (`z` 50), et `ModalShell` ne laisse plus que
  la fenêtre du dessus répondre au clavier : un Échap fermait les deux.
- **Rien pour l'agenda une fois le match passé.**
- **« Ajouter à mon agenda » d'un match est une ligne de ce menu**, plus une
  icône : partout où l'icône d'agenda d'un match était (accueil, écran et
  fenêtre du match, matrice des Journées), c'est l'icône Partager, et la ligne
  n'apparaît que sur une date confirmée (#429). Les entraînements gardent leur
  icône d'agenda. Dans l'app, l'écran d'agenda du système se présente
  **par-dessus** la feuille, qui ne se ferme qu'après : iOS le présente sur le
  contrôleur du dessus qui n'est pas en train de se fermer, et une feuille
  fermée d'abord ne lui laisse rien.
- **Dans l'app, un lien n'est pas une route** : `+native-intent` le retient
  (`utils/sharedGameLink.ts`) et envoie le navigateur à l'accueil ;
  `SharedGameLinks`, monté avec une session comme le push, l'ouvre ensuite.
  Un lien touché déconnecté survit donc à la connexion — sur le web aussi
  (`returnPath`, en `sessionStorage` : la connexion Google quitte le site).
- **Les liens universels sont natifs** : seule une nouvelle version les
  porte, une mise à jour OTA non. D'ici là le lien ouvre le web, qui choisit
  le profil de la même façon. `assetlinks.json` liste la clé de signature de
  Play **et** la clé d'importation d'EAS, pour qu'un build interne installé
  depuis EAS ouvre aussi le lien.

### Partager une journée (#783)
- **Les matchs du club sur une journée, en trois formes** : le texte (une puce
  par match — division, rencontre recevant d'abord, quand, domicile ou
  extérieur — puis le lien), le lien seul, et une **affiche** carrée à poster
  en image, le logo du club à côté de son nom quand il en a un. « Partager la
  journée » sur l'écran Journées, web et app, **pour tout membre** : c'est le
  calendrier du club, que chacun y lit déjà.
- `roundShare` (`src/lib/roundShare.ts`) est la seule dérivation : les équipes
  du club **dans la phase à l'écran**, dans l'ordre de leurs numéros, leurs
  rencontres de ce numéro de journée. Une phase est à une fédération (#645),
  donc on partage **la fédération en vigueur** : Kembs partage sa journée FFTT
  et sa journée AGR en deux fois. Deux équipes du club qui se rencontrent font
  un match, listé une fois.
- La feuille s'ouvre sur la journée du téléphone (ou l'active, sous une
  matrice qui en montre trois) et porte son propre sélecteur de journée.
- **Dans l'app, l'entrée est sur ce qu'elle partage** : sur un téléphone, une
  icône à côté du titre de la carte « Journée N » (`Switcher`, `titleAction`),
  pas une rangée à elle, qui repoussait les matchs d'autant ; sur une
  tablette, dont la matrice ne choisit aucune journée, un bouton libellé au
  bout de la ligne de la saison. Sur le web, l'action d'en-tête de la page
  (`HeaderAction`, icône seule sous `md:`).
- **Le lien est celui de l'accueil** (#608), `/journees?phase=…&journee=…`,
  pas un chemin de partage à lui : une journée ne pose pas la question du
  profil (#747), et les liens universels restent ce qu'ils sont — aucune
  version native pour lui. Dans l'app il ouvre le web, qui revient sur la
  journée après la connexion (`returnPath`).
- **L'affiche est une liste de formes** (`roundFlyerLayout`) dans un carré de
  1080 : toute la mise en page est là, testée sans plateforme, et deux petits
  interprètes la dessinent — un canvas sur le web (`roundFlyerCanvas.ts`),
  react-native-svg dans l'app (`RoundFlyer`). **Douze lignes à pleine hauteur ;
  au-delà, les lignes rétrécissent**, texte compris : tout tient sur une image.
  Ni l'app ni la bibliothèque ne mesurent le texte, donc chaque ligne est
  ajustée sur une estimation (`estimateWidth`) volontairement large ; le canvas
  mesure et ne rétrécit que si elle a été courte.
- **Le web attend ses polices avant de dessiner** (`document.fonts.load`) : un
  canvas dessine dans la police de repli et ne redessine jamais. L'affiche se
  partage en fichier là où le navigateur sait le faire (`navigator.canShare`),
  et s'enregistre toujours — un ordinateur poste depuis un fichier.
- **Dans l'app, l'image est l'instantané de react-native-svg** (`toDataURL`),
  natif dans tout binaire. Il n'attend pas une image : l'affiche n'est offerte
  qu'une fois le logo dessiné, ou sans lui passé quatre secondes. Le fichier
  est écrit par `expo-file-system` (dans `expo`, donc partout) et partagé par
  **`expo-sharing`, module natif livré à partir de 1.10.0** — React Native ne
  partage que du texte sur Android. Il ne s'importe que depuis
  `utils/imageShare.ts`, dans un `try` : sur un binaire plus ancien, iOS passe
  le fichier à la feuille de React Native, Android dit « mettez l'app à jour ».
- Une journée sans match du club se dit, et n'offre que le lien.

### Résultats (#793)
- **Le score est sur la rencontre** (`games.home_score` / `away_score`, recevant
  d'abord), pas sur l'équipe : une seule ligne, que les deux clubs voient. Les
  deux ou aucun — `POST /games/:id/score` refuse une moitié, et `null, null`
  efface.
- **Qui saisit : `mayEnterScore`** (`src/lib/gameScore.ts`), la règle des
  compositions (`mayManageTeam`) sur l'une ou l'autre équipe — capitaine, admin
  de son club, admin général. Pas celle de `PATCH /games/:id`, réservée aux
  admins : déplacer un match est l'affaire du club, mais c'est le capitaine qui
  est à la table quand le score tombe.
- Rien ne s'affiche **avant le jour du match** sauf un score déjà là : un
  formulaire pour un match pas joué est une question sans réponse. Web et
  app : `GameResult` (#801, ci-dessous).
- **Dans la matrice des Journées, l'en-tête d'un match ouvre sa fenêtre**
  (`GameQuickView`, `fromMatrix`), pour tout le monde : celle de l'accueil et
  de la fiche équipe — résultat, dispos, composition. Aucune cellule ne menait
  à un match, et l'en-tête n'ouvrait que l'éditeur du créneau, à un
  administrateur. Celui-ci est maintenant **« Modifier le match »** dans la
  fenêtre (`onEdit`), offert à qui peut déplacer le créneau (#294) ; un
  administrateur de club sur un match à l'extérieur lit pourquoi il n'y est
  pas. Plus de « Détails » depuis la matrice : il y ramenait. Une journée sans
  match ouvre toujours la création. Sous l'adversaire, le score et sa pastille
  (`GameScoreLine`), en lecture.
- **Un match « miroir » retourné à l'import retourne aussi son score**
  (`home_score = away_score, away_score = home_score` : SQLite lit les membres
  de droite avant d'écrire).
- **Partager la journée offre Programme / Résultats** dès qu'un match a un
  score, et s'ouvre sur les résultats. Une seule dérivation (`roundShare`, qui
  porte `score` et `outcome`), deux mises en page qui partagent leur cadre
  (`flyerFrame`) : `roundFlyerLayout` et `roundResultsFlyerLayout`, choisies
  par `roundFlyer`. Un match sans score garde sa ligne, avec un tiret et sans
  pastille V / N / D.
- **Le texte des résultats est fait pour une conversation** (#799) :
  « • Anould 2 - Rixheim PPA 1 : 7-7 🤝 » — la rencontre, puis le score, puis
  💪 / 🤝 / 😕. **Pas de division** (l'affiche la porte), et **pas de pastilles
  de couleur** 🟢🟡🔴 : un daltonien ne les distingue pas, une forme se lit
  sans couleur. Sans score : « résultat à venir ⏳ ».

### Le score sous le titre, et une saisie qui tient le total (#801)
- **Le résultat est une ligne sous le titre de la rencontre**, pas une carte à
  part : l'icône, puis « 3 – 11 » dans l'ordre du titre (recevant d'abord).
  **Pas de mot, pas de noms** — le titre juste au-dessus les donne, dans le
  même ordre. Partout où le match est montré : en-tête du match (une bande
  teintée, qui ouvre la saisie), cartes des Journées, « Tous les matchs »,
  « Mes matchs » (le `result` de `MatchHeader` dans l'app) ; fenêtre et écran
  du match, en-tête de la matrice sur le web. `GameResult` des deux côtés.
- **Les icônes sont celles du texte partagé (#799)** — 💪 🤝 😕 — en trait comme
  Domicile / Extérieur, sur une pastille teintée vert / ambre / rouge :
  `OUTCOME_GLYPHS` (`src/lib/outcomeGlyphs.ts`), des chemins SVG dessinés par
  le web et par react-native-svg. **Pas de police d'icônes** pour trois
  glyphes : MaterialCommunityIcons pèse ~1 Mo dans chaque mise à jour.
- **Joué, sans score** : « Saisir le score » pour qui peut saisir
  (`mayEnterScore`), « Résultat à venir » pour les autres. Sur une carte des
  Journées, la ligne prend la place de « 4 dispo · Compo 4/4 » dès le jour du
  match : dispos et composition ne sont plus une question.
- **Une ligne par club dans la saisie**, son score au bout : un nom long
  (« Troyes OS - Noës TT 1 ») y a toute la largeur, et chaque nombre est à
  côté de son club.
- **Le total est celui de la division** (`playersPerGame`) : 3 joueurs → 10
  parties, 4 → 14, 6 → 20 (`SCORE_TOTALS`, `gameScoreTotal`). **En quittant un
  champ, l'autre est déduit** (`otherSideScore`) — dans les deux sens, du
  dernier tapé. Enregistrer directement depuis un champ ne le « quitte » pas
  pour React Native : la sauvegarde déduit donc aussi, depuis le côté tapé en
  dernier (`lastEdited`). Seul un score que le total ne peut pas contenir
  (15 sur 14) est refusé, et dit.
- **Un autre nombre de joueurs n'est contrôlé par rien** : une division d'un
  format qu'on ne connaît pas doit pouvoir enregistrer son résultat. Pas de
  défaut à 4 comme `playersRequired` : il refuserait chaque bon score d'une
  division à trois.
- **L'API refuse aussi** (`POST /games/:id/score`, 400 `score_total` avec le
  total), la division lue par la journée et la poule — testé sur un SQLite
  migré (`scoreTotal.test.ts`), une jointure ne se vérifiant pas sur un faux.
  Un résultat **importé** n'est pas contrôlé : il est officiel (#804).

### Résultats FFTT (#804)
- **Un résultat se saisit ou s'importe, et l'un ne remplace pas l'autre en
  silence.** La FFTT publie le score sur le point d'accès que lit déjà
  l'import du calendrier (`xml_result_equ.php`, `scorea` / `scoreb`, ou
  `res_1` / `res_2` dans le lien) ; l'import du calendrier l'ignore toujours.
- **Deux entrées.** Dans la saisie du score (`GameScoreDialog` sur le web,
  `GameScoreSheet` dans l'app — donc partout où l'en-tête d'un match l'ouvre,
  la matrice des Journées comprise), « Récupérer depuis la FFTT » **remplit
  les champs** ; rien n'est écrit avant « Enregistrer ». Sur Journées (web),
  « Résultats FFTT » (`ImportFfttResultsModal`) revoit tous les résultats
  publiés des poules où le membre dirige une équipe, puis les écrit.
- **Un blanc se remplit ; un score saisi autrement est montré**, et remplacé
  seulement si on le demande — la règle des dates (#289). Un score
  **importé** que la fédération a corrigé depuis (`updated`) se met à jour sans
  demander : personne ne l'avait saisi.
- **Ce qui est publié fait foi, tel quel** : un 6-3 de dix parties s'importe,
  le total de la division (#801) ne contrôle que ce qu'on tape. Un 0-0 n'est
  pas un match, c'est un exempt.
- **Forfait et pénalité à la FFTT** (`src/lib/ffttFaults.ts`, vérifié sur les 45
  poules de GE 7) : le fautif a souvent un score **vide** (« 10 », « ») ; ou
  c'est un 10-0 comme un autre, et seul le classement de la poule le dit (`pf`,
  par équipe). Lequel des deux, c'est la feuille : personne de ce côté, un
  forfait ; ses joueurs y sont, une pénalité. On ne lit donc le classement que
  s'il y a un 10-0, et une feuille que pour une équipe dont `pf` dépasse ses
  scores vides. Feuille illisible : ce 10-0 reste sans résultat, plutôt que de
  compter un point de trop. Un match sans aucun score publié reste « sans
  résultat », même quand la FFTT le compte forfait.
- Chaque résultat passe par `POST /games/:id/score`, sous `mayEnterScore`,
  comme une saisie — et y est marqué importé, donc
  verrouillé (#866, ci-dessous). La revue ne propose que les matchs que le membre peut saisir : les
  autres rencontres d'une poule sont l'affaire d'autres clubs.
- `src/lib/ffttResults.ts` est la seule dérivation, **sans DOM** (le scanner
  de #555), partagée par le web et l'app : l'app lit la FFTT depuis le
  téléphone comme le web depuis le navigateur (la FFTT bloque Cloudflare). Le
  rapprochement est celui de l'import du calendrier — l'id FFTT du match,
  sinon la paire d'équipes sur la journée — et un match « miroir » reçoit le
  score retourné.
- **La poule se lit par son id FFTT** (`Group.groupId`), et par
  `xml_equipe.php`, un club à la fois, seulement quand elle n'en a pas ou qu'il
  ne donne rien (#883) ; l'import du calendrier aussi. Interroger d'abord tous
  les clubs faisait 30 requêtes pour quatre poules, d'un coup, juste après
  celles des équipes et des salles.
- **Une poule non lue n'est pas une poule sans résultat** (#883) : « Aucun
  nouveau résultat » s'affichait dès qu'une seule requête avait répondu.
  `unread` les nomme, à la FFTT comme à l'AGR, et les feuilles aussi ; la revue
  le dit, et « Réessayer » ne redemande qu'elles.
- **dafunker se lit par `fetchTextFromBrowser`, et rien d'autre**
  (`ffttClient.ts`, web et app) : quatre requêtes à la fois, et une requête
  refusée est redemandée deux fois. Un nouvel appel y passe aussi.
- **Poules FFTT seulement** (`isFfttResultsGroup`) : une division de l'AGR, ou
  créée à la main, n'a pas d'id que dafunker connaisse.

### Résultats et classement de l'AGR (#831)
- **L'AGR publie ses résultats** : une page par poule
  (`agr-tt.fr/agrtt68/…/RESULTATS-Championnat_Classement.php`, un formulaire
  `secteur / phase / championnat / division / poule` en POST, sans cookie),
  chaque rencontre par journée (« 8 - 6 », « 14 - F », « --- » avant), et son propre
  classement. `src/lib/agrResults.ts` la lit, sans DOM. Le Bas-Rhin a
  la même page à une autre adresse (#858, plus bas) ; une poule de l'AGR sans
  organisation n'a pas de site, donc pas de résultats (`isAgrResultsGroup`).
- **On trouve une poule par le menu**, jamais par un formulaire reconstruit : la
  page d'accueil liste chaque poule en `onClick` (`parseAgrResultsMenu`), et
  `agrPoolRefsFor` y cherche le secteur (#858), la division (`divisionNameKey` : « Prom. HONNEUR »
  est « PROMOTION HONNEUR »), la lettre de la poule et le numéro de phase
  (`phase-agr-27-1` → 1) ; à défaut, « 999 », les deux phases ensemble.
- **Une équipe se rapproche par le nom AGR de son club** (`matchFederationClub`,
  le nom retenu par l'import du calendrier, #647) et son numéro ; une rencontre
  par la paire, dans un sens ou dans l'autre — un match « miroir » reçoit le
  score retourné.
- **Pas de CORS sur ce site** : l'app le lit depuis le téléphone, le web passe
  par `POST /api/agr-results`, un relais qui ne poste qu'à cette adresse et
  qu'un formulaire `isAgrPoolRef` admet (chiffres, capitales, une lettre — rien
  d'autre), sous session. Il n'écrit rien : un score passe par
  `POST /games/:id/score`.
- **Une source par poule** (`src/lib/poolResults.ts`, `resultsSourceOf`) : la
  FFTT ou l'AGR. Ce qui ne dépend pas de la source y vit — qui importe
  (`mayImportPoolResults`), ce que l'import ferait (`poolResultLines`, les
  règles de #804), « Récupérer depuis la FFTT / l'AGR » (`fetchGameScore`,
  `resultsFetchMessage`) — et `fetchPoolResults` demande chaque poule à la
  sienne. `ImportPoolResultsModal` est la revue des deux, nommée par sa
  `source`. L'API pose la même question sur deux colonnes
  (`publishesPoolResults`, dans `gameScore.ts` : `ffttResults` tire du DOM).
- **Le classement compte comme l'AGR** (règlement CRTT 05.2026,
  `poolStandings(…, 'agr')`) : les points d'une rencontre dépendent de l'écart
  (art. 43, 49, 57, 64, 68 — à 14 parties, 12-2 ou mieux 5 et 1, de 8-6 à
  11-3 4 et 2, 7-7 3 chacun ; `agrMatchPoints`, `AGR_BIG_WIN`) ; à égalité,
  **art. 80** : parties gagnées sur toute la poule, puis parties gagnées entre
  les équipes à égalité, puis points entre elles — un sous-ensemble encore à
  égalité recommence entre ses seules équipes. Manches et points de manche ne
  sont pas dans un score : au-delà, le rang est partagé. Un forfait vaut 5
  et 0, et la rencontre le dit (`games.forfeit`, #858).
- **Le site de l'AGR départage dans un autre ordre** (« jeu » entre elles avant
  « résultat » entre elles, l'inverse de l'art. 80 b et c) : on suit le
  règlement. Les deux poules de Landser donnent exactement le classement
  publié — c'est le test (`poolStandings.spec.ts`, sur les vraies pages,
  `__fixtures__/agrResultsPages.ts`).
- **La fiche équipe s'ouvre sur la phase de l'équipe du lien**, puis la phase
  active, puis la plus récente — la règle de l'app (`team/phase-games`). « La
  plus récente » seule ouvrait une phase retour préparée d'avance (#649), dont
  les rencontres sans date comptent comme jouées : Landser 2 montrait la
  phase 2, vide, classement et « Résultats AGR » compris, en pleine phase 1.
- **Une phase retour continue le classement de la phase 1** (#852,
  `firstLegOf`) : mêmes division, championnat, organisation et secteur, et
  exactement les mêmes équipes (club et numéro). La phase 1 garde son
  classement tel qu'elle s'est terminée ; celui de la phase 2 en part. **Compté
  sur les rencontres des deux phases, jamais recopié** : un résultat de la phase
  1 importé en retard fait donc bouger les deux, et « Résultats AGR » en phase 2
  lit aussi la phase 1. Lu sur les équipes et non sur `secondPhase`. Un seul
  club, ou une division, qui change : deux poules à part — toujours le cas à la
  FFTT.

### Les rencontres que le calendrier n'a pas (#840)
- **Importer les résultats importe aussi les rencontres manquantes.** Un
  calendrier importé pour une seule équipe (#287) ne porte aucune autre
  rencontre de la poule, et le classement (#806) n'en comptait qu'une par
  adversaire — celle contre cette équipe : FCJ Bootzheim 4 à sept matchs, tous
  les autres à un. L'import posait un score sur ce que nous avions et taisait
  le reste.
- `missingPoolGames` (`src/lib/missingPoolGames.ts`) est la règle, web, app et
  API : une rencontre **jouée** (elle a un score), ses **deux côtés des
  équipes de la poule** (composition ou `teams.group_id`), que nous n'avons pas
  sur cette journée, dans un sens ou dans l'autre, ni sous son id FFTT. Jamais
  une équipe : un nom inconnu est l'affaire de l'import du calendrier.
- **Une journée se crée seulement avec une date** : la FFTT en donne une
  (`datereelle`, sinon `dateprevue`, ramenée au jour du recevant comme à
  l'import, #287), les pages de l'AGR non — sans date, la rencontre ne va que
  sur une journée que la poule a déjà.
- Son score est écrit tel que publié, qu'il fasse le total (#801) ou non.
- **Pas `POST /games`**, réservé aux administrateurs de l'un des deux clubs :
  ici aucun n'est celui de qui importe. `POST /groups/:id/published-games`
  suit la règle de l'import des résultats (`mayImportPoolResults`) — une poule
  publiée, dont l'appelant dirige une équipe —, refuse une équipe hors de la
  poule, crée rencontres, scores et journées dans un
  seul batch, et rend ce qu'il a créé. Idempotent.
- **Une entente se reconnaît à son id FFTT, pas à son club** (#842) : la
  feuille de résultats nomme « Ent Eloyes/Ballons 1 » par l'un de ses clubs,
  l'import du calendrier l'a rangée sous l'autre, et le rapprochement par club
  et numéro ne trouvait rien — six rencontres sur sept restaient dehors. Un
  côté se reconnaît donc aussi par l'id FFTT que l'équipe garde
  (`teams.team_id`), et par une rencontre de la poule déjà retrouvée sous son
  id FFTT, qui nomme ses deux équipes (`ffttPoolResolver`).
- **Attendu, pas optimiste**, sur le web comme dans l'app : on écrit des
  lignes de calendrier que l'écran n'a pas, et « 3 rencontres ajoutées » ne
  doit pas se dire d'écritures qui n'ont pas abouti. La revue du web les liste
  à part (« Rencontres absentes du calendrier ») ; l'app les crée avec les
  autres résultats et le dit.

### Ce qu'un import verrouille (#866)
- **Un match joué se corrige à la main jusqu'à l'import, plus après.** Le
  score comme la composition ; l'app cachait « Composer l'équipe » dès le
  lendemain, si bien qu'un capitaine n'y corrigeait plus rien. Une fois le
  résultat ou la feuille importés, ils sont ceux de la fédération :
  **personne** ne les modifie, administrateur général compris, et seul un
  autre import les remplace.
- `games.score_imported` et `game_selections.imported` (0081) le disent,
  chacun pour soi : un score importé ne fige pas la composition. **Tout ce
  qui était en base compte comme saisi** — rien ne dit d'où il venait —, et
  l'import suivant verrouille ce qu'il confirme : les données « déjà
  conformes » sont donc réécrites (`resultsToConfirm`,
  `sheetLineupsToConfirm`).
- **Une feuille dont un nom n'est reconnu par personne remplit sans
  verrouiller** (`isWholeSheet`) : quelqu'un doit pouvoir la compléter.
- **Un import qui contredit une saisie le dit, et ne remplace que sur
  demande** : dans la saisie du score (`typedScoreWarning`), sous la feuille
  (`sheetScoreConflict`, « Prendre le score de la feuille »), et dans les
  revues de #804 et #844.
- **« Récupérer depuis la FFTT / l'AGR » puis « Enregistrer » est un import**
  si la paire est restée celle publiée ; retouchée, c'est une saisie. Un blanc
  rempli par une feuille (#865) en est un aussi.
- **« Récupérer depuis la FFTT / l'AGR » apporte aussi la composition**
  (`fetchGameImport`, `poolResults.ts`) : la feuille de la rencontre est lue
  avec le score, et le même « Enregistrer » remplit une composition vide,
  corrige une composition différente — montrée d'abord, case « Remplacer »
  **cochée** — et verrouille celle que la feuille confirme. **Décochée quand un
  nom de la feuille n'est reconnu par personne** : le joueur qu'on retirerait
  est peut-être celui-là. Les équipes de son club, et celle à l'écran
  (`mayImportLineup`) ; une feuille illisible ne coûte jamais le score.
- **L'API tranche** : 409 `score_imported` / `lineup_imported` avec la valeur
  tenue, que le client réaffiche. `imported` n'est cru que dans une poule
  dont les résultats sont publiés (`publishesPoolResults`). La condition est
  aussi dans l'écriture : un import peut arriver entre la lecture et elle.
  Une app plus ancienne montre encore les contrôles et se fait refuser.
- **Le verrou se dit par un cadenas**, à la place du crayon, pas par une phrase
  (`SCORE_LOCKED_NOTE` reste le libellé lu par VoiceOver et l'infobulle).
- **« Disponibilités » reste par ordre alphabétique**, l'effectif puis les
  renforts : l'ordre de la composition est celui de la feuille, et n'est que là.
- `src/lib/importedResults.ts` est la règle, web, app et API. Dans la matrice
  des Journées, un joueur que nomme une composition importée n'a plus de
  choix d'équipe, et cette équipe n'est plus proposée aux autres.

### Qui a joué (#807)
- **Plus de section « Qui a joué » sur l'écran du match** (#869) : « Récupérer
  depuis la FFTT / l'AGR » est dans l'**en-tête**, sous le résultat
  (`GameResult`, `large`, web et app), et ouvre la saisie du score déjà en
  train de lire (`fetchOnOpen`). Offert à qui dirige l'une des équipes, une
  fois le match joué, jusqu'à ce que score **et** composition soient importés ;
  sous un score importé, les champs ne se tapent plus. La feuille elle-même se
  lit dans « Rencontres de la poule » (#865), pour tout membre.
- **Une ligne par joueur de la feuille** (`sheetSquadRows`,
  `src/lib/squadSuggestions.ts`), avec son équipe : dans l'effectif
  (« Équipe 8 »), « Renfort · Équipe 5 », ou dans aucune équipe du club de la
  phase — alors « Ajouter à l'équipe 8 », une case chacun, **décochée** : jouer
  une fois ne fait pas entrer dans une équipe. Offert **quoi que disent les
  catégories et le groupe de la compétition** (#482, #604) : la feuille
  officielle l'a aligné, et la première version, qui les suivait, n'offrait
  personne sans le dire. Un nom non reconnu a sa ligne aussi.
- **L'import d'une poule le demande aussi** (#852, `squadCandidates`, web et
  app) : « Joueurs sans équipe », une ligne par joueur, avec ses matchs, pour
  l'équipe où il a le plus joué. **Cochée à partir de trois matchs**
  (`REGULAR_MATCHES`) : jouer une fois ne fait pas entrer dans une équipe, jouer
  toute la phase, si. Compté sur toutes les feuilles lues, compositions déjà
  conformes comprises : réimporter le propose donc encore. Qui est dans une
  autre équipe de la phase n'est jamais proposé.
- **« Modifier l'équipe » dit qui il ne propose pas** (`rosterCandidates`,
  `src/lib/rosterCandidates.ts`, web et app) : tant dans une autre équipe, tant
  hors du groupe « … » auquel le club réserve la compétition, tant hors
  catégories. Sans cette ligne, une compétition réservée ne montrait que
  l'effectif et se lisait comme une panne. Qui figure déjà dans une composition
  de l'équipe est toujours proposé ; une équipe archivée ne retient personne.
- `xml_chp_renc.php?renc_id=` (dafunker, depuis le navigateur ou le téléphone,
  comme #804) ; le `renc_id` vient du rapprochement de l'import des résultats
  (`matchFfttFixtures`, qui rend aussi les rencontres sans score).
  `src/lib/ffttGameSheet.ts` est la seule dérivation, sans DOM.
- **Le côté A de la feuille n'est pas le recevant** : Illzach 2 recevait
  Rixheim 1, et la feuille imprimait Rixheim en A. Les côtés se reconnaissent
  au **nom d'équipe** (`orientGameSheet`), jamais à leur place ; aucun nom
  reconnu, rien n'est montré.
- **La feuille ne porte aucune licence** : un joueur se rapproche par son
  nom, mots triés, sans accents ni casse (`sheetNameKey`), parmi les membres
  du club de l'équipe, la composition et l'effectif d'abord
  (`matchSheetPlayers`). Personne : « à ajouter à la main ». Plusieurs :
  « à choisir à la main » — un homonyme reste une question (#566).
- **La composition s'écrit d'après la feuille avec « Enregistrer »** (#866),
  pour qui dirige l'équipe : le brûlage compte les compositions (#651), donc la
  feuille est ce qui doit y être. Les noms non rapprochés n'y entrent pas — la
  phrase le dit. Une feuille dont chaque nom est reconnu verrouille la
  composition.
- Rien avant le jour du match, rien hors d'une poule dont les résultats sont
  publiés (`resultsGroupOf` : la FFTT, ou l'AGR). Attention à l'ordre des arguments :
  `setGameSelection(gameId, teamId, …)` sur le web, `(teamId, gameId, …)` dans
  l'app.
- **L'import des résultats lit aussi les feuilles** (#844) : une phase
  importée d'un coup laissait toutes les compositions vides — le planning de
  la phase à 0/7 « Sél. », le brûlage ne comptant rien. « Résultats FFTT »
  (`ImportPoolResultsModal`, et le classement de la fiche équipe dans l'app)
  lit la feuille de chaque rencontre jouée **d'une équipe que le membre
  dirige, de son club** — jamais celles d'en face, ni toutes pour un
  administrateur général. La règle des scores (#804) : une composition vide se
  remplit, une composition qui nomme d'autres joueurs est montrée et remplacée
  seulement si on le demande, un nom qu'aucun membre ne porte est dit.
  `fetchSheetLineups` / `sheetLineupLines` (`ffttGameSheet.ts`) sont la règle,
  sur les rencontres que `fetchFfttPublished` a déjà rapprochées
  (`PublishedPoolResults.ffttFixtures`). **Aucune disponibilité n'est écrite** :
  « Oui » reste ce que les joueurs ont répondu.
- **L'AGR aussi** (#846) : ses pages de résultats ne nomment personne, mais
  sa consultation (`RESULTATS-Championnat_consultation.php`) publie la feuille
  de chaque rencontre, en trois temps — la page nue est un menu (une entrée
  par rencontre, `rencontre='961-968'`, recevant puis visiteur) ; la
  sélection postée répond par un formulaire caché (`tableau_infos_du_match`,
  une ligne PHP sérialisée) ; ce formulaire renvoyé tel quel rend la feuille.
  `src/lib/agrGameSheet.ts` lit tout cela, sans DOM, dans la forme de la
  feuille FFTT (`gameSheetTypes.ts`), donc orientation (par nom d'équipe) et
  revue sont les mêmes (`sheetLineupLines`) ; `agrSheetLineups.ts` fait le
  tour d'un import, à part parce que le code FFTT qu'il partage tire du DOM
  et que l'API importe l'autre. `fetchPoolSheetLineups` (`poolResults.ts`)
  lit les deux sources.
- **Un double de l'AGR est codé « D1 » / « D2 », ou « DD » quand il n'y en a
  qu'un** (trois joueurs) : lu sur les seuls « D1 », il manquait une partie sur
  dix. Un partenaire absent garde sa place (« Joueur absent »), sinon le double
  compterait comme un simple de l'autre.
- **La feuille AGR imprime la licence AGR** : un joueur se rapproche d'abord
  par elle (`matchSheetPlayers`, `licenceOf(membre, 'agr')`), puis par son
  nom — l'AGR écrit « Rambeaux » où la FFTT écrit « Rambeau » (#733). « Joueur
  absent » n'est personne ; une partie grisée 0 – 0 n'a pas été jouée.
- **Le web passe par `POST /api/agr-sheet`** (pas de CORS), qui fait les deux
  requêtes lui-même : il n'accepte qu'une sélection (`isAgrSheetRef` —
  chiffres, capitales, une lettre, deux numéros), et le formulaire sérialisé
  qu'il renvoie est celui que l'AGR vient de lui rendre, **jamais un venu du
  navigateur** : ce serait poster une ligne PHP de notre choix à `unserialize`
  chez eux. L'app lit le site directement (`fetchAgrSheetDirect`).
- **Une feuille à la demande** (#848) : `fetchPlayedGameFrom`
  (`poolResults.ts`) la demande à la source de la poule, `playedGameMessage`
  dit laquelle n'a rien, et une ligne porte le classement AGR là où la FFTT
  imprime des points (`sheetPlayerRanking`). Le web passe par le relais, l'app
  lit le site. C'est « Rencontres de la poule » (#865) qui s'en sert.

### Classement d'une poule (#806)
- **Calculé à partir des scores en base, pas lu chez la FFTT** : il dit
  exactement ce que l'app sait, et un score saisi à la table compte dès qu'il
  est enregistré. `poolStandings` (`src/lib/poolStandings.ts`, sans DOM) est
  la seule dérivation, web et app ; les équipes sont la composition de la
  poule (`teamIds`, #422).
- **Victoire 3, nul 2, défaite 1, forfait ou pénalité 0.** Un score seul ne le
  dit pas : la rencontre le porte (`games.forfeit`, #858), et l'import le lit à
  la FFTT aussi (#804).
- **Mêmes colonnes dans toute fédération : G N D P F** (`STANDINGS_RECORD`,
  web et app), gagnés, nuls, défaites, pénalités, forfaits. Une pénalité ou un
  forfait **n'est pas une défaite** : G + N + D + P + F fait J, comme sur le
  site de la FFTT. Deux de ses poules, scores et classement, sont le test
  (`ffttFaults.spec.ts`).
- **Égalité : l'article I.202.2, « toutes les parties sont jouées »** (#824) —
  nos poules, un score y tenant le total de la division (#801). D'abord le
  quotient des parties **sur toute la poule** (« départage général ») ; puis,
  pour les équipes encore à égalité, les points des rencontres entre elles,
  puis leur quotient de parties entre elles, et un sous-ensemble encore à
  égalité recommence entre ses seules équipes. Manches et points-jeu
  n'existent pas dans un score : au-delà, le rang est partagé. **Pas
  I.202.1**, qui met les rencontres entre elles d'abord : c'est le cas d'une
  rencontre arrêtée au score acquis, le seul championnat Pro (II.241.3).
  #806 l'avait appliqué, et classait Issenheim 4 (49-49) devant Saint-Louis 3
  (51-47) à quinze points chacun.
- **Les rencontres jouées sans score sont comptées et dites** (« 3
  rencontres jouées n'ont pas encore de résultat ») : un classement qui les
  sauterait en silence se lirait comme complet.
- **Poules FFTT, et celles de l'AGR** (`standingsFederationOf`,
  #831, #858) : ailleurs, une poule n'a que les résultats que ses clubs
  ont saisis, et un classement s'y lirait comme complet.
- **Les autres rencontres de la poule s'écrivent** (`mayEnterPoolScore`) : un
  classement calculé les demande toutes. Qui dirige une équipe d'une poule
  FFTT — ou de l'AGR (#831, #858) — peut écrire le score de
  n'importe laquelle de ses rencontres : c'est « Résultats FFTT » / « Résultats
  AGR » qui les importe, sur Journées comme sur le classement. La saisie à la
  main (`GameResult`) reste offerte aux deux côtés seuls (`mayEnterScore`).
  L'API lit les équipes de la poule par `teams.group_id` (#577), seulement
  quand les deux côtés n'admettent pas déjà l'appelant ; testé sur un SQLite
  migré (`poolScore.test.ts`).
- **Où** : sur la fiche équipe (web et app), la poule de la phase à l'écran,
  l'équipe mise en avant ; et un tableau par équipe du club, sur Journées pour
  le web (`PoolStandingsModal`), sur **Équipes** pour l'app
  (`PoolStandingsSheet`) : un bouton libellé avant la première équipe,
  « Classements », ou « Classement » s'il n'y en a qu'un (`standingsTitle`).
  Une coupe seule à côté de la saison ne disait pas où elle menait, et
  Journées n'a plus d'entrée dans l'app. Les équipes du club seulement : un
  administrateur général, sans club, n'y a rien. `teamsWithStandings` dit
  lesquelles, pour les deux écrans. Chacun offre « Résultats FFTT » à qui peut importer
  (`mayImportPoolResults`). Dans l'app aussi (#812), un blanc se remplit et
  un score contredit par la FFTT est **montré** — le nôtre barré, le sien à
  côté — puis remplacé par « Les remplacer par le score de la FFTT », un seul
  bouton pour tous comme la case du web ; rien ne l'est sans lui.
- Sur un téléphone, le web masque G / N / D / P / F ; l'app aussi, debout (rang,
  équipe, points, joués, parties), mais VoiceOver les lit sur la ligne.
  **Dès que la carte a la largeur** (`STANDINGS_RECORD_MIN_WIDTH`, 460 pt,
  mesurée par `onLayout` et non lue sur la fenêtre), l'app les ajoute entre J
  et Parties, l'ordre du web : un téléphone couché, la fiche d'une tablette
  à côté de la liste des équipes.

### Rencontres de la poule (#865)
- **Toutes les rencontres d'une poule, une journée à la fois**, celles des
  autres clubs comprises, sous le classement de la fiche équipe (`PoolRounds`,
  web et app). `poolRounds` (`src/lib/poolRounds.ts`, sans DOM) est la seule
  dérivation ; la section s'ouvre sur la journée active, comme Journées.
- **Une rencontre jouée se déplie sur sa feuille**, lue à la demande à la
  source de la poule (`fetchPlayedGameFrom`, #807, #848) : les joueurs, puis
  chaque partie et son vainqueur (`PlayedGame.parties`, dans notre ordre,
  recevant d'abord). Sans source — l'AGR du Bas-Rhin —, la liste seule.
- **Qui a battu qui** : `PartiesList` (`GameSheet.tsx`, web et app) ; le
  vainqueur est coché en plus d'être en gras, le gras seul passant inaperçu.
- **Chaque rencontre porte sa date**, jouée ou non (`poolGameWhen`) : l'en-tête
  de la journée n'en donne que l'étendue, chaque club recevant à son jour.
  Rien d'autre sur la ligne : pas de « résultat à venir », l'absence de score
  le dit. Un
  jour inconnu se dit « semaine du … », jamais comme une date (#287).
- **Ouvrir une feuille apporte le score qui manquait**, avant même un import :
  la feuille affichait « Recevant · 8 » sous une rencontre sans
  résultat. `sheetScoreFill` (`poolResults.ts`) est la règle, celle de l'import
  (#804) : un blanc se remplit, un résultat ne se remplace jamais. **Enregistré pour tous si le membre peut importer**
  (`mayImportPoolResults`) ; pour les autres, sur leur écran seulement
  (`fillGameScore`, `save`). Personne n'ayant rien demandé, l'API ne remplit
  qu'un blanc elle aussi (`onlyIfEmpty`, dans l'`UPDATE`) : un score saisi
  entre-temps reste, et revient (409) s'afficher. Pas de bouton « importer » :
  savoir si le résultat est publié demande déjà la feuille. La composition,
  elle, ne se reprend toujours que sur demande.
- **Plus de liste « Matchs » au bas de la fiche équipe du web** : une journée
  du planning ouvre le match, et la poule les date. L'app garde « Tous les
  matchs », un écran à lui.
- **Lecture seule, pour tout membre** : une composition se reprend d'après sa
  feuille sur l'écran du match, jamais ici.
- **C'est le calendrier en base** : importé pour une seule équipe (#287), il
  n'a pas les autres rencontres. La journée dit combien il en manque (la
  moitié des équipes de la poule, moins celles qu'on a) plutôt que de se lire
  comme complète ; l'import des résultats ajoute celles qui sont jouées (#840).

### Planning de la phase (#623)
- **La matrice des Journées lit trois journées pour toutes les équipes ; ceci
  lit toute la phase pour une seule.** Demande d'un capitaine : le planning
  prévisionnel, « 5/7 » par joueur. Mêmes réponses, l'autre axe.
- `phaseAvailabilityGrid` (`src/lib/phaseAvailability.ts`) est la seule
  dérivation, avec ses en-têtes (`phaseAvailabilityColumns`) et le seuil des
  totaux (`playersRequired`). Le ratio est **les « Oui » sur les matchs de la
  phase** : sans réponse n'est pas un oui.
- **Deux comptes par joueur, deux totaux par journée** : « Oui » et « Sél. »
  (`5/7`, `3/7`) ; sous la grille, « Disponibles » et « Sélectionnés ». Une
  composition est un compte exact, comme dans la matrice (#580) — mais une
  composition **vide** n'est pas fausse : sur une phase, la plupart ne sont
  simplement pas encore faites, d'où `selectionVerdict` et son état `empty`,
  gris plutôt que rouge.
- Lignes : l'effectif. **Les renforts tiennent sur une seule ligne,
  « Renforts »**, quel que soit leur nombre : par journée, les visages de ceux
  que la composition emprunte (deux, puis « +N »), **encadrés** comme toute
  cellule de la composition — ils n'y figurent que parce qu'elle les nomme —
  et leurs noms dans un popover au toucher. **Les noms seuls**, sans OUI / PE
  / NON : un joueur emprunté répond pour les matchs de son équipe, pas pour
  ceux-ci. Une ligne par renfort poussait les
  totaux de l'effectif hors d'un téléphone couché, pour des lignes portant
  chacune un seul cadre. Pas de total « Oui » sur cette ligne, et ils sont
  hors de « Disponibles », qui compte l'effectif comme le Résumé de la
  matrice ; ils comptent dans « Sélectionnés ». Une cellule encadrée = dans la
  composition de **cette** équipe.
- **Un joueur de l'effectif prêté à une autre équipe du club** sur une
  journée a sa cellule **hachurée**, avec le badge de cette équipe (son numéro
  dans sa couleur, comme partout dans l'app) — quelle équipe se lit sans
  toucher ; un toucher la nomme. **La teinte de sa réponse reste sous les
  hachures** : un « oui » prêté reste un oui. La clé « En renfort » rejoint
  « Dans la composition » dans la ligne de titre, **seulement s'il y a un
  prêt**, avec le badge d'une équipe où ses joueurs sont partis
  (`lentKeyTeam`). Même règle pour la ligne Renforts : rien à expliquer, rien
  d'affiché.
- **Les hachures de l'app sont de vraies lignes**, pas un `Pattern` SVG : une
  tuile de 6 pt tournée à 45° sortait sur l'appareil en semis de points que
  personne ne voyait. Des lignes en coordonnées utilisateur, rognées par la
  boîte du `Svg`, sont les mêmes rayures à toute taille. Gris translucide,
  lisible sur les quatre fonds.
- **Une cellule sans réponse est une boîte vide** : le tiret n'ajoutait rien.
- **Dans la composition, la coche rouge de l'écran du match** (`LineupCheck`,
  web et app) est au centre du cadre, à la place de OUI / PE / NON ; la teinte
  de la réponse reste, et le libellé lu la dit toujours. Le badge d'un prêt et
  les visages des renforts gardent leur place : ils disent qui et où.
- La règle est `playersCommittedElsewhere`, celle que suit déjà le choix de la
  composition — jamais une seconde dérivation : les équipes du club **de la
  même phase** (un numéro de journée recommence à 1 à chaque phase).
- **Le prêt compte dans « Sél. »** : c'est une journée jouée pour le club, et
  un capitaine qui compte qui a joué combien compte les deux. Il **sort de
  « Disponibles »**, quoi que le joueur ait répondu : un oui qu'une autre
  équipe aligne n'est pas un oui que celle-ci peut aligner. Son propre ratio
  « Oui » garde sa réponse, qui est à lui.
- **Le popover de l'app est dessiné dans la feuille**, pas dans un `Modal` :
  un second `Modal` serait en portrait seul sur iOS. Il s'ouvre **au-dessus**
  de la cellule (la ligne est posée sur les totaux). Sur le web il est
  `fixed`, placé d'après le rectangle de la cellule et gardé dans la fenêtre :
  positionné dans la cellule, le conteneur qui défile le rognait dès qu'elle
  était près de son bord. Un défilement le referme, plutôt que de le laisser
  dériver loin de sa cellule.
- **44 px même dans la grille** (#372) : une colonne de journée fait 48 px
  sous `sm:`, donc son bouton n'a que 2 px de marge de chaque côté, et le nom
  est un lien sur toute la cellule — « E. Lotz » seul en fait 41.
- **Nom et comptes figés, journées qui défilent**, sur le web comme dans
  l'app. Sur le web, `border-separate` et non `border-collapse` : une bordure
  fusionnée laisse un pixel à côté d'une cellule collante, où les journées
  défilées transparaissent.
- **Dans l'app, une feuille, pas un écran poussé** (`PhaseAvailabilitySheet`),
  ouverte par « Planning de la phase » depuis **« Tous les matchs »**
  (`team/phase-games`), pas depuis la fiche équipe : le planning parle des
  matchs, et c'est là que l'accueil mène un capitaine. L'écran n'y liste plus
  l'effectif avec ses comptes — la colonne « Sél. » du planning en était la
  même chose ; il garde deux boutons côte à côte, « Fiche équipe » et « Planning » (#869),
  puis les matchs. Un téléphone couché fait ~400 pt de haut ;
  l'en-tête de l'app, la barre d'onglets et un sélecteur de phase en
  prenaient ~150, et six joueurs + les deux totaux ne tenaient plus. La
  feuille couvre l'en-tête et la barre ; couchée, elle est `dense` (marges =
  encoche et indicateur d'accueil, lignes à 32 pt, fermeture par un ✕ dans la
  ligne de titre).
- **Pas de ligne de légende.** OUI / PE / NON sont les réponses de l'app,
  lues de la même façon sur chaque écran ; seul le cadre est propre à cette
  grille, et sa clé (« Dans la composition », `CompositionKey`) tient dans la
  ligne de titre. Le titre est l'équipe et sa phase, sans « Disponibilités » :
  le bouton qui ouvre la feuille l'a déjà dit.
- **Pas de sélecteur de phase dans la feuille** : l'écran qui l'ouvre en a
  déjà un, et le titre nomme la phase choisie.
- **Sur une tablette, pas de feuille** : « Planning de la phase » est la
  première entrée du rail de « Tous les matchs », et la grille est dessinée
  dans le volet (`PhaseAvailabilityPanel`, `inline`, largeur mesurée). Une
  journée s'y ouvre à côté du rail, comme son entrée ; un nom ouvre la fiche
  du licencié (`useOpenPlayer`).
- **Pas de « Fiche équipe » dans ce volet** : le nom de
  l'équipe, en tête du planning, y mène. Le retour n'en tient pas lieu — on
  arrive aussi sur « Tous les matchs » depuis l'écran d'un match, donc depuis
  l'accueil sans être passé par la fiche.
- Elle tourne avec le téléphone, comme toute feuille depuis #625 (voir
  *Mobile UI*).
- **En sortir est une navigation** : un nom ouvre la fiche, une journée le
  match, et la feuille se ferme d'abord.
- **On ne verrouille pas l'orientation** : debout, un téléphone tient quatre
  ou cinq journées et la feuille invite à le tourner ; couché, sept tiennent.
  Sur le web, une section de la fiche équipe.

### Tablette : un volet qui s'ouvre sur quelque chose, deux colonnes (#820)
- **Équipes et Joueurs ne s'ouvrent plus sur « Choisissez… »** quand une
  réponse s'impose : Équipes sur l'équipe du membre dans la phase à l'écran,
  sinon l'équipe 1 du club (`paneDefault`, `utils/paneSelection.ts`) ;
  Joueurs sur **sa propre fiche seulement** — le premier nom de l'alphabet
  n'est personne en particulier (#466), donc un administrateur qui ne joue pas
  est encore invité à choisir. Un administrateur général, dont la liste est
  celle de tous les clubs, aussi.
- **Le défaut se dérive, il ne s'écrit pas dans la route** : un choix du
  membre est celui de la route et l'emporte ; le défaut revient quand ce choix
  ne nomme plus une ligne de la liste (une autre phase, une équipe
  supprimée). Joueurs le calcule avant la recherche, sinon la fiche
  changerait à chaque lettre tapée, et l'amène une fois dans la vue.
- **L'écran d'un match et Entraînements passent à deux colonnes** dès que la
  largeur **donnée** à l'écran les tient (`TWO_COLUMNS_MIN_WIDTH`, 760 pt) —
  mesurée (`onLayout`), pas lue sur la fenêtre : le volet de « Tous les
  matchs » est plus étroit que la fenêtre où il est. Le match : en-tête,
  points et disponibilités à gauche ; avertissements de composition, « Qui a
  joué », composer, feuille de match à droite. Le balayage d'un match à
  l'autre est inchangé. Entraînements : les jours deux par deux, comme
  l'accueil montre ses séances. Une colonne plus large aurait étiré chaque
  ligne — un nom à un bout, sa réponse à l'autre.

### Lieu d'un match (#611)
- **Là où l'on regarde un match, on voit où il se joue, en entier** : le nom
  de la salle, puis l'adresse, et un toucher ouvre le plan — Plans sur iOS,
  `geo:` sur Android, la recherche Google Maps sur le web. L'écran du match,
  la carte du prochain match de l'accueil et l'aperçu du web passent par
  `getMatchVenue`, la seule dérivation de la forme longue ; les listes de
  matchs gardent l'étiquette courte (`getVenue`).
- **Sur la carte de l'accueil, l'adresse réclame son propre toucher** : l'en-tête
  entier ouvre le match, et la ligne du lieu ouvre le plan à la place — comme
  l'icône d'agenda à côté d'elle.
- **Le nom de la salle s'affiche dès que l'adresse en porte un** : lieu de jeu
  configuré, adresse par défaut du club, ou salle publiée par la FFTT pour un
  adversaire (#613). Jamais le substitut `UNNAMED_HALL` (« Salle ») qu'écrivent
  les imports quand la FFTT ne nomme aucune salle : ce n'est pas un nom. C'est
  une constante, et non un littéral répété, parce que la règle d'affichage et
  chaque écriture doivent s'accorder dessus.
- **Le plan cherche l'adresse, jamais le nom** : un géocodeur à qui l'on
  demande « Salle des sports » en trouve cent.
- **Sur iOS, `maps://` n'est que Plans** (#795) : supprimé, plus rien ne le
  reçoit, et un membre qui navigue avec Google Maps ou Waze touchait une
  adresse pour rien — l'échec était avalé. iOS n'a aucun lien vers « l'app de
  navigation par défaut ». `openMaps` (`mobile/utils/club.ts`) essaie donc
  Plans, Google Maps (`comgooglemaps://`), Waze, puis la recherche Google Maps
  sur le web, que Safari ouvre toujours ; Android, `geo:` puis le web. **Pas
  de `canOpenURL`** : il exige `LSApplicationQueriesSchemes`, que seule une
  nouvelle version porte ; `openURL` rejette de lui-même quand aucune app ne
  prend le lien, et la chaîne n'a besoin de rien d'autre.
- **Sans adresse, la ville tirée du nom du club** (`townFromClubName`,
  `src/lib/clubTown.ts`) : un nom FFTT est une ville et ce que le club dit de
  lui-même, dans un ordre ou dans l'autre (« RIXHEIM PPA », « CSS BERGHEIM »,
  « MULHOUSE TENNIS DE TABLE »). On retire les sigles — ce que
  `normalizeFfttName` laisse en capitales —, les sigles pointés et les mots de
  club ; le reste est la ville. Un mot court d'une ville reste lui aussi en
  capitales (« Willer sur THUR »), donc un mot en capitales **voisin d'une
  jointure** (« sur », « en », « de »…) est gardé. C'est une supposition : elle
  ne sert qu'à un club sans aucune adresse, ce que le remplissage FFTT de #613
  rend rare, et le plan cherche alors la ville (« Etival, France »). Elle vaut
  aussi pour l'étiquette courte et pour le lieu de l'agenda.
- **Rien quand rien n'est connu** : ni adresse, ni ville lisible dans le nom.
  Une adresse aux champs vides compte pour aucune ; `formatAddress` saute un
  champ vide plutôt que d'imprimer une virgule.
- `normalizeFfttName` vit dans `src/lib/ffttNames.ts`, sans DOM, pour que l'app
  la partage ; `ffttClub.ts` la réexporte.

### Accueil, vue générique (#474, #522)
- **Les journées de l'accueil sont celles du club qui regarde.** `GET
  /api/data` porte la table entière, donc la lister telle quelle montre le
  calendrier des autres clubs : un administrateur du club de démo voyait trois
  « Journée 1 » à trois dates, celles de quatre vrais clubs — et c'est cette
  vue-là qui est partie en premier vers l'App Store (#520).
- `upcomingRounds` (`src/lib/matchdays.ts`) est la seule dérivation, et la
  **portée est énoncée, jamais devinée** : `'all'` pour un administrateur
  général qui supervise tout, `{ clubId }` pour quiconque d'autre. La deviner à
  partir de la présence d'un `clubId` a déjà coûté sa liste entière à un
  administrateur général, dont le `club_id` valait la chaîne `'NULL'`.
- Une journée est **par phase**, et une ligne `MatchDay` est **par poule** :
  un club à trois équipes a trois lignes du même numéro, à fusionner. Les
  lister verbatim répétait « Journée 1 — 1 match » une fois par poule.
- Un club sans équipe ne voit **rien**, ce qui est où une inscription toute
  fraîche laisse son administrateur.
- **Une journée listée mène à elle** (#608) : chaque ligne ouvre les Journées
  sur cette journée, la phase portée par `UpcomingRound.phaseId`. Sur le web,
  `/journees?phase=…&journee=…` ; dans l'app, `/journee` avec les mêmes
  paramètres, poussé avec son chevron — l'onglet est une racine, sans retour
  vers l'accueil. Les paramètres ne sont lus qu'une fois, comme point de
  départ : les sélecteurs sont au membre ensuite.
- **La vue générique prend la largeur de celle d'un joueur** sur une tablette.
  Elle gardait la colonne d'un téléphone, défendable tant qu'elle n'était
  qu'une courte pile de cartes ; les entraînements y sont maintenant deux par
  page, et le même bloc à deux largeurs selon qu'on joue ou non se lisait
  comme deux écrans différents.
- Corrigé sur le web en #474, puis retrouvé intact dans l'app en #522 : les
  deux écrans passent maintenant par le même code, `formatRoundDates` compris :
  une plage de dates et non une date, parce que chaque poule a son propre
  créneau dans la semaine.

### « À faire » sur l'accueil (#817)
- **Ce que le membre a à faire, en tête de l'accueil, et rien quand il n'y a
  rien** : une carte « Rien à faire » serait toujours là, donc plus lue. Un
  capitaine y voit ses équipes, un administrateur de club son club ; un
  administrateur général, sans club, rien. `accueilTodos`
  (`src/lib/accueilTodos.ts`) est la seule dérivation, web
  (`AccueilTodoCard`) et app (le même nom) ; `managedTeams` dit quelles
  équipes : celles du club, en phase active de toute fédération, que
  `mayManageTeam` admet.
- **Une composition à revoir** : un match dans la semaine
  (`LINEUP_HORIZON_DAYS`, l'avance du rappel de #495) dont la composition
  n'a pas le compte de la division, ou nomme un « Non » (#816). Plus loin,
  une composition pas encore faite n'est pas en retard.
- **Un match joué sans score** : le lendemain, pas le soir même — et
  seulement sur deux semaines (`SCORE_LOOKBACK_DAYS`). Au-delà, c'est un
  arriéré (toute la phase d'un club qui saisit depuis #793), que « Résultats
  FFTT » importe d'un coup ; la première version listait « 7 matchs joués
  sans score » pour chacune des huit équipes de Rixheim.
- **Plus de deux lignes d'un même genre se replient en une**
  (`FOLD_ABOVE`), qui ouvre les Journées sur la journée (la première pour
  les compositions, la dernière pour les résultats) : la matrice est
  l'endroit où toutes se règlent.
- **Le club, à son administrateur seul** : les licences non validées (#488)
  et les licenciés qui n'ont jamais ouvert l'app (#406) — `lastSeenAt` ne
  parvient qu'à qui administre le membre, donc pour quiconque d'autre tout le
  monde se lirait « jamais connecté ».
- **Chaque ligne mène à l'écran qui la règle** : l'écran du match ; ou la
  liste des Joueurs filtrée, `?suivi=licence` / `?suivi=connexion`
  (`memberFollowUpFromParam`, `matchesFollowUp`) — sur le web
  `/joueurs?suivi=…`, dans l'app `(detail)/membres` poussé avec son chevron
  (un onglet est une racine, #602). Le filtre se dit à côté du compte, et
  « Effacer » le lève avec les groupes. « Jamais connectés » n'est appliqué
  qu'à qui voit les visites. La liste de l'app porte maintenant « Sans
  licence » à côté du nom, comme partout ailleurs (#488).
- **La tuile « À confirmer » s'appelle « Dispo à donner »**, et dit
  « Aucune » plutôt que « 0 matchs » (`availabilityToGiveLabel`) : seule,
  elle ne disait ni la réponse de qui, ni à quoi. L'accueil web lit
  `todayIso()`, plus `toISOString()` (#561).

### Un licencié sans équipe (#818)
- **L'accueil d'un joueur sans équipe dans aucune phase active le dit** :
  « Vous n'êtes dans aucune équipe cette phase », puis que ses matchs
  s'afficheront dès qu'il fera partie d'une équipe — jamais *qui* doit l'y
  mettre, un capitaine ou un administrateur le peuvent. Il avait la vue
  générique, coiffée du nom de la saison : un accueil vide qui se lisait comme
  des matchs qui n'avaient pas chargé. `NO_TEAM_TITLE` / `NO_TEAM_BODY`
  (`src/lib/activeTeam.ts`, à côté d'`activeTeamOf`) sont la phrase, web et
  app. Suivent ce qui reste à lui : les journées du club (`/journees` ; dans
  l'app `/journee`, poussé avec son chevron), les entraînements si le club en
  publie (`/seances`), puis « Prochaines journées » comme avant. Un
  administrateur qui ne joue pas garde la saison.
- **La section Compétitions de `/club` est aux administrateurs du club**
  (`canEdit` sur le web, `mayManageMemberGroups` dans l'app, rail compris).
  Son tableau range des membres dans un groupe ; un membre y lisait « Déjà
  dans l'équipe 8 » de tout le monde et rien de lui. `/competitions` mène un
  membre à `/club`, sans l'ancre d'une section qu'il n'a pas.

### « Aujourd'hui », et ce qu'est une date (#561)

- **Un match cesse d'être prochain le lendemain, pas le dimanche suivant.**
  L'accueil de l'app coupait sa liste au lundi de la semaine courante : un
  match joué le jeudi tenait donc encore la tête du carrousel le vendredi
  matin, imprimant « jeudi 17 septembre » sous un badge orange « Aujourd'hui »,
  et demandant « Ma disponibilité » pour une rencontre déjà jouée. Le web
  coupait au jour depuis toujours ; `upcomingTeamGames`
  (`src/lib/matchdays.ts`) est maintenant la seule dérivation des deux côtés.
  Le jour même, le match reste — c'est le seul jour où « Aujourd'hui » est
  vrai.
- À ne pas confondre avec la tolérance de `activeMatchDayNumber`, qui garde
  une journée du samedi active jusqu'au dimanche soir : celle-là répond « sur
  quelle journée ouvrir la liste », où montrer celle qu'on vient de jouer rend
  service. « Prochains matchs » est une affirmation sur l'avenir, et porte un
  sélecteur de disponibilité dessous.
- **`countdownLabel` ne compte que ce qui est devant.** Il répondait
  « Aujourd'hui » pour tout `days <= 0`, ce qui transformait une carte
  attardée en une affirmation fausse. Il rend `null` pour le passé — il n'y a
  rien à décompter, et un badge n'est pas l'endroit pour le dire. L'accueil ne
  lui passe plus de match passé, mais l'étiquette doit être juste seule :
  c'est la seule ligne de la carte qui prétend savoir quel jour on est.
- **Toutes les dates de cette app sont des dates civiles**, sans fuseau :
  celle d'un match, celle d'une journée, celle qu'un licencié lit sur sa
  carte. Celle à laquelle on les compare doit l'être aussi, d'où `todayIso()`
  lu sur le calendrier local et **jamais** `new Date().toISOString()`, qui
  convertit d'abord en UTC : à l'est de Greenwich, la première heure ou deux
  de chaque journée se relisait comme la veille. Même symptôme que le filtre à
  la semaine, autre cause — un match d'hier redevenait « aujourd'hui » entre
  minuit et 2 h. `src/lib/weeks.spec.ts` épingle une horloge française, sans
  quoi le défaut est invisible sur une CI en UTC.

### Données personnelles : dans le club, pas au-delà (#870)
- **E-mail, téléphone et naissance se partagent au sein d'un club, jamais d'un
  club à l'autre.** `personalDataVisibleTo`, dans `GET /api/data`, est la règle :
  son club, soi-même sur tous ses profils (`person_id`), tout pour
  l'administrateur général. Nom, club, équipes, dispos et compositions restent à
  tous, **et les numéros de licence aussi** : un import y reconnaît un transfert
  (#852) ou une même personne dans deux fédérations (#731). Une première version
  les retenait, et chaque import devait demander au serveur qui jouait déjà
  ailleurs. **C'est le serveur qui retient** : un écran
  qui n'affiche pas un champ l'a quand même reçu, et les apps installées lisent
  la même réponse — d'où `phone` vide plutôt qu'absent sur un `Player`, qu'elles
  attendent.
- **Un écran ne sait donc rien des adresses d'un autre club** :
  un blanc n'y veut pas dire « n'en a pas ». `addressOwner` ne prévient que
  pour le club ; ailleurs, seule l'API sait (409 `address_taken`), et elle ne
  nomme le titulaire qu'à qui partage un club avec lui (`sharesClubWith`).
- **Une adresse attend donc l'API**, sur le web comme dans l'app :
  `updatePlayer` rend la phrase du refus quand le patch porte `email`,
  `createPlayer` de même pour un nouveau licencié, et le formulaire reste
  ouvert pour la dire. Le reste demeure optimiste, et un e-mail inchangé n'est
  pas envoyé.
- **Les canaux d'un club et les liens WhatsApp de ses équipes** suivent la même
  portée que ses groupes et ses entraînements (`memberGroupsVisibleTo`) : son
  club, et l'administrateur général.
- **Un club ajoute à la main qui il veut, licence ou non** (« Ajouter à un autre
  club »), mais **seule une licence chez lui ouvre les coordonnées** de quelqu'un
  qui a un profil ailleurs (`contactWithheld`) : sinon, nommer n'importe qui
  suffirait à lire son téléphone. Sans licence, le profil existe, et l'e-mail,
  le téléphone et la naissance restent à l'autre club. Un membre sans licence qui
  n'est dans aucun autre club n'est pas concerné, ni un administrateur.
- Le numéro donné à la main est vérifié par l'écran auprès de la fédération — ce
  licencié, ce club (`licenceInClubRefusal`, `src/lib/licenceCheck.ts`). L'API
  **le croit**, comme elle croit la liste d'un import : la FFTT bloque
  Cloudflare. L'administrateur général en est dispensé.
- Une délégation montre l'adresse du
  délégué à la personne elle-même, à l'administrateur du club seulement s'il
  est du sien.
- La politique de confidentialité (`PrivacyPage`) dit la même règle : la
  changer, c'est changer les deux.

### Fédérations (#643, suivi dans #642)
- **Fédération → compétition → division → poule.** La FFTT et l'AGR (« AGR
  Tennis de Table » depuis 0076, #739 : le Haut-Rhin et le Bas-Rhin sont ses
  organisations, #692, pas son nom), semées par 0061. La fédération pend à la **compétition**,
  jamais à la division ni à l'équipe, pour la raison de #482 : une équipe dit
  déjà sa division, une division sa compétition, et un championnat est d'une
  seule fédération. Une division sans compétition est à la FFTT — ce qu'elle a
  toujours été. `federationOfDivision` est la seule façon de le demander.
- **Le numéro FFTT reste `clubs.affiliation_number`**, et `club_federations` ne
  porte que les *autres* fédérations. Les imports, la salle (#613),
  l'onboarding et la feuille de match lisent déjà la colonne : une ligne FFTT
  à côté serait une seconde copie, que chacun des quatre chemins de création
  d'un club devrait penser à écrire. `clubAffiliations` réunit les deux, et
  **rien ne lit l'un sans l'autre**. L'API refuse une ligne `fftt`.
- Un club **hors FFTT** n'a pas de numéro FFTT du tout et prend un id de sa
  fédération : `club-agr-680036` (`clubIdForAffiliation`).
- **Le nom d'un club dans une fédération** (`ClubAffiliation.name`) : l'AGR
  imprime « KEMBS ASL TT », et c'est contre lui que ses calendriers seront
  rapprochés (#647). Vide, c'est le nom du club (`clubNameIn`).
- **Une compétition ne change de fédération que vide** : avec une seule
  division rattachée, archivée comprise, l'API répond 409 — ses équipes, ses
  poules et ses rencontres changeraient de championnat avec elle.
- Déclarer ou retirer une affiliation suit `administers` (#558) : c'est la
  décision du club. La retirer ne touche à rien de ce qu'il joue — les équipes
  sont aux poules, pas à cette ligne — et la confirmation le dit comme un fait.
- **Un club ne se voit proposer que les championnats de ses fédérations** :
  la liste repliée de la section Compétitions de `/club` (`competitionsOfClub`,
  web et app) ne garde que ceux-là — Landser, à l'AGR seule, n'a que faire des
  compétitions FFTT. Ce que le club joue ou a réservé reste listé quoi qu'en
  disent ses affiliations, pour la raison qui ne cache jamais un choix fait.
- **Sur `/clubs`, chaque affiliation porte son étiquette**, la FFTT comprise,
  dès qu'il existe une seconde fédération, et un filtre par fédération vit dans
  l'URL (`?federation=agr`). Kembs est dans les deux listes.
- `Club.affiliations` et `Competition.federationId` sont **optionnels dans le
  type**, toujours présents dans le payload : leur absence (un cache, une
  fixture) veut dire « FFTT seule », ce qu'était toute donnée avant. Lus
  seulement par `src/lib/federations.ts`.
- **Un sélecteur de division ne liste qu'une fédération** (#660) : celle
  qu'on a choisie avant — `FederationSelect`, qui ne s'affiche que s'il y a un
  choix à faire. `federationChoices` dit lesquelles : toutes pour un
  administrateur général, celles du club sinon (Landser : l'AGR seule, sans
  sélecteur ; Kembs : les deux, la FFTT d'abord). `divisionsOfFederation` est
  le filtre. La fédération d'une équipe ou d'une poule existante se lit sur sa
  division et ne se change pas.
- **Les imports FFTT ne sont offerts que là où la FFTT a quelque chose** :
  pas d'« Importer depuis la FFTT » pour un club sans numéro FFTT, ni d'import
  de calendrier FFTT pour une poule d'une autre fédération (`importableGroupIds`,
  « Importer les matchs » d'une équipe, « Importer les groupes FFTT »). Sur
  `/clubs` filtré sur une autre fédération, ni l'import ni le rattrapage des
  salles ; la fiche d'un club de cette seule fédération n'offre pas de
  synchronisation FFTT — il ne lui manque aucun numéro (#698).

### Une licence par fédération (#644)
- **La licence FFTT reste `users.license_number`**, et `federation_licences`
  (0062) ne porte que les *autres* — la même règle que les affiliations d'un
  club (#643), pour la même raison : cinq chemins l'écrivent (imports,
  onboarding, fiche) et l'import FFTT apparie dessus. Une copie dans la table
  serait à tenir au pas par chacun ; le jour où l'un oublie, l'import apparie
  sur un numéro et l'écran en imprime un autre. Y ramener la licence FFTT et
  supprimer la colonne est un changement en deux déploiements (#410), pour le
  jour où plus rien ne la lit.
- `licencesOf` réunit les deux, FFTT d'abord ; `licenceOf(membre, fédération)`
  répond pour une seule. **Un écran ne lit jamais `licenseNumber` pour
  afficher une licence** : il demande celle de la fédération dont il parle.
  Les imports FFTT, eux, continuent de lire `licenseNumber` — c'est la FFTT.
- **La fédération d'une équipe décide de la licence imprimée**
  (`federationOfTeam`, par sa division et sa compétition) : feuille de match,
  effectif, ligne de licence de la matrice, web et app. Une équipe AGR imprime
  le numéro AGR. Les « autres joueurs », sans équipe, prennent celle des
  équipes du club dans la phase.
- **« Sans licence » (#488) n'est dit que sous une équipe FFTT** : c'est la
  liste de la FFTT, qui ne dit rien d'une équipe AGR — même pour Kembs, dont
  l'import FFTT a bien tourné.
  **Ailleurs — la liste des Joueurs, la fiche, « À faire » —, qui a une licence
  d'une autre fédération n'est pas « sans licence »** (#852). `unlicensedIds` et
  `clubLicences` prennent la fédération de l'équipe quand l'écran en a une.
- **Les licences voyagent avec `POST` / `PATCH /players`**, en
  remplacement, sous les gardes de #558 ; jamais depuis « Mon compte » — le
  champ n'est pas dans `OWN_PROFILE_FIELDS`, une licence décidant où l'on
  joue. Une entrée FFTT, une fédération inconnue ou un numéro vide sont
  écartés.
- **Le formulaire offre une case par fédération du club du licencié** :
  Landser demande une licence AGR et aucune FFTT, Kembs les deux. La case
  FFTT reste offerte à qui en a déjà une, et une licence qu'aucune case ne
  montre est gardée telle quelle (la règle des remplacements de #602).
- Sur la fiche et dans « Mon compte », une ligne par licence : « Licence »
  tant que la FFTT est seule, « Licence AGR » dès qu'il y en a une autre
  (`licenceLabel`).
- **Jouer pour un second club, c'est un second profil** (#640) : Gilles a un
  profil à Rixheim (FFTT) et un à Landser (AGR), reliés par la seule adresse.
  « Ajouter à un autre club », sur la fiche, le crée : `POST
  /players/:id/profiles` **copie côté serveur** nom, adresse, téléphone et
  naissance depuis la ligne source — ressaisie à la main, une faute de frappe
  dans l'adresse et le sélecteur ne propose jamais l'autre profil. L'appelant
  ne dit que ce qui est au nouveau club : lequel, et ses licences.
- Suit `administers` du club **qui reçoit** (#558) ; rien n'est écrit sur
  celui d'origine. Même nom et même adresse déjà dans ce club : 409
  `already_in_club`, avec l'id du profil existant, que le dialogue propose
  d'ouvrir. Sans adresse, le dialogue prévient que rien ne reliera les deux.
- `linkedProfiles` (même adresse, comparée comme à la connexion) et
  `clubsToAddTo` (`src/lib/linkedProfiles.ts`) sont la règle de la section
  « Autres clubs » de la fiche.

### Une personne, ses profils de club (#655)
- **Une ligne `users` est un profil de club** ; la personne derrière — nom,
  adresse, téléphone, naissance — est une ligne `people` (0063), et
  `users.person_id` les relie. Gilles est une personne, avec un profil à
  Rixheim et un à Landser.
- **`users` n'est ni renommée ni reconstruite** : une trentaine de colonnes,
  six clés en cascade et trois tableaux JSON pointent vers `users.id` (le
  piège de 0036, #604, 0060). La personne s'ajoute **à côté**, et chaque id
  reste ce qu'il est.
- **L'API lit un profil par la vue `profiles`** (0066, étape 4) : la ligne de
  `users`, avec les champs de la personne pris dans `people`. Toute lecture
  passe par elle — `FROM profiles`, jamais `FROM users` ; écrire et supprimer
  restent sur la table. Les champs de la personne ne s'écrivent que dans
  `people` : `users` ne les porte plus depuis 0067 (étape 5, un `DROP COLUMN`
  dans son propre déploiement, après celui de 0066 — #410). Seule reste
  `email_pre_0060`, vide, que SQLite ne sait pas supprimer.
- **La vue nomme ses colonnes** : une colonne ajoutée à `users` doit l'être à
  `profiles` aussi, et `profilesView.test.ts` casse le build sur la première
  oubliée. Pour la recréer : `DROP VIEW` puis `CREATE VIEW`, dans une
  migration — jamais toucher à `users` pour elle.
- **Le seed liste ses membres une fois**, dans une table de passage
  (`seed_members`), puis les répartit entre `people` et `users`.
- **Le rattrapage** : une personne par ligne, puis les lignes de même adresse
  **et** de même nom fusionnées — la règle de #640. La personne gardée est celle
  du profil **le plus ancien** (son orthographe), et elle reprend le téléphone
  et la naissance que l'un de ses profils connaissait. Un parent et un enfant
  qui partagent une adresse restent deux personnes : rien ne dit lequel est le
  parent.
- **Toute création de profil écrit sa personne d'abord** (`insertPerson`,
  `personIdFor`) : `POST /players`, l'invitation d'un administrateur,
  l'approbation d'une demande (#474). « Ajouter à un autre club » rattache le
  nouveau profil à la personne de la source — c'est le lien, la copie n'est que
  le miroir.
- **Qui écrit la personne** : elle-même (les quatre champs de « Mon compte »,
  depuis n'importe lequel de ses profils) et l'administrateur général. Un
  administrateur de club **seulement s'il administre tous les clubs de la
  personne** : quelqu'un d'un seul club reste à corriger par son club (#600),
  Gilles ne l'est ni par Rixheim ni par Landser. `mayEditPerson`
  (`src/lib/linkedProfiles.ts`) côté écrans, la même règle dans l'API.
- **Seul ce qui change est jugé** : les formulaires renvoient tous les champs,
  et un administrateur qui corrige une licence ne doit pas être refusé pour une
  adresse laissée telle quelle.
- `linkedProfiles` relie par la **personne**, jamais par l'adresse — un parent
  et un enfant ne sont pas deux clubs d'une même personne. L'adresse ne sert
  plus que pour un cache d'avant #655.
- **Tout profil a sa personne** : 0066 en a donné une à ceux écrits pendant
  le déploiement de 0063, et chaque création écrit la personne d'abord.
- **Ce qu'un profil atteint est une seule relation, `reaches`**
  (`functions/api/reach.ts`) : les profils de sa personne et ceux des
  personnes qui lui ont délégué. Plus ceux de la même adresse : depuis 0068
  (index unique sur `people`), une adresse est à une seule personne, donc
  même adresse veut dire même personne. Le sélecteur la liste, `/auth/switch` l'admet, la connexion ouvre le
  plus récent de ce qu'elle atteint, et un appareil sonne pour elle
  (`tokensByUser`). Un seul fragment SQL pour tous : un téléphone qui sonnerait
  pour un profil que le sélecteur n'ouvre pas est le défaut qu'il empêche.
- **La session reste un profil de club** : aucune règle d'autorisation ne
  change. Ce que la personne ouvre au-delà, c'est `reaches`, relu à chaque
  changement — une délégation retirée prend effet aussitôt.
- **`reaches` se lit depuis qui s'est connecté, pas depuis le profil ouvert**
  (#702, `sessions.origin_user_id`, 0074). Nathan, délégué de Chloé, ouvre son
  profil : la session est celle de Chloé, et lue depuis Chloé elle n'offrait
  pas Nathan — le retour passait par une déconnexion et un nouveau code. Et
  elle offrait ceux qui ont délégué à Chloé : deux niveaux, ce que la
  délégation interdit. La connexion par code ou OAuth note le profil de
  l'adresse quand elle en ouvre un autre (le plus récent de ce qu'elle
  atteint), `/auth/switch` le transmet, et le sélecteur comme le changement
  lisent depuis lui. Une session d'avant 0074 n'a pas d'origine : elle est
  elle-même, comme avant.
- **La délégation** (`person_delegates`, 0064) : Benjamin ouvre les profils de
  Sacha, Sacha n'ouvre pas ceux de Benjamin. **Un seul niveau**, par
  construction : un délégué n'atteint jamais les délégations de celui qui
  délègue. Plusieurs délégués par personne, plusieurs personnes par délégué.
- **Qui délègue** : la personne (dans « Mon compte », par l'adresse de son
  délégué — sur le web comme dans l'app, `DelegationsSection`), et, sur la
  fiche en choisissant un membre, l'administrateur général **ou
  l'administrateur de tous les clubs de la personne** (4 bis) — la règle qui
  garde son nom et son adresse (`mayEditPerson`, `administersPerson`). Avec
  une adresse par personne, un enfant n'en a pas et ne peut pas se connecter
  pour nommer son parent : son club le fait. Quelqu'un qui joue aussi ailleurs
  n'est pas l'affaire d'un seul club. Sur la fiche, **dans l'app aussi**
  (#682) : `DelegationsSection` en mode `admin`, un membre choisi par
  recherche, une entrée par personne — la liste et la condition du web. Un délégué peut **se retirer** (« Ne
  plus gérer ») : rendre ce qu'on vous a confié ne prend rien à personne. Une
  adresse qu'aucun compte n'utilise, ou que plusieurs personnes partagent
  encore, est refusée avec sa raison.
- `householdIds` est le foyer **dans les deux sens** — qui le profil atteint
  et qui l'atteint : l'alerte capitaine épargne le parent qui a agi depuis le
  profil de son enfant (#640), délégation ou adresse partagée.
- **Le SQLite des tests compte les liaisons comme D1** : un `?` sans valeur
  y lève (`migratedD1.testkit`). `node:sqlite` lie NULL en silence, et c'est
  ainsi que les suppressions en cascade de #291 — une sous-requête répétée,
  liée une fois — ont répondu 500 en production des mois durant, leurs tests
  au vert, l'écran montrant la suppression jusqu'au rechargement.
- **Les tests de cette relation tournent sur un vrai SQLite migré**
  (`migratedD1.testkit.ts` : toutes les migrations, dans l'ordre). Une
  jointure écrite contre la mauvaise colonne s'enregistre parfaitement dans un
  faux qui reconnaît les requêtes à leur forme, et ne rend rien en production.
  `*.testkit.ts` est du côté des tests dans les deux tsconfig, et n'est pas une
  suite.
- **Une adresse partagée se règle à la main, par l'administrateur général**
  (étape 3). 0063 ne fusionnait qu'adresse **et** nom ; une adresse et deux
  noms, c'est un parent et un enfant ou deux conjoints, et rien ne dit à qui
  elle est. Sur `/demandes` (« Adresses partagées », tant qu'il en reste) et
  sur la fiche, il désigne **qui la garde** : les autres n'ont plus d'adresse
  et cette personne devient leur délégué (`POST
  /people/:personId/address-to-delegate`) — le même accès qu'avant, par la
  relation et non plus par une coïncidence de chaînes. `sharedAddresses` est
  la seule dérivation des cas.
- La route **relit l'adresse** plutôt que de croire l'écran (409 `not_shared`
  si elle a changé depuis), et vide l'adresse et crée la délégation **dans un
  seul batch** : entre les deux, l'enfant serait hors de portée du parent.
- **Une adresse, une personne** (4 bis) : créer un licencié, inviter un
  administrateur ou changer une adresse vers celle d'une **autre personne**
  est refusé (409 `address_taken`, message nommant à qui elle est —
  `addressOwner` / `addressTakenMessage`, `src/lib/addressOwner.ts`). Les
  formulaires le disent **avant** d'enregistrer (le web écrit d'avance, et un
  refus de l'API passerait inaperçu) ; l'API est le filet. Seule une adresse
  **qui change** est jugée : une paire d'avant la règle garde la sienne
  jusqu'à ce que l'administrateur général la règle. Un enfant n'a pas
  d'adresse, ou la sienne — et son parent pour délégué. L'index unique
  (0068) ne se déploie qu'une fois les adresses partagées réglées en
  production — sinon la migration échoue, et le déploiement avec. Il est
  donc **sorti de la livraison de #653** (#724) et revenu seul (#725), une
  fois les adresses partagées réglées en production sur /demandes.
- **Ou ce sont deux fiches d'une même personne** : « C'est la même personne »
  (deux personnes seulement — à trois, lesquelles ?) fusionne l'une dans
  l'autre (`POST /people/:personId/merge-into`) : ses profils, ses
  délégations, et ce qu'elle savait là où l'autre n'avait rien. Celle qui reste
  est celle qui a un nom, puis celle qui a le plus de profils
  (`mergeTarget`). Même garde que la passation : administrateur général,
  adresse relue, un seul batch.
- **L'administration générale est un rôle de la personne** : c'est par cette
  fusion qu'un profil d'administrateur général — souvent écrit sans nom, donc
  laissé à part par 0063 — rejoint la personne qui joue à Rixheim et à
  Landser. Le sélecteur le range sous « Administration générale », jamais sous
  « Sans club » (`profileSections`, `profileClubName`) : Gilles passe de
  Rixheim à Landser à l'administration sans se déconnecter.

### Saisons communes, phases par fédération (#645)
- **Une saison est à tout le monde ; une phase est à une fédération**
  (`phases.federation_id`, 0071). 2026/2027 est la saison de la FFTT comme de
  l'AGR — mêmes mois, mêmes catégories, même jeu de licences —, et ce qui
  diffère, ce sont les phases que chacune y joue, et quand. Une division
  arrive à sa fédération par sa compétition, une phase la porte elle-même
  (`federationOfPhase`). Tout ce qui existait est à la FFTT, ce que le défaut
  dit sans réécrire une ligne.
- **Une première version donnait la fédération à la saison** (0065,
  « agr-27 » à côté de « 27 ») : une même saison s'y retrouvait en deux
  lignes. 0071 déplace la colonne sur la phase, fusionne la saison d'une
  fédération dans la saison commune de même numéro et supprime
  `seasons.federation_id` — sans risque dans le même déploiement : le worker
  de production qu'il remplace ne l'a jamais lue.
- **Les ids de phase d'une autre fédération portent son préfixe** :
  `phase-agr-27-1`, dans la saison `27` (`phaseIdFor`). Deux fédérations
  jouent une Phase 1 dans la même saison, et Kembs 1 FFTT et Kembs 1 AGR
  restent deux équipes : leurs ids (club, phase, numéro — #282) ne changent
  pas. Une phase est unique par (fédération, saison, nom).
- **Une saison active, une phase active par fédération.** Activer une phase
  ne rétrograde que celles de sa fédération : la phase 2 de l'AGR peut
  commencer à une autre date que celle de la FFTT. **Toute phase active est
  dans la saison active** : activer une phase active sa saison, et activer
  une saison y amène la phase active de chaque fédération (sa plus récente
  non archivée, ou aucune). `src/lib/seasonActivation.ts` est la règle côté
  écrans (le `DataContext` l'applique d'avance), et l'API la même en SQL
  (`demoteActiveSeasons`, `demoteActivePhases`, `alignActivePhasesToSeason`).
- **« La phase active » se demande avec sa fédération** : `activePhaseOf`
  (la FFTT par défaut), jamais `phases.find(active)`, qui rendrait la première
  des deux. `activeSeasonId` est la saison active, tout court.
- **Les apps jusqu'à 1.7.0 font exactement `phases.find(active)`** : elles
  ne connaissent pas les fédérations. `/data` liste donc les phases de la
  FFTT d'abord (#724), puis dans l'ordre de création : la première active
  est celle de la FFTT, et un membre FFTT sur une vieille app ouvre sur sa
  phase. Un club de l'AGR, lui, a besoin de 1.8.0 (accueil, brûlage,
  lettres de la feuille, poules).
- **« L'équipe d'un joueur » se cherche dans toutes les phases actives**
  (`activeTeamOf`, #711) — jamais dans `activePhaseOf(phases)`, qui ne
  répond que pour la FFTT : un joueur de Landser n'avait pas d'équipe, et
  l'accueil lui montrait la vue générique, sans « Ma disponibilité ». Un
  membre de Kembs en a une par fédération ; l'accueil (web et app) et « Mes
  matchs » partent de celle dont le prochain match vient en premier.
- **« La phase suivante » aussi** : la phase 2 d'une poule AGR (#649) et le
  compte du brûlage AGR sur la saison (#651) ne lisent que les phases de la
  même fédération — la phase 2 de la FFTT est dans la même saison.
- L'administrateur général crée une saison sans fédération, puis ses phases
  en choisissant la fédération (`/phases`) ; elle ne change plus ensuite —
  l'id la porte.
- **Une division est de la fédération de sa phase** : sa compétition doit
  l'être aussi (aucune compétition = la FFTT, #643). Le formulaire de
  Divisions n'offre que les phases et les compétitions de la fédération à
  l'écran, et l'API refuse le reste (400 `federation_mismatch`,
  `divisionFederationRefusal`). Sans cela, un championnat AGR créé dans la
  phase de la FFTT — avant qu'une phase AGR existe — n'apparaissait sur aucune
  page AGR. 0072 range ceux déjà mal classés dans la phase de leur fédération
  (même saison, même nom), tant qu'aucune poule n'y pend.
- **La fédération d'abord, puis la phase** : Journées, Équipes, Groupes et
  Divisions passent par `phaseScope` — les fédérations proposées (celles du
  club, toutes pour l'administrateur général), celle en vigueur, ses phases
  dans l'ordre et celle qui s'ouvre. L'en-tête porte `FederationSwitch`
  (« FFTT | AGR »), sur le web comme dans l'app (un `FederationSwitch` de
  chaque côté) ; il ne s'affiche que s'il y a un choix, donc jamais pour
  Landser ni pour Rixheim. Un lien qui nomme une phase (un match, une journée
  de l'accueil) ouvre sur sa fédération. **Phases et Compétitions** aussi : le
  même interrupteur filtre la liste, son compte d'archivées, et ce qu'on y
  crée ; « Importer depuis la FFTT » n'est que sur la FFTT. **Un compte
  d'archivées compte ce que la liste montre** : la phase à l'écran sur
  Divisions, la division à l'écran sur Groupes.
- **La fédération en vigueur est à toute l'app, pas à chaque écran** (#852,
  `useFederationInUse`, un `FederationContext` de chaque côté) : passer sur
  l'AGR sur Équipes vaut sur Journées, Groupes, Divisions…, jusqu'à ce qu'on
  repasse sur la FFTT. Chaque page gardait le sien, et revenir d'une équipe
  AGR retombait sur la FFTT. **Ouvrir une équipe ou un match la prend aussi**
  (`useViewedPhase`), comme un lien qui nomme une phase. Gardée pour l'onglet
  du navigateur (`sessionStorage`), et dans l'app tant qu'elle tourne ;
  `phaseScope` ignore celle que le club n'a pas. Deux écrans n'en dépendent
  pas : l'accueil, qui s'ouvre sur le prochain match quelle que soit sa
  fédération, et `/clubs`, qui part de « Tous » mais dont le choix vaut
  ensuite ailleurs. Un nouvel écran avec un `FederationSwitch` passe par ce
  hook, jamais par un état à lui.
- **Dans l'app, l'interrupteur ne bouge pas d'un onglet à l'autre** : large comme
  la colonne (400 pt au plus) et non comme ses libellés, « Tous » compris, et
  posé par `SCREEN_PADDING` / `HEADER_GAP` (`mobile/constants/layout.ts`).
  `federation-switch-place.test.ts` lit les sources.
- **La phase regardée aussi** (`usePhaseInUse`, le même contexte, web et app) :
  passer à la phase 1 sur Équipes vaut sur Journées, Groupes, Divisions et « Mes
  matchs » ; ouvrir une équipe ou un match prend la sienne, et la changer sur la
  fiche équipe la change partout. **Chaque fédération garde la sienne** : passer à
  l'AGR et revenir ne perd rien. Tant que personne n'a choisi, la phase active ; un
  lien qui en nomme une l'emporte.
- **Les matchs d'un joueur se lisent une fédération à la fois** (#852,
  `playedScope`) : fiche joueur et « Tous mes matchs » sur le web, « Mes
  matchs » dans l'app. Deux « Saison 2026/2027 Phase 1 » côte à côte ne
  disaient pas laquelle était à qui. Les fédérations offertes sont celles où
  **il** a joué ; une seule : pas d'interrupteur, et la carte porte
  l'étiquette si son club en a deux.
- **La liste des Joueurs aussi**, web et app : « Tous | FFTT | AGR » pour un
  club de deux fédérations. Une fédération n'y montre que ses licenciés
  (`isLicenseeOf`) et son import. **Qui n'a aucune licence reste dans chaque
  liste** : aucune ne doit le perdre. « Tous » tant que rien n'est choisi, et
  à l'arrivée d'un lien qui comptait tout le club (`?suivi=`, `?groupes=`).
  Une étape des premiers pas ouvre son écran sur la fédération qui reste.
- **La fiche équipe porte l'étiquette de sa fédération** (`FederationTag`, web
  et app), celle de la phase, dès qu'il en existe deux.
- Dans un dialogue, la phase suit la fédération du dialogue, pas celle de la
  page : la phase de la FFTT n'a pas de division AGR.
- **Fédération et phase vivent dans la barre de `PageHeader`** (`controls`),
  sur chaque liste — Divisions et Clubs y sont venus en #700 : une carte à
  part changeait la hauteur et l'espacement d'un écran à l'autre. La phase est
  `PhasePager`, une seule pastille, plus une copie par page. Sur Clubs,
  l'interrupteur commence par « Tous » : Kembs est des deux. Les deux
  contrôles partagent contour et hauteur (`TOOLBAR_PILL_CLASS`, #706).

### Administrateur d'une fédération du club (#877)
- **Un club de deux fédérations reste un club, avec son interrupteur ; son
  administrateur ne l'est que des fédérations qu'il tient.** Qui dirige le côté
  FFTT peut jouer à l'AGR ailleurs : il n'a rien à faire dans les équipes AGR
  d'ici. `users.admin_federations` (0086), **absent = tout le club**, ce qu'était
  chaque administrateur avant. Personne n'a deux profils dans un club pour cela.
- `src/lib/adminScope.ts` est la règle, web, app et API. **Ce qui est à une
  fédération** — équipes, compositions, calendrier, résultats, import, licence,
  points — se demande d'un spectateur **déjà jugé pour elle** : `viewerIn`,
  `viewerInPhase`, et `judgedFor` dans l'API, qui lit la phase de ce qui est
  écrit. De l'autre côté il est un membre comme un autre : encore capitaine de
  son équipe. Le type `ViewerIn` porte la règle : `mayManageTeam` et les siens ne
  prennent pas un `User` brut, donc **un écran ou une route qui oublie la question
  ne compile pas**.
- **Ce qui est au club** — sa fiche, ses salles, ses canaux, ses groupes, ses
  entraînements — reste à n'importe lequel de ses administrateurs.
- **Un licencié est à qui tient une de ses licences** (`coversMember`), ou à tout
  administrateur s'il n'en a aucune. Seule la licence **qui change** est jugée :
  le formulaire les renvoie toutes. L'archiver ou le changer de club demande de
  tenir toutes les siennes (`coversWholeMember`).
- **Qui n'a que la licence de l'autre côté devient le sien par la licence qu'on
  lui donne** : `PATCH /players/:id` admet le patch qui la porte. À la main
  aussi (« Modifier », sur Joueurs) : seule la licence de sa fédération s'y saisit,
  et rien ne s'enregistre sans elle. Les points se
  jugent sur leur phase et la catégorie sur la FFTT, pas sur les licences du
  membre : un import les envoie sans attendre, donc parfois avant elle.
- **Désigner se fait par fédération** : « Administrateurs FFTT », cinq au plus
  chacune. On désigne pour ce qu'on tient, et pour une fédération que personne ne
  tient. Un côté peut rester sans administrateur, le club non. Sans fédération
  dans la requête — les apps d'avant —, c'est la portée de qui demande.
- **Une fédération qui arrive ne revient pas d'office à qui était là** : par une
  invitation ou une fusion (#730), « tout le club » devient ce que le club était
  (`pinAdminsTo`). Qui déclare lui-même une affiliation la tient.
- **L'interrupteur n'offre que ses fédérations** (`ownFederations`) : celles
  qu'on administre, dont on a la licence, ou dont on est dans une équipe. Une
  seule : pas d'interrupteur, sur aucun écran. Il est aussi sur la page du club
  (`useClubFederation`), au-dessus des administrateurs et des compétitions.
- **Les premiers pas sont ceux de ses fédérations** : `done_federations` dit
  lesquelles les ont rangés. Le second côté d'un club déjà là a les siens.
- **Les apps jusqu'à 1.12.0 ne connaissent pas la portée** : elles montrent
  encore les contrôles de l'autre côté, et l'API les refuse.

### Division parente (#236, #694)
- **Une division ne se classe jamais au-dessus de sa parente** : les chevrons
  grisés sur Divisions sont ce verrou (`canMoveDivisionUp/Down`), pas une panne.
- **La parente se change après la création** : le formulaire « Modifier » ne
  propose que les divisions classées au-dessus (`parentCandidates`), ce qui
  garde le verrou vrai et rend un cycle impossible. Une parente qu'il ne liste
  pas — supprimée, archivée, ou une division FFTT pas encore importée — reste
  ce qu'elle est (« Division introuvable ») : le formulaire n'envoie la parente
  que si elle a changé.
- **Supprimer une division rattache ses enfants à sa propre parente**, ou à
  aucune (`withoutDivision` côté écran, le même `UPDATE` dans le batch de
  l'API). Une parente introuvable ne verrouille rien, mais ne se corrigeait
  plus.

### Points et classement (#646)
- **La FFTT classe par points (plus haut = mieux), l'AGR par un classement
  (plus bas = mieux)**, 25 à 80 sur la liste de Landser. Les deux se rangent
  dans `player_phase_points`, clé (phase, joueur) : une phase est à une seule
  fédération (#645), donc la clé dit à qui est la valeur.
- `src/lib/ranking.ts` est la règle : `rankingLabel` (« Points » /
  « Classement »), `formatRanking` (« 1731 pts » / « Classement 45 », « — »
  sans valeur) — et `formatRankingShort` sur la feuille de match, où la valeur
  se répète à chaque ligne : « 45 » seul à l'AGR, le mot rognait le nom du
  joueur sur un téléphone (#735) et **`compareRanking`, la seule comparaison** pour tout ce qui
  trie ou désigne « le mieux classé » — égalités permises, sans valeur en
  dernier. Une table dans le code plutôt que des colonnes : deux fédérations,
  connues ; une troisième ajouterait une ligne.
- **Une valeur par fédération du club** (`currentRankings`) : un membre de
  Kembs a ses points FFTT et son classement AGR, chacun sous son nom (et le
  nom de la fédération quand il y en a deux). Les équipes « de cette phase »
  sont celles de la phase active de chaque fédération (`activePhaseIdsOf`).

### Organisations par fédération (#692)
- **Une organisation est celle d'une fédération** (`organizations.federation_id`,
  0073) : la liste de la FFTT reste un cache rafraîchi depuis son API — et ce
  rafraîchissement ne vide plus que les siennes —, l'AGR a les siennes écrites
  une fois, **Haut-Rhin** (`agr-68`) et **Bas-Rhin** (`agr-67`). Tout ce
  qu'il y avait d'AGR est du Haut-Rhin.
- **L'organisation est celle d'une division, pas d'une compétition** : à la
  FFTT, un même championnat porte les divisions régionales d'une ligue (GE 1 à
  7) et les départementales d'un comité. L'import des divisions FFTT écrit
  celle pour laquelle il tourne (et la complète au réimport, comme la
  compétition) ; l'import d'un calendrier AGR, celle choisie dans la revue ;
  le formulaire de Divisions la propose pour l'AGR. Une organisation d'une
  autre fédération que la phase est refusée.
- **Un club a une organisation dans une fédération**
  (`club_federations.organization_id`) : Landser est AGR Haut-Rhin. Elle se
  règle avec l'affiliation, sur la fiche du club. L'import d'un calendrier
  part de celle du club de l'administrateur, propose le championnat de
  l'organisation (« Championnat du Haut-Rhin »), et ne rapproche un nom que
  des clubs de cette organisation ou d'aucune (`matchFederationClub`) — « SG »
  ou « ASL » existent des deux côtés.
- **Le filtre « Organisation » lit nos données** (`organizationFilter.ts`) :
  toujours pour l'AGR, et pour la FFTT dès que toutes les divisions de la
  phase connaissent la leur ; d'ici là la FFTT est encore interrogée, comme
  avant. `/data` porte les organisations de l'AGR et celles de la FFTT qu'une
  division nomme — pas la liste entière, que seuls les dialogues d'import
  parcourent.
- **Avec les saisons communes (#645), les imports FFTT cherchent leur phase
  dans la FFTT** : une « Phase 1 » de l'AGR est dans la même saison, sous le
  même nom.

### Calendrier d'une fédération sans API (#647)
- **L'AGR n'a pas d'API** : le calendrier d'une poule est un PDF à couche
  texte propre (ou une page de son site, #857). `src/lib/agrScheduleDocument.ts` le lit (en-tête, « Journée
  N », une ligne par rencontre, notes de pied) à côté de l'analyseur FFTT,
  sans rien en partager : pas de tableau d'effectif ni de numéro
  d'affiliation, un club est son **nom AGR** suivi du numéro d'équipe.
- **Chaque rencontre a sa date et son heure** (une journée s'étale du
  mercredi au vendredi) ; **la phase 2 garde sa numérotation** (journées 8 à
  14). **Les poules sont des lettres** : un numéro stocké, « Poule A »
  affiché (`poolLabel` avec son contexte divisions / compétitions).
- **Dans les pastilles d'un match de l'app, division et poule sont abrégées**
  (#716) : « J3 · Excellence · Poule A · Équipe 1 » et « Dans 10 jours » ne
  tenaient pas sur un téléphone, et le compte à rebours recouvrait l'équipe.
  `divisionShortName` (Exc., PE, Hon., PH, D1 ; N1, PN, R2 à la FFTT — un nom
  non reconnu reste entier) et `poolBadge` (« A », « P. 28 »), dans
  `MatchHeader` et `GameSummary` seulement. Là où il y a la place — fiche
  d'équipe, liste des Équipes, le web — le nom reste entier.
- Les lignes de pied sont **la note de la poule** (`groups.note`, 0069) —
  « RIEDISHEIM 1 JOUE DANS LA SALLE DU MTT ». **Dans l'app, sur la fiche
  d'équipe** (#718), sous le titre de la poule, entre « Calendrier » et
  « Tous les matchs de cette équipe » : sur l'écran de chaque match, elle
  disait la même chose d'un match à l'autre, entre l'en-tête et les
  disponibilités. Sur le web, sur la fiche d'équipe aussi, avant le
  classement : celle de la poule de la phase affichée.
- **La revue décide, l'API vérifie** (`POST /federation-schedules/import`) :
  phase et compétition de la fédération, joueurs par rencontre (3 en
  Division 2), et chaque nom rattaché à un club existant ou créé nu
  (`matchFederationClub` : nom AGR, puis nom affiché). Le nom AGR est retenu
  sur le club (`club_federations.name`, jamais écrasé), donc le second
  calendrier retrouve tout.
- **Un club créé par un import porte un nom lisible** (#704) : « INGERSHEIM ST
  ALOYSE » devient « Ingersheim St Aloyse » (`clubNameFromFederation`, la
  règle de `normalizeFfttName`), sur l'import AGR comme sur les imports de
  rencontres et de PDF de la FFTT. Le nom imprimé reste celui de
  `club_federations.name`, contre lequel on rapproche. Un club retrouvé dont le
  nom est encore entièrement en capitales est renommé — personne ne l'a écrit
  ainsi ; un nom qui porte une minuscule n'est jamais touché.
- **Qui** : l'administrateur général, ou l'administrateur d'un club **de la
  fédération que le calendrier nomme** — il construit la poule où son club
  joue. Ensuite la règle de #577 vaut comme partout.
- **La division se choisit dans la revue** : celle de la phase que le nom
  désigne est proposée (`matchDivisionName`) — « Prom. HONNEUR » est
  « Promotion Honneur », « DIVISION I » est « Division 1 » : abréviations,
  capitales, articles et chiffres romains ramenés à une clé
  (`divisionNameKey`, `src/lib/divisionNames.ts`) —, une autre peut être
  prise, ou « Créer ». L'API prend celle choisie (refusée si elle n'est pas
  de la phase) et, sans choix, cherche avec la même clé. Le miroir de la
  phase retour (#649) aussi.
- **Un calendrier ne va que dans le championnat de son organisation** (#852,
  `src/lib/calendarChampionship.ts`, revue et API) : faute de « Championnat du
  Bas-Rhin », la revue prenait la première compétition de la liste, et un club
  du Bas-Rhin construisait sa division dans celui du Haut-Rhin. Une compétition
  est d'une organisation par son nom, sinon par ses divisions ; celle d'une
  autre n'est jamais proposée ni acceptée, ni les jeunes chez les adultes.
  Aucune qui convienne : rien ne s'importe, et la revue nomme celle que
  l'administrateur général doit créer. Il y en a **quatre** à l'AGR : adultes et
  jeunes, dans chaque département.
- **Une division déjà rangée dans le championnat d'une autre organisation** se
  corrige d'abord sur Divisions (409 `misfiled_division`) : en créer une seconde
  doublerait ses équipes.
- **Ce que le calendrier dit n'est pas au choix d'un administrateur de club** :
  organisation, phase, championnat, division reconnue et clubs désignés par leur
  numéro sont affichés, pas demandés. L'API tient la phase, l'organisation de
  son club et les numéros.
- **Une équipe ne quitte sa poule que pour un calendrier de son championnat** :
  les jeunes 1 d'un club emmenaient son équipe senior 1, par le numéro.
- **La phase est celle que le calendrier nomme**, saison et numéro, et
  aucune autre : un calendrier de phase 2 rangé en phase 1 empilerait ses
  journées 8 à 14 sur celles de la phase 1. Absente, rien n'est choisi et la
  revue le dit ; choisie à la main, l'écart est dit aussi.
- **Idempotent** : division par (phase, nom), poule par (division, numéro),
  équipe par (club, phase, numéro), journée par (poule, numéro), rencontre par
  ses deux équipes. Landser puis Kembs importent la même Promotion Honneur :
  le second ne crée rien. Une rencontre retrouvée prend la date et l'heure du
  document, sauf si quelqu'un les a posées à la main.
- Entrées : « Importer un calendrier » sur Équipes quand la fédération à
  l'écran n'a pas d'import, et « Importer depuis un fichier » sur Groupes
  dans ce cas. Les fixtures de test sont trois vrais calendriers, **le
  contact du pied remplacé** (nom, adresse et e-mail d'un officiel).
- **Réimporté dans une autre poule, un calendrier déplace ses équipes**
  (#763). Une poule du Bas-Rhin importée d'abord dans le Haut-Rhin, puis dans
  la bonne division, retrouve les mêmes équipes (#282) : le second import les
  ajoutait à la nouvelle poule sans les retirer de l'ancienne, et leurs
  rencontres y restaient en double. Elles sont maintenant **déplacées**, avec la
  règle de `PATCH /teams/:id` (#422) : `group_id`, la composition de l'ancienne
  poule, ses rencontres hors de la nouvelle (avec leurs dispos et
  compositions), les journées vidées — et les autres journées de l'ancienne
  poule redatées sur ce qu'il leur reste. `teamsLeavingTheirPoule`
  (`src/lib/scheduleTeamMoves.ts`) est la règle des deux côtés.
- **Jamais en silence** : une mauvaise division choisie dans la revue
  arracherait une équipe à la poule où elle joue. La revue nomme les équipes,
  leur poule et ce qui part avec elles ; l'API refuse sans `moveTeams` (409
  `teams_elsewhere`). Un administrateur de club ne déplace que les équipes de
  son club et celles d'un club sans administrateur (la règle de #613).
- **L'équipe de la poule d'abord** (`pickTeamOfPoule`, #852) : une division
  rangée d'abord dans le mauvais championnat laisse deux « Promotion
  Excellence », chacune avec son équipe 1. L'import prenait celle de l'autre
  division et l'amenait ici, à côté de la première : chaque club deux fois au
  classement, chaque rencontre deux fois dans la liste. De deux divisions du même
  nom, c'est aussi celle dont la poule a des équipes qui l'emporte.
- **Réimporter le calendrier réunit les équipes en double** (`foldDoubledTeams`,
  `functions/api/doubledTeams.ts`) : dans une poule, un club et un numéro sont
  une seule équipe. Effectif, capitaine, réponses, compositions et scores sont
  gardés, d'où qu'ils viennent.
- Une phase retour déjà recopiée (#649) depuis la mauvaise poule n'est pas
  déplacée : ses équipes ont leurs propres ids, dans la phase 2.

### Deux fiches pour un club (#730)
- **Les imports AGR ont dédoublé des clubs** : « Landser ASL » à côté de
  « ASL Landser » (l'un les membres, l'autre les équipes), « Kembs ASL TT » à
  côté du « Kembs TT » de la FFTT. **« Fusionner… »** sur `/clubs`
  (administrateur général, `POST /clubs/:id/merge-into`) les réunit : équipes,
  membres, adresses (le défaut du club gardé reste le seul), canaux, logo,
  affiliations (les blancs du gardé comblés — nom AGR, organisation), groupes,
  réservations, entraînements, demandes d'onboarding ; puis la ligne part, dans
  **un seul batch**.
- **Le club gardé n'est pas au choix** (`clubMergeKeeper`,
  `src/lib/clubMerge.ts`) : celui dont l'id se dérive d'un numéro —
  `club-fftt-…`, puis `club-<fédération>-…` — parce que c'est sous cet id que
  les imports le cherchent ; supprimé, le prochain import FFTT le recréerait.
  L'API refuse l'autre sens (409 `keep_other`), le dialogue le dit d'avance.
- **Ce qui demande une décision est refusé avec sa raison**
  (`clubMergeRefusal`, la même règle des deux côtés) : deux numéros FFTT, deux
  numéros d'une même fédération, deux équipes d'un même numéro dans une même
  phase, deux groupes de même nom, une compétition réservée des deux côtés,
  et **une personne qui a un profil dans chacun des deux** (#766) : déplacés
  tels quels, Agathe Da Costa s'est retrouvée deux fois à FCJ Bootzheim —
  dans Joueurs, parmi les administrateurs, dans son sélecteur. Lequel garder
  est une décision : un profil jamais utilisé se supprime (#733).
- Les ids d'équipe restent ce qu'ils sont (#282) : une équipe change de club
  sans changer d'id, ses rencontres la suivent.
- **La revue d'un calendrier propose tous les clubs**, ceux de la fédération
  d'abord : n'offrir que ceux déjà affiliés laissait « Kembs TT » hors
  d'atteinte, et « Créer » faisait le second. `matchFederationClub` lit aussi
  les mots dans le désordre (« LANDSER ASL » = « ASL Landser ») et propose le
  **seul** club d'une ville (`townKey`) — jamais un club que la fédération
  connaît déjà sous un autre nom. Une suggestion, comme le reste.

### Liste des joueurs d'une fédération sans API (#648)
- L'AGR publie la liste d'un club en PDF (« Liste des joueurs » : licence,
  NOM Prénom, classement). `src/lib/agrPlayerList.ts` la lit en
  **enregistrements de licence FFTT** (`FfttLicence`) : la revue de #384 /
  #566 la sert telle quelle, sans seconde copie.
- **La revue prend la fédération** (`ImportFederation`, dernier argument de
  `buildImportRows`, `importCandidates`, `federationId` de
  `playerImportWrites`) : un membre est apparié sur **sa licence AGR**
  (`federation_licences`), jamais sur un numéro FFTT ; la licence écrite va
  dans `licences` ; la valeur s'appelle « Classement » et va dans la phase
  AGR active ; et **le nom d'une personne existante n'est jamais proposé** —
  la FFTT et l'AGR l'écrivent différemment (#655).
- **« NC », « NC-D » et « 80-D » sont des classements** (#765, #857), gardés tels qu'imprimés :
  non classé, et classement dames. `compareRanking` les lit — un classement
  dames vaut le classement messieurs + 15 (`AGR_WOMEN_OFFSET` : 60-D joue
  comme un 75, donc un 70 est mieux classé), et NC passe après tout
  classement, avant l'absence de valeur. Lus autrement, ces lignes tombaient
  dans « Lignes non lues ».
- **Les homonymes du club se lisent dans `users`**, et `addPlayer` /
  `updatePlayer` y écrivent aussi (#765) : sans quoi un import FFTT suivi de
  la liste AGR, sans rechargement, ne retrouvait personne et proposait de
  créer chaque licencié une seconde fois.
- **Un membre du club que cette fédération ne connaît pas est présumé le même**
  (#877), dans les deux sens : l'administrateur AGR importe sa liste, puis celui
  de la FFTT la sienne, et chaque ligne met à jour le membre déjà là. Aucune
  licence de cette fédération, le même nom (accents et traits d'union à part), un
  seul de chaque côté : `link.presumed`, rattaché d'office par `presumedLinks`,
  web et app. « Ce n'est pas la même personne » le défait, ligne par ligne. Reste
  une **question** : un archivé, ou un membre sous un autre numéro de cette même
  fédération (#566). La question dit « sans licence FFTT », jamais « sans numéro
  de licence », de qui en a une ailleurs — et qui ne joue qu'à l'AGR n'est pas un
  « absent de la liste FFTT ».
- Une liste d'un autre club est refusée (numéro d'affiliation). Entrée :
  « Importer la liste AGR » sur Joueurs, pour un club de cette fédération,
  sur le web comme dans l'app (#681).
- **Dans l'app, c'est l'API qui lit le PDF** (#681) : Hermes ne fait pas
  tourner pdf.js (pas de `ReadableStream`). Le fichier choisi part à
  `POST /pdf/lines` (octets bruts ou `file` en multipart, 4 Mo au plus,
  administrateurs seulement) ; l'API rend ses lignes, rebâties par **le code
  du navigateur** (`src/lib/pdfLines.ts`, sans DOM, partagé), et l'app passe
  ces lignes au même analyseur et à la même revue — l'écran d'import des
  licenciés avec `?federation=agr`. Rien n'est gardé côté serveur.
- **pdf.js dans un Worker** : la build minifiée, importée au premier appel ;
  pas de web worker, donc son « fake worker » reçoit le module directement
  (`globalThis.pdfjsWorker`) ; `isEvalSupported: false` ; et des classes
  inertes pour `DOMMatrix` / `Path2D` / `ImageData`, qu'il construit au
  chargement sans jamais dessiner pour lire du texte. Le worker passe de
  395 Ko à 3,4 Mo (741 Ko compressés).
- **Le sélecteur de fichier est un module natif** (`expo-document-picker`,
  livré à partir de 1.8.0) : une mise à jour OTA atteint aussi les binaires
  qui ne l'ont pas, et le module lève à l'import. Il ne s'importe donc que
  depuis `utils/documentPicker.ts`, dans un `try` comme
  `expoNotifications.ts` ; un vieux binaire dit « mettez l'app à jour ».

### Une même personne dans deux fédérations, sans adresse commune (#731)
- **L'import de la liste AGR de Landser a créé seize personnes, dont neuf
  jouaient déjà à Rixheim** : deux personnes pour un même licencié, et le
  profil de Landser sans adresse — personne ne pouvait l'ouvrir. « C'est la
  même personne » (#655) n'était offert qu'à deux personnes partageant une
  adresse.
- **`personMergeRefusal` est la règle de `POST /people/:id/merge-into`**
  (`src/lib/namesakes.ts`, la même des deux côtés) : refusé pour deux adresses
  différentes, pour une adresse du côté supprimé (`keep_other` : la personne
  gardée est celle qui se connecte, `personMergeTarget`), et pour un profil
  dans un même club des deux côtés — un doublon se supprime, il ne se réunit
  pas. Une adresse partagée reste le cas de départ.
- **`namesakes` liste les paires** de même nom (accents, casse et traits
  d'union à part, `personNameKey`) dans deux clubs, que la règle admet. Trois
  personnes d'un même nom ne sont pas listées : lesquelles ? Sur `/demandes`
  (« Mêmes noms dans plusieurs clubs ») et sur la fiche, pour
  l'administrateur général. **Une question, jamais une fusion** : un père et
  son fils portent un même nom.
- **L'import d'une liste réunit d'avance** (`personCandidates`,
  `presumedLinks`, #852) : après les homonymes du club, une personne d'un autre
  club, de même nom et connue de **l'autre fédération seulement**, est prise
  pour la même (`link.presumed`) — FFTT vers AGR comme AGR vers FFTT. La ligne
  écrit un **profil sur cette personne** (`writes.profiles`, `POST
  /players/:sourceId/profiles`, qui copie nom, adresse et téléphone côté
  serveur) ; la personne garde son nom, seuls la licence et le classement sont
  de la liste. « Ce n'est pas la même personne » la rend à la création : un père
  et son fils portent un même nom. Deux lignes du même nom, ou une personne qui
  a déjà un autre numéro dans cette fédération, restent une question. L'id est
  frappé par l'appelant, comme pour `POST /players` ; pris, il est refusé.
- **Une licence qu'un autre club porte encore, c'est un joueur qui a changé de
  club** (#852) : la liste de la fédération dit où il joue. Il reçoit un profil
  ici, sur la même personne (ou reprend celui qu'il y avait), et **l'ancien est
  archivé** — sauf s'il y joue encore dans une autre fédération, ou s'il
  l'administre : alors il n'y perd que cette licence. `transferEffect`
  (`src/lib/licenceTransfer.ts`) est la règle, web, app et API ; `transfer` sur
  la même route, en un seul batch, refusé (`not_held`) si la source ne porte pas
  exactement cette licence. L'API croit la liste que le navigateur a lue (la
  FFTT bloque Cloudflare) : un administrateur de club peut donc archiver un
  profil d'un autre club, que celui-ci peut réactiver.
- **Un résumé avant d'importer** (`playerImportSummary`) : nouveaux, venus d'un
  autre club — réunis, ou transférés avec ce que devient leur profil là-bas —,
  mis à jour (points, catégorie…), déjà à jour, ignorés. Au-dessus du tableau
  sur le web, dans la confirmation de l'app.

- **Deux orthographes, une personne** (#733) : la FFTT écrit « Rambeau », l'AGR
  « Rambeaux », et aucune liste de noms identiques ne les rapprochera. Sur la
  fiche, **« Réunir avec une autre personne… »** (administrateur général)
  propose d'abord les noms proches (`similarPeople` : une ou deux lettres
  d'écart selon la longueur) puis cherche n'importe qui ; même règle
  (`personMergeRefusal`, `personMergeTarget`). Le nom gardé est celui de la
  personne gardée, à corriger ensuite sur la fiche.
- **Un profil jamais utilisé se supprime** (`DELETE /players/:id`,
  administrateur général) : jamais connecté, dans aucun effectif, aucune
  composition, aucune dispo, aucun entraînement dirigé. Tout autre profil a un
  passé et s'archive. La personne part avec son dernier profil.
- **« Ajouter à un autre club » refuse une licence déjà prise dans ce club**
  (409 `licence_taken`, avec l'id du profil qui la porte) : c'est ainsi qu'un
  troisième Vincent était né à Rixheim, sous la licence du premier.

### Importer depuis le site de l'AGR (#857)
- **Le site de l'AGR publie ce que ses PDF contiennent, et plus** :
  l'annuaire des clubs (numéro, salle, correspondant), leurs équipes, leurs
  joueurs, et le calendrier de chaque poule. `src/lib/agrDirectory.ts` lit ces
  pages, sans DOM, partagé par le web, l'app et l'API. **Le PDF reste**,
  quand le site ne répond pas. Le Bas-Rhin a le même site (#858, ci-dessous).
- **Une page est remise en lignes de PDF** : la liste des joueurs et le
  calendrier passent par les analyseurs de #648 et #647, donc une seule revue et
  un seul import. Ne pas écrire un second chemin.
- **Deux pages répondent par un formulaire caché** à renvoyer (`form_calcul`,
  `form_renvoi`) ; le premier porte du PHP sérialisé. Les deux temps se font dans
  `fetchAgrDirectoryDirect`, jamais depuis le navigateur (la règle de #846).
- **Le web passe par `POST /api/agr-directory`** (pas de CORS), réservé aux
  administrateurs : un nom de page et des champs qu'`isAgrDirectoryRef` admet,
  rien d'autre. L'app lit le site directement.
- **La phase se lit sur l'intitulé du menu, pas sur sa valeur** : la phase 2 y
  vaut « 3 ». `agrPoolRefFor` admet « 2 » et « 3 » pour les résultats, dont la
  phase 2 n'est pas encore publiée.
- **La liste des joueurs se lit à l'ouverture** du dialogue (et de l'écran de
  l'app). Un club se trouve par son numéro, sinon par son nom quand un seul
  correspond ; si le numéro de l'AGR n'est pas le nôtre, on le dit.
- **« Importer un calendrier » s'ouvre sur les équipes du club** (#852), une
  case par équipe et par phase, « tout » en tête de colonne ; puis le PDF. Une
  poule où le club n'est pas se choisit par l'administrateur général seul, qui
  n'a pas d'équipes. **Une équipe qu'aucun championnat de l'application ne peut
  prendre n'est pas proposée** (les jeunes, tant que leur compétition n'existe
  pas), et une ligne dit laquelle manque ; une phase absente non plus.
- **Plusieurs calendriers se vérifient ensemble et s'importent l'un après
  l'autre** (`CalendarReview`, une carte chacun, ouverte d'elle-même quand il y
  a quelque chose à décider). Un refus reste à l'écran avec sa raison, les
  autres sont faits. Le second retrouve les clubs que le premier a créés par
  leur nom imprimé — cherché **après** le contrôle des droits, qui se juge sur
  ce que la revue a rattaché.
- **Une poule et sa phase retour sont une seule carte** (`pairReturnLegs`,
  `src/lib/calendarPairs.ts`) : mêmes division, poule, secteur, championnat et
  **mêmes équipes**, donc compétition, clubs, capitaine et effectif se décident
  une fois et valent pour les deux phases. Chaque phase garde ce qui est à elle :
  sa ligne de division, les équipes qu'elle déplace, son refus. Des poules
  redessinées en phase 2 (les divisions du haut) restent deux cartes, et la
  phase 1 envoie alors « nouvelles poules » sans le demander (`isRedrawnIn`). La
  FFTT redessine toujours : son import n'en sait rien.
- **Le capitaine et les titulaires publiés sont proposés**, par licence AGR,
  pour les équipes du club de l'administrateur seulement. `rosters` ne remplit
  qu'un effectif que personne n'a fait (vide, ou son capitaine seul), avec des
  membres du club qui ne jouent pas déjà dans une autre équipe du championnat —
  l'API le vérifie. Qui ne peut pas être repris est nommé.
- **Un calendrier jeunes ne va jamais dans le championnat des adultes** : les
  numéros s'y recoupent (#855). Sans compétition « jeunes », l'équipe n'est pas
  proposée, et un PDF attend dans la revue.
- **Chaque club du calendrier arrive avec son numéro AGR** : un blanc se
  remplit, un numéro déjà écrit ne bouge pas, un club créé prend l'id de #643, et
  un numéro que quelqu'un porte déjà désigne ce club, plutôt qu'un second.
- Un exempt (« RELACHE ») n'est pas une ligne non lue ; une rencontre sans date
  en est une. La fiche d'un joueur donne sa date de naissance : **on ne la lit
  pas**.
- **Les fixtures copient le balisage, jamais les gens** : noms, licences et
  adresses y sont inventés.

### L'AGR du Bas-Rhin, et les forfaits (#858)
- **Le Bas-Rhin est la même application que le Haut-Rhin, à une autre adresse**
  (`agrtt67`) : mêmes pages, mêmes champs, mêmes analyseurs. `src/lib/agrSites.ts`
  dit tout ce qui diffère ; un site est `'68'` ou `'67'`, lu sur l'organisation
  de la division ou de l'affiliation (`agrSiteOf`, `agrSiteOfAffiliation`), et
  chaque lecture le prend en argument. Les trois relais l'acceptent (`site`) et
  rien d'autre ; absent, c'est le Haut-Rhin — une page chargée avant #858.
- **Une division s'y joue par secteur** : quatre « Division 1 » d'un même nom,
  une par secteur géographique, et les départementales au-dessus.
  `divisions.sector` (0083) porte le code du site ; `agrSectorOf` le déduit là
  où il n'y a rien à dire (tout le Haut-Rhin ; les divisions départementales du
  Bas-Rhin). `divisionTitle` l'écrit à côté du nom — « Division 1 · Strasbourg » —
  sur Divisions, Groupes, Équipes et dans les sélecteurs de division.
- **Jamais la division d'un autre secteur, ni d'un autre département**
  (`matchAgrDivision`). Une division dont on ne connaît pas le secteur n'est
  proposée que si cette poule peut être la sienne, et prend alors le secteur du
  calendrier ; l'API, sans choix de la revue, en crée une. Ses résultats se
  lisent, eux, dans chaque secteur candidat : seules les rencontres de ses
  équipes s'y posent.
- **Le format dépend aussi du secteur** (`agrFormatOf`, relevé sur les deux
  sites) : 3, 4 ou 6 joueurs, et une Promotion Honneur de Haguenau -
  Wissembourg à 4 joueurs et **18 parties**, d'où `divisions.score_total`, qui
  l'emporte sur `SCORE_TOTALS` (`scoreTotalFor`). La revue le propose. Une
  division déjà là prend le format de son site tant qu'aucun score n'y est
  enregistré (#852) : rangée à 4 au lieu de 6, elle refusait chacun de ses
  résultats comme hors total. Avec un score, ou un autre format choisi dans la
  revue, l'import n'y touche pas et le dit.
- **Une entente n'est pas un club** : la page de l'équipe nomme les deux
  (« engagée à travers l'ENTENTE : … »), le calendrier l'entente seule. Elle est
  rangée sous le club qui importe, son nom n'est jamais retenu comme celui du
  club, et dans les résultats elle se retrouve par élimination — la seule équipe
  restante, de même numéro, sinon rien.
- **Un forfait est un résultat** : `games.forfeit` nomme le côté fautif, le
  score reste entier (14-0) pour que les vieilles apps le lisent. Au
  classement, 0 point au fautif, la meilleure victoire à l'autre, toutes les
  parties comptées. Affiché « 14 – F » (`formatScore`), lu « 14 – 0, par
  forfait » (`spokenScore`). Un 14-0 saisi sans forfait **diffère** du forfait
  publié : montré, remplacé si on le demande.
- **Une pénalité compte comme un forfait et n'en est pas un** : l'AGR écrit
  « P - 14 », plus souvent que « F ». `forfeit` nomme toujours le côté — une
  vieille app compte donc juste —, `games.penalty` (0087) dit que c'est une
  pénalité : « P », jamais « Forfait » d'une équipe qui a joué. Elle ne se saisit
  pas à la main, elle s'importe. `faultFields` est la seule lecture des deux,
  `sideScore` la seule écriture d'un côté : « Rencontres de la poule » imprimait
  « 0 » là où le match disait « F ».
- **Une feuille de l'AGR à 14-0 ne remplit rien** (`sheetScoreFill`) : elle ne dit
  pas si c'est un forfait ou une pénalité, la page des résultats si.
- **À la main** : la case « Forfait de … » n'apparaît que quand un côté a 0 et
  l'autre non (`forfeitSideOf`), et la route refuse un forfait que son score
  contredit (`forfeitOf`). Partout où un score se retourne, le forfait aussi
  (`flipScore`, `withSides`, et le `CASE` de `PATCH /games/:id` et de l'import
  d'un calendrier). Un forfait importé est verrouillé avec son score (#866).

### Phase retour (#649)
- Une division AGR joue sa phase 2 de deux façons : **les mêmes poules,
  réception inversée** (« phase retour »), ou **de nouvelles poules** tirées du
  classement de la phase 1. La division le dit (`divisions.second_phase`,
  `Division.secondPhase` ; absent = pas encore connu), demandé à l'import du
  calendrier de la phase 1 — prérempli par ce que la division dit déjà, sinon
  par une note de la poule qui parle de « retour » — et modifiable sur
  Divisions.
- **En phase retour, tout est connu sauf les dates** : la poule est
  **recopiée** dans la phase suivante dès que les deux phases existent — à
  l'import si la phase 2 existe, sinon à sa création (`POST /phases`), ou à la
  demande (« Préparer la phase retour » sur Équipes, `POST
  /groups/:id/return-leg`). Division et poule retrouvées par nom et numéro,
  équipes par (club, phase, numéro) avec capitaine, effectif et créneau,
  journées numérotées à la suite (8 à 14, comme l'AGR), rencontres **inversées**.
  Idempotent : rejoué, rien n'est recréé.
- **Une rencontre recopiée n'a pas de date** : `source = 'mirror'`, `date`
  nulle. Sa journée porte une date **provisoire** — celle de la journée aller,
  décalée de la durée de la phase 1 plus trois semaines, ce qui tombe sur la
  vraie première journée retour du calendrier AGR 2026/2027 —, et
  `gameSchedule` n'en montre que la semaine, quel que soit le jour habituel du
  club recevant : personne n'a annoncé ce jour-là. `isProvisionalSlot`, et un
  libellé à lui (« Date provisoire »), parce que la raison n'est pas celle d'un
  adversaire au jour inconnu.
- **Le PDF de la phase 2 date ce qui existe** : son import retrouve les
  journées par numéro et les rencontres par leurs deux équipes, écrit les
  dates, et **prend aussi qui reçoit** sur une rencontre recopiée — l'inversion
  est une supposition, le calendrier publié tranche. Il ne crée rien à côté.
- Fédérations sans API seulement : la FFTT importe sa phase 2 comme le reste.

### Feuille de match AGR (#650)
- **Les lettres sont celles de la fédération** (`src/lib/matchSheet.ts`,
  partagé par `MatchSheetView` et `MatchSheet`) : la FFTT finit l'extérieur à
  Z (W X Y Z, X Y Z à trois) ; l'AGR part d'une lettre fixe des deux côtés —
  A B C(D) à domicile, **U V W(X)** à l'extérieur.
- **À quatre, l'AGR place le mieux classé** — le plus bas classement, ou l'un
  d'eux à égalité (`compareRanking`, #646) — **en A à domicile et en V à
  l'extérieur** : la *deuxième* ligne dehors. La feuille s'ouvre en l'y
  plaçant (`placeBestRanked`, un seul échange), refuse un déplacement qui y
  mettrait quelqu'un d'autre (`sheetOrderRefusal`, la phrase dit pourquoi ;
  dans l'app, la ligne glissée revient à sa place), et changer de côté l'y
  replace. À trois, et sans aucun classement connu, l'ordre est libre.
- **L'ordre et les lettres sont enregistrés** (#869) : l'ordre est celui de
  `GameSelection.playerIds`, les lettres `sheetSide` (`game_selections.
  sheet_side`, 0082 ; absent = le côté où l'on joue). Une colonne à part parce
  qu'à la FFTT les lettres se tirent au sort : une équipe qui reçoit peut être
  W X Y Z. Chaque déplacement s'enregistre, par qui dirige l'équipe ; les
  autres lisent. Une composition refaite garde ses lettres (`coalesce`).
- **L'import les corrige et les verrouille** : `PlayedSide.letters` est le côté
  imprimé (A = `home`, quel que soit le recevant), et une composition juste
  mais dans un autre ordre (`reorders`) est réécrite dans celui de la feuille.
  Importée, elle se lit telle quelle — sans même la ligne réservée au mieux
  classé, ce qui a été joué l'ayant été — et l'API refuse un autre ordre ou
  d'autres lettres comme d'autres joueurs (`sameOrder`).
- **Le N° club est celui de la fédération du match** (`affiliationNumberIn`) :
  Kembs est 06680140 à la FFTT et 680021 à l'AGR.

### Brûlage AGR (#651)
- **L'AGR ne brûle pas comme la FFTT** (règlement CRTT, art. 26, 29, 92). Un
  joueur est **titulaire** d'une équipe : celle que le club déclare — l'effectif
  de l'équipe dans l'app —, à défaut celle de sa **première feuille de
  rencontre**. Il ne joue **jamais en dessous** de son équipe (art. 92 :
  parties perdues par pénalité). Au-dessus, **trois rencontres sur la saison**
  gardent sa titularité ; la **quatrième** le rend titulaire de la plus basse
  des équipes supérieures où il a joué (art. 29 : titulaire en 4, deux fois en
  1, une en 2, une en 3 → titulaire en 3), et le compte continue au-dessus de
  celle-là.
- **La saison, pas la phase** : les rencontres de la phase 1 comptent en
  phase 2. Une équipe est son numéro d'une phase à l'autre ; les journées se
  rangent par phase puis par numéro.
- `computeBrulage` / `isPlayerEligibleForTeam` restent la seule entrée, avec
  un dernier argument `BrulageContext` (équipes, phases, divisions,
  compétitions) : la fédération de l'équipe choisit la règle, et sans contexte
  c'est celle de la FFTT — ce que faisait tout appelant avant. Tous les
  appelants du web et de l'app le passent. `agrTitularity` dit où en est un
  joueur, `agrPickConsequence` ce que ferait un choix au-dessus (la quatrième).
- **Le brûlage affiché à l'AGR ne montre que ce que les matchs ont décidé** :
  une titularité déclarée est l'effectif que le club a écrit lui-même, pas une
  nouvelle.
- La règle FFTT « deux équipes d'une même poule » ne s'applique pas à l'AGR.
- **Une rencontre par journée, à l'AGR, seulement là où l'art. 30 l'exige** :
  sur les trois premières journées, deux rencontres d'une même journée sont
  refusées si les deux équipes jouent en division **départementale**
  (Excellence, Promotion d'Excellence, Honneur — art. 22 ; la Promotion
  d'Honneur et les Divisions I à III sont du secteur), ou dans **la même
  division**. À partir de la quatrième, jamais. `mayPlayBothInRound` est la
  règle, lue sur le nom de la division (`isAgrDepartmentalDivision`) ; la
  FFTT garde une rencontre par journée, toujours.
- `playersCommittedElsewhere` ne l'applique que si on lui passe un contexte :
  les écrans qui demandent « qui peut encore jouer ici ? » (feuilles de
  composition, état « joue en équipe N » de l'accueil, aperçu d'un match) le
  passent ; le **planning de la phase** ne le passe pas — il montre où chacun
  joue, ce qui reste vrai.
- **La matrice des journées choisit une équipe par journée** : la seconde
  composition d'une journée se fait depuis la feuille du match. Changer
  l'équipe dans la matrice **garde** une composition que l'art. 30 permet à
  côté, plutôt que de la défaire sans le dire ; « — » les retire toutes.
- **La quatrième se dit avant d'enregistrer** (#683) : dans les feuilles de
  composition (web et app), un joueur qui jouerait au-dessus de son équipe
  porte « 2/3 au-dessus » à côté de son nom, et la quatrième « Titulaire en
  éq. 3 » ; une fois cochée, une phrase la nomme en tête de la feuille
  (`agrPickNote`, `agrTitularityWarning`). Un fait, jamais un refus : la
  quatrième est permise, elle déplace la titularité.

### Competitions and player categories (#482)
- **A competition is global; a division belongs to one.** Never team →
  competition: a team already declares a division, and a championship is what a
  set of divisions is. `competitionOfDivision` is the only way to ask which
  competition a team plays in.
- **`Competition.categories` empty means EVERY category**, not none. It is what
  makes the senior championship expressible and an unconfigured competition
  harmless — read it through `categoryAdmitted`, never as a bare `.includes`.
- **A division may narrow its competition; the more specific wins.**
  `Division.categories` absent = inherit, `[]` = every category — three states,
  which is why the column is nullable and is read with an explicit null check
  (`jsonParseCategories(null)` is `[]`, i.e. "everyone", not "inherit"). Never
  read `competition.categories` for a team: `competitionOfDivision` returns the
  competition already narrowed, keeping its id so a club's group (#604) still
  hangs off the championship.
- The per-licensee overrides and the lock described in older issues are gone
  since #604 — see *Réserver une compétition à un groupe*.
- The FFTT `<cat>` code is stored **verbatim** and normalised on read
  (`src/lib/playerCategories.ts`): youth suffixes drop (`B2` → `B`), veteran
  bands stay apart (`V50` ≠ `V60`).
- **A category belongs to a season, not to the licensee** (0050): keyed
  `(season_id, player_id)`, exactly as points are keyed `(phase_id, player_id)`
  — one grain up, because nobody changes category at a phase boundary. One
  field on `users` would have let each August's import overwrite the value that
  decided last season's eligibility. `User.category` no longer exists; screens
  resolve through `src/lib/seasonCategories.ts`, and everything unqualified
  means the **active** season (`activeSeasonId`), since eligibility is a
  question about now.
- Clearing the field **deletes the row**. "We do not know" is the absence of a
  category, not an empty one — an empty string would read as a code we simply
  do not recognise.

### FFTT sans GraphQL (#853)
- **FFTT a fermé son API GraphQL** (décembre 2026) : `POST /api/graphql` et
  `/api/organizations/all` répondent 401 « JWT Token not found ». Ce qui reste
  ouvert, sans jeton ni origine, en `access-control-allow-origin: *`, ce sont
  les points d'accès publics de malicence (`/api/public/smartping/…`) :
  organisations, compétitions, divisions, poules, rencontres, classement. Et
  dafunker, qu'on lisait déjà. `src/lib/ffttSmartping.ts` les lit, sans DOM ;
  les réponses réelles sont dans `__fixtures__/smartping.ts`.
- **La saison est l'en-tête `Current-Season`** (« 27 »), exposé au
  navigateur : smartping ne sert que la saison en cours, donc une autre saison
  n'a rien à importer plutôt que la liste de celle-ci sous un faux numéro.
- **Une organisation se type sur son identifiant** (F, Z, L, D →
  Federation, Zone, League, Committee) : smartping ne dit plus `@type`.
- **Une division porte sa phase dans son nom** (« GE 3 Phase 1 (Phase 1) »,
  « Phase 1 - Departementale 1 (Phase 1) », « Departementale 1 - Phase 2 ») :
  les deux phases arrivent ensemble, filtrées sur le « (Phase N) » final, et
  `divisionDisplayName` retire les trois formes. **Plus d'identifiant ni de
  parente** : l'ordre se lit sur le nom (`divisionLevelKey` — nationale,
  pré-nationale, régionale, pré-régionale, départementale, puis le numéro,
  « Elite » et « Super » d'abord), et les joueurs par rencontre aussi
  (`playersPerGameFor('GE 7')` = 3). Un ordre de départ : l'administrateur
  range sur Divisions, et rien ne le verrouille sans parente (#694).
- **Les équipes d'un club viennent de `xml_equipe` de dafunker**
  (`clubTeamsFromDafunker`) : l'id d'équipe, le numéro et la phase lus sur
  « RIXHEIM PPA (5) - Phase 1 », la division (`D1`) et la poule (`cx_poule`).
  Une coupe n'a pas de `cx_poule` et n'est pas importée ; une équipe engagée
  dans plusieurs divisions jeunes l'est une fois.
- **Chaque engagement nomme sa compétition** (`idepr` / `libepr`) : la revue
  des équipes se filtre par compétition, et s'ouvre sur le championnat par
  équipes quand le club y joue. Une division créée par cet import est rangée
  sous sa compétition (`competitionForContest`, comme l'import des divisions).
- **Une équipe ne se retrouve par son numéro que si elle n'a pas d'id FFTT** :
  les jeunes de Rixheim sont numérotés 1, 2, 3 dans la même phase que ses
  seniors. Lue par numéro, l'équipe jeunes 1 était « l'équipe 1, qui change de
  poule », et l'importer déplaçait l'équipe senior dans une poule jeunes.
  Elle est maintenant importée à côté (#855, ci-dessous) ; « Numéro déjà pris »
  ne reste que pour un second numéro 1 **du même championnat**.
- **Une division se lit en entier** : 45 poules en GE 7, plus dans un grand
  comité — la borne était à 40, et smartping les liste dans l'ordre du texte
  (Poule 1, 10, 11 … 9), donc ce sont les poules 5 à 9 qui manquaient.
  `parseSmartpingPools` les remet dans l'ordre des numéros.
- **Un id de poule smartping est un `cx_poule` dafunker** : les poules d'une
  division (import des groupes, et le dernier recours du calendrier) se
  listent sur smartping, puis chaque calendrier se lit sur dafunker avec cet
  id. Une poule sans calendrier publié reste la poule du groupe.
- Le serveur lit smartping pour la saison, les organisations, les
  compétitions et les divisions, là où il lisait GraphQL — le même hôte, qui
  lui répondait. Équipes, poules et calendriers restent lus par le navigateur
  (dafunker bloque Cloudflare). Si apiv2 se mettait à refuser Cloudflare, ces
  quatre lectures passeraient au navigateur comme les autres : les analyseurs
  sont déjà partagés.

### Une équipe par numéro et par championnat (#855)
- **Un club numérote ses équipes par championnat** : les jeunes de Rixheim
  sont 1, 2, 3 dans la même phase que ses seniors 1 à 8. « L'équipe 1 du club
  dans cette phase » ne nomme une équipe qu'avec sa compétition, lue par sa
  division (`teamCompetitionId`). `src/lib/teamCompetition.ts` est la règle,
  web, app et API.
- **Une compétition inconnue vaut n'importe laquelle** (`sameCompetition`,
  `pickByCompetition`) : une division créée à la main, ou par un import d'avant
  #853, n'en a pas, et la lire comme une autre fabriquerait un doublon de
  chaque équipe au réimport. Entre deux championnats connus, rien n'est
  deviné.
- **L'id d'une équipe ne change pas, et celui d'une nouvelle ne dépend que de
  ce qui existe** (`freeTeamId`) : `teamIdFor` (#282) tant qu'il est libre,
  sinon le même suivi de sa compétition (`team-06680011-27-1-1-<compétition>`).
  Seule la seconde équipe d'un numéro reçoit le suffixe ; les seniors, créées
  d'abord partout, gardent leurs ids. Aucune migration, et `/data` ne change
  pas de forme.
- **Partout où un numéro désignait une équipe**, la compétition est comparée :
  l'import des équipes (`clubTeamKeys`), le calendrier FFTT et le fichier
  (`makeTeamResolver`, la compétition de la division de la poule), le
  calendrier de l'AGR et la phase retour, les résultats FFTT (la poule
  d'abord), la création à la main (« Le club a déjà une équipe N dans ce
  championnat »), les phases d'une équipe (`teamPhaseEntries`, `divisions`),
  la phase retour à préparer, les prêts du planning de la phase et
  `playersCommittedElsewhere` — la journée 3 des jeunes est une autre date.
- **Le brûlage se compte par championnat** : une échelle par compétition,
  celle de l'effectif du joueur d'abord (`computeBrulage`), et
  `isPlayerEligibleForTeam` ne regarde que celle de l'équipe visée. Deux
  matchs en jeunes 1 ne brûlent personne pour l'équipe senior 2.
- **Le nom seul suffit tant qu'un club n'a qu'un championnat** : la liste des
  équipes (web et app) ajoute la compétition devant la division, et range par
  compétition puis par numéro (`teamCompetitionTag`,
  `compareTeamsByCompetition`), seulement quand le club en joue plusieurs.
- **Les apps jusqu'à 1.12.0 ne le savent pas** (une mise à jour OTA n'atteint
  que la même version) : elles mélangent jeunes et seniors dans le brûlage,
  les phases d'une équipe et les prêts, sans rien écrire de faux — elles ne
  créent pas d'équipe. La matrice des Journées et l'axe « journée » du
  balayage d'un match montrent toujours toutes les équipes du club de la
  phase.

### Licence non validée (#488)
- The club import already computed "Absents de la liste FFTT" and threw it away
  on close. It is now recorded per season in `player_season_licences`: **a row
  means the federation listed that licence**, nothing more.
- The absence of a row is **two different things** — not listed, or never
  imported — so nothing reads the table directly. `src/lib/seasonLicences.ts`
  answers per club, and only for a club holding at least one row for the season,
  which is what proves an import ran. Tagging a whole club because nobody
  pressed a button would be worse than saying nothing.
- Only the **club-wide** import writes it, and it **replaces** the club's set for
  that season. Looking a single licence up says nothing about the rest of the
  club and must not empty it.
- It is written when the listing is fetched, not when the fields are applied:
  who holds a licence is a fact about FFTT's answer, not about which checkboxes
  an admin ticked. **And again once the import has created or corrected
  members** (`listedMemberIds`): on the first write a new club has nobody to
  record, and everybody it had just imported read « Sans licence » (#852).
- It **never filters and never blocks** — an unvalidated licence is usually a
  renewal in flight. The tag rides next to the name, and the line-up names
  whoever is picked, on web and mobile alike.
- Warning **while composing is not enough**: nobody reopens the sheet to check,
  so the match screen itself carries it too, on the line-up already saved. That
  is the screen a captain lands on the morning of the match.
- It rides with the **name**, wherever a name is listed: the journées matrix and
  its "autres joueurs", a match's roster and its quick view, a team's squad, the
  player sheet — web and app alike. `unlicensedIds` is the one derivation; never
  re-answer it at a call site.
- In the **matrix** the marker goes on the licence line, not beside the name:
  that line is already about the licence, and the name column is the one column
  the matrix cannot afford to widen. The feuille de match is left alone — it
  mirrors FFTT's own sheet.
- **The mobile app reads both per-season tables** (#482's category, this one),
  which is the first time it has carried either; `withDefaults` fills them in
  for an offline cache written before they existed.
- **A competition is FFTT data, imported like everything else.** Smartping's
  `contests` listing (#853) names an organisation's championships;
  `/competitions` imports from that, and the manual add is the fallback for what
  FFTT does not run. Never make typing one in the primary path.
- **A competition is matched per season on the contest's id, then on its FFTT
  name** (#853, `competition_fftt_contests`, 0080). The id is exact within a
  season and the same in every organisation, but fresh every August (18368 vs
  15954 for the same championship), so it is recorded per season, never stored
  on the competition. A season not seen yet is matched on `fftt_contest_name` —
  one competition carrying it, and not already tied to another contest that
  season. `findCompetitionForContest` is the one place. The `identifier` ("1")
  that used to key it went with GraphQL; `fftt_contest_identifier` stays, read
  and written by nothing.
- **A rename is the admin's to recognise**: a contest matching nothing offers
  the competitions with no contest this season (`adoptable`), and choosing one
  (`adoptId`, `adoptCompetitionId`) files it there and moves its FFTT name to
  the new one. `fftt_contest_name` is kept apart from `display_name` so a
  rename on screen cannot break the match — **never backfill one from the
  other**, which is exactly what 0048 got wrong.
- **A request names a contest by its FFTT id**, picked out of the listing in
  JavaScript; without one, the men's team championship by its FFTT name
  (`FFTT_CHAMPIONSHIP_CONTEST_NAME`). Nothing from a request reaches FFTT but
  digits.
- **The divisions import knows its competition** and files its divisions itself.
  Re-importing fills a blank `competition_id`; it never overwrites a filing a
  general admin has made.
- It bites on what can be **added** — a team's roster picker, a line-up's
  "autres joueurs" — never on availabilities already given or line-ups already
  made. A competition edited after the fact must not empty a squad.
- That rule is what makes editing safe and also what makes it quiet, so the
  contradiction has to be **visible**: `src/lib/competitionAssignments.ts`
  answers "who does this competition already field?", the club's screen flags
  a ⚠ on any *ineligible* licensee an équipe still holds, and any step that
  leaves one out — reserving to a group, taking someone out of it — asks first. The wording states the fact, never a
  consequence — nothing is undone, so "sera retiré" would be a lie.
- A team belongs to a competition **through its division**, so the assignment
  scan reads `competitionOfDivision`, and it is computed once per competition,
  not once per cell.
- **There are four ways to field somebody, and all four ask**: the roster picker
  (`TeamsPage`), the match sheet (`MatchDayDetailPage`), the accueil's next-match
  sheet, and the **journées matrix** — whose compo dropdown offers no team the
  competition refuses, and whose "Autres joueurs du club" lists nobody no team
  could field. The bite is always on what can be *added*: a team its roster
  already holds stays on the list, and so does one a line-up already names.
- **`teamEligibility(teams, ctx)` is that rule, and the only copy of it.** A
  factory, not a bare function, because a team reaches its competition through
  its division and its group through its club, and every caller asks it of a
  whole club against every team. `admits` is the competition's verdict; `mayField` is what a picker
  offers, which is `admits` OR a roster that already holds them. Never rebuild
  the pair at a call site.
- **The mobile app asks the same question** (#498): the journées matrix, the
  captain's line-up sheet and the roster picker all go through
  `@shared/lib/competitionEligibility`, so the verdict cannot depend on which
  screen you are holding. `competitions` and `competitionGroups` ride in its
  `DataState`, and `withDefaults` empties them for a cache written before they
  existed — which restricts nobody, the right answer for a payload that never
  carried the tables.
- **`EligiblePlayer.category` is required, and may be undefined.** A licensee
  carries no category of their own, so it has to be resolved
  (`withSeasonCategory`, the active season) before the rule is called. When the
  field was optional a raw `User` satisfied the shape, every screen that forgot
  read "sans catégorie", and a competition naming its categories admitted nobody
  at all — silently, because the empty-list case (the senior championship) is
  the one that still worked. Never loosen it back.

### Réserver une compétition à un groupe (#604)
- **La règle : les catégories de la compétition ET le groupe du club**, s'il en
  a posé un — y compris sur une compétition sans restriction de catégorie.
  `playerEligibility(joueur, compétition, groupe?)` ; la catégorie est lue
  d'abord, de sorte qu'un membre du groupe hors catégorie se lit « Hors
  catégorie » : c'est pour cela que l'écran du club le grise.
- Elle a remplacé les dérogations licencié par licencié de #482 (`included` /
  `excluded`), que chaque arrivée, chaque changement de catégorie en août et
  chaque départ rendaient un peu plus fausses. Un groupe s'entretient une fois,
  pour tout ce à quoi le club s'en sert.
- **Un groupe ne peut que restreindre** : il ne fait jamais entrer une catégorie
  que la compétition refuse. Le « verrou » (`isCategoryLocked`) n'empêchait rien
  d'autre qu'un club élargisse une compétition ; il n'a plus d'objet, et sa
  colonne est tombée avec la table des dérogations (0059).
- **Trois déploiements, pas un** (#410). (1) Additif : `club_competition_groups`,
  `users.last_client_version` ; le code cesse de lire et d'écrire
  `club_competition_eligibility` et `is_category_locked`, qui restent en base.
  (2) Une fois (1) **déployé** : les supprimer — c'est 0059. (3) Une fois les
  vieilles apps parties : retirer les lignes de compatibilité ci-dessous.
- **0059 est un `DROP COLUMN`, jamais la reconstruction de 0038 / 0054.**
  `club_competition_groups` référence `competitions(id)` en `ON DELETE
  CASCADE`, et D1 applique les clés étrangères : supprimer `competitions` pour
  renommer une copie à sa place vide les liens de groupe de tous les clubs, en
  silence. Vrai pour toute table qu'une autre référence en cascade.
- **Les apps ≤ 1.5 n'ont pas été forcées à se mettre à jour.** Elles lisaient
  `competitionEligibilities`, où une ligne `excluded` l'emportait sur tout :
  `/data` a donc réexprimé le groupe en une ligne `excluded` par membre hors du
  groupe, le temps qu'elles disparaissent. Le champ n'est plus envoyé (étape 3) :
  une 1.5 encore installée filtre sur la catégorie seule, et proposerait des
  joueurs hors du groupe.
- **Un shim se retire sur qui il sert, pas sur un compte de versions.**
  `users.last_client_version` (l'en-tête `X-Client-Version` de #508, écrit au
  changement seulement) disait trois membres en 1.5 ; la question utile était
  lesquels composent, dans un club qui a posé un groupe — un joueur qui ne
  capitaine rien ne voit jamais un sélecteur. Plutôt que de bloquer d'abord,
  on a demandé aux concernés de mettre l'app à jour, retiré le shim, puis
  relevé `CLIENT_MIN_VERSION` à 1.6.0 une fois le dernier capitaine passé :
  le mur n'a plus arrêté personne qui composait. `last_seen_at`, lui, est aussi écrit par le web, qui n'envoie
  pas de version : une date récente à côté d'une vieille version peut venir
  d'un navigateur — ça surestime, ça ne cache personne.
- **Les liens sont de la portée des groupes** : `competitionGroups` ne va qu'au
  club de celui qui regarde, comme `memberGroups` (#602), dont ils désignent
  les ids. Supprimer un groupe lève la restriction — la confirmation le dit —,
  et supprimer un club ou une compétition emporte ses liens.
- **Plus d'écran Compétitions pour un club** : c'est une section de `/club`
  (après les Groupes parmi lesquels elle choisit), et `/competitions` redevient
  la seule configuration globale de l'administrateur général ; un membre de
  club qui y arrive est renvoyé vers `/club#competitions`. Plus de section
  Compétitions sur la fiche joueur non plus.
- **Le tableau range dans le groupe** : une compétition réservée à un groupe
  d'un seul membre, avec quarante licenciés déjà alignés, se règle en deux
  clics — « Les sélectionner » sur l'avertissement, puis « Ajouter au groupe ».
  Il liste ceux que la catégorie admet (c'est parmi eux qu'un groupe se
  compose) et, grisés sans case, les membres du groupe qu'elle refuse.
- **L'avertissement ne parle que des engagés hors du groupe**
  (`engagedOutsideGroup`) — ceux que le groupe peut régler, sur le web comme
  dans l'app. Un engagé que la catégorie refuse n'y figure pas : aucun groupe
  ne le ferait entrer, et le signaler demanderait au club l'impossible. Dans
  l'app, il ouvre la revue de ces seuls joueurs, une case chacun et « Tout
  sélectionner », comme le tableau du web.
- **Seules les compétitions que le club joue sont montrées**
  (`competitionsOfClub`) : une de ses équipes actives y est, ou il l'a réservée
  à un groupe — un choix fait n'est jamais caché. Les autres sont repliées.
  Chacune porte l'étiquette de sa fédération dès qu'il en existe deux
  (`competitionFederationTag`, web et app) : « Championnat du Bas-Rhin » ne dit
  pas AGR.
- **L'app a les mêmes sections** (Aperçu, Canaux, Administrateurs, Groupes,
  Compétitions) : empilées sur un téléphone, un rail et la section choisie sur
  une tablette, le choix dans la route (`?section=`). Pas la largeur d'un
  tableau : c'est la feuille du capitaine qui sert à ranger dans le groupe.
  Les canaux s'y modifient ; en ouvrir un demande d'abord, lien affiché, parce
  qu'on quitte l'app. Inviter un administrateur sans licence reste sur le web.

### Écrire sur un licencié (#558)
- **Le navigateur n'est pas une autorisation.** `POST /players`,
  `PATCH /players/:id` et les écritures par joueur ne demandaient qu'une
  session valide : `canEditPlayers` dans `PlayersPage` était seul à poser la
  question, et depuis #555 il y a deux clients. N'importe quel licencié
  connecté pouvait donc créer quelqu'un dans le club d'à côté, le renommer, le
  changer de club, ou lui poser les points et la catégorie qui décident de son
  éligibilité (#482).
- La règle est celle du jeu de licences de #488 : `managingViewer`, puis
  `administers` — administrateur général partout, administrateur de club chez
  lui, personne d'autre nulle part. `administers` en est la seule copie, et
  `AUTH_GUARD_DISABLED` y reste un administrateur général (#138).
- **Un `clubId` dans un patch est jugé deux fois** : déplacer un licencié écrit
  sur le club qu'il quitte *et* sur celui qu'il rejoint, donc les deux doivent
  être à l'appelant.
- **« Mon compte » est l'exception, et elle est bornée à quatre champs**
  (`OWN_PROFILE_FIELDS`) : e-mail, téléphone, date et lieu de naissance. Un
  membre qui pourrait patcher son propre `clubId` entrerait dans n'importe quel
  club, et son propre `status` le sortirait des archives. Tout ou rien : un
  patch qui glisse un numéro de licence à côté d'un téléphone ne pose pas la
  moitié permise.
- **Un identifiant inconnu n'est pas celui d'un autre club.** Le `DataContext`
  du web envoie ses écritures sans les attendre : le lot de points d'un import
  peut doubler le `POST /players` du licencié qu'il vient de créer. Exiger un
  membre connu supprimerait les points exactement des gens que l'import vient
  d'ajouter, et la ligne écrite à la place n'est lisible par rien tant que la
  création n'a pas atterri. `PATCH /players/:id` pose la question stricte parce
  qu'il le peut : un identifiant inconnu n'y modifie rien de toute façon.
- **Les lots sont tout ou rien**, à la différence du jeu de licences de #488
  qui écarte un intrus : celui-là est clavé sur un club par son URL et répond
  d'une question sur ce club, alors que ceux-ci nomment leurs joueurs un par
  un. Un import légitime n'en nomme jamais un d'ailleurs, donc ce refus n'est
  rien qu'un club rencontre — et un lot écrit à moitié serait la pire réponse à
  celui qui le ferait.

### Corriger les coordonnées d'un licencié (#600)
- **Le serveur savait refuser ; l'app ne savait pas demander.** `PATCH
  /players/:id` suit `administers` depuis #558, mais la fiche joueur de l'app
  était entièrement en lecture seule : un administrateur de club qui relevait
  un numéro faux dans le gymnase devait rentrer ouvrir le site. Lacune
  d'écran, pas de règle — il n'y a rien eu à ouvrir côté API.
- **E-mail et téléphone, et rien d'autre.** Ce sont les deux champs qu'un club
  saisit à la main : la FFTT n'en donne aucun, et l'import écrit tout le reste.
  Le nom, la licence, le club et le statut ne sont donc pas de ce formulaire —
  ils viennent de la fédération ou décident de l'éligibilité (#482), et les
  reprendre à la main déferait ce que l'import vient de poser.
- Et l'e-mail n'est pas un champ comme un autre : **c'est par lui qu'on entre**,
  le code de connexion y étant envoyé. Une adresse fausse est quelqu'un qui
  reste dehors — la même raison qui faisait reporter e-mail et téléphone avant
  de supprimer un doublon en #566.
- **Les coordonnées sont une section à elles**, et non deux lignes au milieu
  d'« Informations » : un « Modifier » à côté d'un titre doit dire exactement
  ce qu'il modifie, et la licence, la catégorie et les points qui les
  entouraient ne se modifient pas ici.
- **La section s'ouvre sur du vide pour qui peut l'écrire.** La conditionner à
  la présence des valeurs n'offrirait rien au licencié qui n'en a aucune —
  c'est-à-dire précisément celui qu'on vient en doter.
- **Un seul formulaire pour les deux écrans** (`components/ContactEditor.tsx`),
  parce que « Mon compte » en portait déjà un sur ces champs-là. Deux copies
  sur ces deux écrans-là est exactement ce que #503 a eu à défaire pour les
  lignes d'affichage ; `fields` porte le seul écart, quatre champs contre deux.
- Le formulaire est **monté à l'ouverture, démonté à la fermeture** : c'est ce
  qui sème le brouillon sur le licencié affiché. Gardé monté et masqué, il se
  figerait sur le premier — et sur une tablette la fiche change de licencié
  sans que l'écran change.
- Vidé, un e-mail ou un téléphone part comme la **chaîne vide** (l'API en fait
  un NULL) là où une date de naissance part comme `undefined`. La différence
  tient à la colonne, pas à l'écran, donc elle est dans `patchOf` et pas chez
  l'appelant.
- `canManageClub` pose la question côté app, comme `administers` côté serveur.
  Un coéquipier qui lit la fiche voit les coordonnées et pas le déclencheur —
  **la lecture n'a pas bougé**.

### Plusieurs profils derrière une adresse (#640)
- **Une adresse peut ouvrir plusieurs profils** : un parent et son enfant
  licenciés, une seule adresse — celle du parent. `users.email` était `UNIQUE`,
  donc l'un des deux restait dehors, le code arrivant par e-mail. Pour en
  rattacher un, rien de nouveau : un administrateur saisit l'adresse du parent
  sur la fiche de l'enfant (#600).
- **0060 renomme la colonne, elle ne reconstruit pas `users`.** La contrainte
  fait partie de la définition de la colonne, et sept tables référencent
  `users(id)` en `ON DELETE CASCADE` : un `DROP TABLE users` les viderait toutes
  en silence (le piège de 0036 et de #604). La colonne contrainte devient
  `email_pre_0060`, vidée et laissée là — SQLite ne supprime pas une colonne
  `UNIQUE` —, et une colonne `email` simple prend son nom. Tout le code dit
  déjà `email` : c'est ce qui en fait **un seul déploiement**, l'ancien worker
  lisant la nouvelle colonne avec les mêmes valeurs entre la migration et la
  bascule (#410).
- **Une session reste à un membre.** Toutes les règles de l'API
  (`administers`, `mayAnswerFor`, `mayManageTeam`…) sont des questions sur
  *un* membre. Se connecter ouvre **le profil vu le plus récemment**
  (`last_seen_at`), décidé côté serveur pour valoir d'un appareil à l'autre.
- **Changer de profil, c'est se reconnecter** (`POST /auth/switch`) : une
  session neuve pour la cible, l'ancienne révoquée, et la portée est relue *au
  moment du changement* — un enfant à qui l'on donne sa propre adresse sort de
  la portée du parent aussitôt, sauf délégation. Inconnu ou hors de portée : le
  même 403. Une adresse vide ne partage rien. Depuis #655, la portée est
  `reaches` : la personne, ses délégations, et l'adresse partagée en
  transition.
- **Ce n'est pas une déconnexion** : rien n'est vidé. Le cache refuse déjà
  l'entrée d'un autre membre (#387, #509) et le premier fetch réécrit ;
  `pp-club-user` est réécrit, sinon un démarrage sans réseau rouvrirait
  l'ancien profil. **Hors ligne, pas de changement** : il faut le serveur pour
  émettre une session, et `profiles` reste vide tant qu'il n'a pas répondu.
- `/auth/me` et chaque réponse de connexion portent `profiles` — le membre
  connecté compris, clubs nommés. Le sélecteur (`profileSections`, #749)
  sépare les clubs de la personne des profils qu'on lui a délégués ; il
  n'apparaît **qu'avec un autre profil à proposer**
  (`hasOtherProfiles`) : le menu du compte de l'en-tête et Mon compte, sur
  le web comme dans l'app.
- **L'avatar de l'en-tête ouvre le menu du compte** (`AccountMenu`, #720 dans
  l'app, #722 sur le web — l'avatar et le nom sur ordinateur, l'avatar seul à
  côté du bouton de menu sur un téléphone), accroché sous lui : nom, club et rôle du profil ouvert,
  « Mon compte », puis les profils — un toucher en change (leur forme : #749,
  ci-dessous).
  Changer de profil était tout en bas de Compte, à deux écrans de l'endroit
  où un parent ouvre les matchs de son enfant. Les lignes sont
  `ProfileChoices` dans l'app, `ProfileList` sur le web — partagées avec
  « Changer de profil » de Compte, qui reste. Dans l'app, le menu est un
  `Modal` (#625) : il tourne avec le téléphone. Sur un téléphone, le web
  l'étend sur la largeur de l'écran, 16 px en retrait : accroché à l'avatar,
  il sortait par la gauche. Après un changement, on revient à l'accueil : l'écran d'avant était
  celui de l'autre profil, peut-être un écran d'administration.
- **Un appareil sonne pour tous les profils de son adresse**, dérivé à l'envoi
  (`tokensByUser`) et non écrit une ligne par profil : `push_tokens` reste clé
  sur le jeton, donc un téléphone repris par quelqu'un d'autre passe encore en
  entier (#495), et un enfant doté de sa propre adresse quitte le téléphone du
  parent sur-le-champ. **Chaque profil garde ses interrupteurs** : ceux de
  l'enfant décident si ses matchs sonnent.
- **Sur un appareil partagé, la notification dit pour qui** (`addressedTo`) :
  « Sacha, ta dispo ? » pour la demande de dispo — le corps nomme déjà l'équipe
  —, « Sacha · … » pour le reste. Un appareil à un seul profil lit exactement
  ce qu'il lisait. Le destinataire part toujours dans `data.userId`.
- **Un toucher ouvre le bon profil** : l'app bascule sur le destinataire avant
  d'ouvrir le match, mais seulement vers un profil que le serveur a nommé —
  jamais sur la seule foi d'une charge utile. Une réponse n'est traitée qu'une
  fois : elle arrive deux fois (écouteur, puis
  `getLastNotificationResponseAsync`), et la seconde ramènerait le profil
  quitté depuis.
- **L'alerte capitaine épargne le foyer de l'auteur** : un parent capitaine
  qui change la réponse de son enfant depuis le profil de l'enfant serait
  prévenu de son propre geste, sur le téléphone qu'il tient.
- ~~Inviter un administrateur sous une adresse déjà prise est permis~~ —
  **plus depuis #655 (4 bis) : une adresse, une personne.** Même adresse et
  même nom, c'est la même personne — `email_taken`, à désigner plutôt qu'à
  inviter ; même adresse et un autre nom, l'adresse est à quelqu'un d'autre —
  `address_taken`, qui dit à qui.
- Les fixtures (`src/mock/data.ts`) et `seed.sql` portent une adresse
  partagée : Fabrice et Bastien Dangelser. Sans backend
  (`npm run dev`, E2E), le sélecteur lit les profils dans la liste du
  sélecteur de connexion, et changer revient à sélectionner l'autre.

### Le club se lit sur l'avatar, un profil géré se voit (#749)
- **Les profils d'une personne ne diffèrent que par leur club** : même nom,
  même photo. Les grouper sous un intitulé de club, chaque ligne nommant la
  personne, faisait lire « Nathan Thomas » deux fois et cachait la seule
  différence dans un petit titre gris — et le profil de Chloé, délégué à
  Nathan, s'y présentait comme un de ses clubs.
- **Deux listes plates** (`profileSections`) : « Mes clubs », où une ligne
  **est** le club — logo, nom, rôle ; puis « Profils que vous gérez », où une
  ligne est l'autre personne — sa photo, badge de son club, son nom, club ·
  rôle. Absente sans délégation. **Le profil ouvert est listé et coché** : la
  liste se lit comme un choix déjà fait, pas comme « ailleurs ». Mêmes lignes
  dans le menu de l'en-tête et dans Compte (`ProfileList` / `ProfileChoices`).
- **Le club est en coin de l'avatar** (`ProfileAvatar`, `ProfileClubMark`,
  web et app) : on voit dans quel club on est sans rien ouvrir. Sur le web le
  nom du club est aussi sous le nom. Une pastille de club à côté du titre a
  été essayée et écartée : trop serrée sur un téléphone.
- **Le nom du club porte ses fédérations** (#767) : une étiquette « FFTT »,
  « AGR » à côté, dans le titre d'une ligne de « Mes clubs » et dans le
  sous-titre d'un profil géré — `profileFederations`, lu sur les
  affiliations du club, web et app. Rien tant qu'il n'existe qu'une
  fédération, ni pour l'administration générale.
- **Un club sans logo prend l'initiale de sa ville** (`clubInitial`) — « L »
  pour ASL Landser, pas le « A » de tous les ASL. L'administration générale
  est un écusson, pas un club.
- **Le serveur dit à qui est chaque profil** : `managed` (une autre personne,
  atteinte par délégation) et `signedIn` (celui de la connexion, #702). Le
  client ne peut pas le déduire — un nom ni une adresse ne sont une personne
  (#655). Lus depuis qui s'est connecté, comme le reste de `reaches` : Nathan
  sur le profil de Chloé voit toujours le sien comme le sien.
- **Sur un profil géré, un bandeau sous l'en-tête** (`ManagedProfileBanner`,
  `managedSession`) : « Vous gérez le profil de Chloé Bernard », et
  « Revenir à mon profil » vers le profil de la connexion — sur chaque écran,
  parce qu'un parent qui répond pour son enfant doit le savoir partout, pas
  seulement en ouvrant le menu. L'avatar y est cerclé de rouge. Rien sur ses
  propres profils : le badge suffit.
- Sans backend (`npm run dev`, E2E), les profils du sélecteur de connexion
  sont marqués d'après le nom : la paire Dangelser est deux personnes.

### Une photo est à celui qu'elle montre (#571)
- `PUT` et `DELETE /users/:id/avatar` ne regardaient pas l'appelant : n'importe
  quel licencié connecté remplaçait ou effaçait la photo de n'importe qui, dans
  n'importe quel club — une image affichée à côté d'un nom, partout où l'une ou
  l'autre app imprime un membre.
- La règle est la plus étroite de l'API, et étroite exprès : **soi-même, et
  personne d'autre**. Ni le capitaine, ni l'administrateur du club, ni
  l'administrateur général. Les deux seuls appelants sont « Mon compte »
  (`ComptePage`, `compte.tsx`) et tous deux résolvent la ligne par
  `p.id === user.id`, donc aucune écriture légitime n'y perd rien.
- Qu'un administrateur puisse retirer une image inconvenante est une **décision
  à prendre**, pas une conséquence de la règle — et `administers` dit déjà
  comment l'écrire le jour où on la prend.
- **« Soi-même », c'est la personne** (#741) : une photo est celle de la
  personne (#655), pas d'un profil de club. `user_avatars` reste clé sur le
  profil, mais se lit et s'écrit par la personne (`samePerson`) : un profil
  montre la photo la plus récente de ses profils, en mettre une retire celles
  des autres (dans le même batch), en retirer une les retire toutes, et
  n'importe lequel des profils de la personne peut le faire
  (`mayChangePhoto`) — un délégué qui agit comme elle en tient un. Même URL,
  par profil : aucune version de l'app. `/data` porte `avatarUpdatedAt` sur
  `users` aussi, pour qu'un profil qui ne joue pas — l'administration
  générale rattachée à la personne — montre la photo dans l'en-tête. Une
  fusion de deux personnes garde la photo de celle qui reste. 0077 n'a gardé
  qu'une photo par personne, la plus récente.
- **La lecture reste publique**, et c'est le piège à ne pas refermer par
  mégarde : un `<img>` ne porte pas d'en-tête `Authorization`, donc `GET` est
  hors `needsSession` (#320) et une erreur ici ferait disparaître tous les
  avatars en silence au lieu d'échouer bruyamment. `authGuard.ts` disait
  « Writes still require a session » : vrai, et insuffisant — une session, oui,
  mais celle de n'importe qui.

### Ce qu'un club possède, et ce que deux clubs partagent (#577)
- Vingt routes de plus ne regardaient pas l'appelant : la fiche d'un club, ses
  adresses, ses canaux, son logo, ses équipes, son calendrier. N'importe quel
  licencié connecté renommait le club d'à côté ou lui supprimait une équipe.
- Ce qu'**un** club possède suit `administers` (#558), et le `clubId` vient de
  trois endroits selon la route : de l'URL (`/clubs/:clubId/…`), du **corps**
  (`POST /teams`, `POST /teams/import` — jugé sans lecture préalable, comme
  `POST /players`), ou de la **ligne visée** (`DELETE /teams/:id`,
  `/teams/batch`).
- **Ce que deux clubs partagent est jugé par `administersAny` : l'un OU
  l'autre.** Un créneau négocié (#294) concerne les deux équipes, et les écrans
  ont toujours laissé l'une comme l'autre le poser —
  `gameEditOpponentOptions` le suppose déjà. Nommer le club recevant seul était
  défendable et n'est pas ce que fait l'app ; le choix se voit dans le
  comportement, donc il est énoncé ici plutôt que laissé au code.
- **Une poule que personne n'a rejointe n'admet qu'un administrateur général** —
  `administersAny([])` est faux pour tout le monde d'autre. C'est là que
  commence l'import d'une division neuve, et c'est cohérent avec #576.
- **Repointer une rencontre et déplacer une journée se jugent aux deux bouts** :
  les côtés qu'on quitte et ceux qu'on rejoint, exactement la règle du `clubId`
  d'un patch en #558.
- **`POST /games/import` exige *chaque* poule**, pas l'une d'elles : la passe
  écrit les deux côtés de chaque rencontre qu'elle crée, et `removeObsolete`
  peut supprimer un calendrier entier.
- **`POST /schedule-documents/import` porte deux règles dans une route.** Un
  document classé dans une poule existante regarde les clubs de cette poule ;
  un document qui *créerait* une division ou une poule (`divisionId` ou
  `groupId` nul) bâtit le squelette de la compétition, donc #576 s'applique. La
  même requête peut contenir les deux, d'où la décision par `schedule` et non
  par requête.
- Les clubs d'une poule se lisent sur `teams.group_id` et non sur
  `groups.team_ids` : ici la question est « mon club aligne-t-il une équipe
  ici ? », à laquelle l'équipe répond d'elle-même. `groups.team_ids` reste la
  *composition* que les imports élaguent (#422) — deux questions voisines, deux
  sources.

### Ce qu'aucun club ne possède (#570, #576)
- `DELETE` sur `/clubs/:id`, `/seasons/:id`, `/phases/:id`, `/divisions/:id`,
  `/groups/:id` et `/groups/:id/games` ne demandait qu'une session valide. Le
  premier efface le club, ses adresses, ses canaux et son logo **dans un seul
  batch** : n'importe quel licencié connecté supprimait n'importe quel club.
- La règle est la moitié la plus simple de #558 : **administrateur général, et
  personne d'autre** — une saison, une phase, une division, le calendrier d'une
  poule et l'existence d'un club ne sont la propriété d'aucun club. Un
  administrateur de club n'y touche pas davantage qu'un joueur.
- **`isGeneralAdmin` est posé comme sa propre question**, jamais comme
  `administers(viewer, undefined)`, qui rend aujourd'hui la même réponse : ce
  qu'on demande est « est-ce un administrateur général ? » et non « n'administre-
  t-il aucun club en particulier ? », et les deux divergeraient au premier cas
  nouveau qu'apprendrait `administers`.
- Il existait déjà, pour les compétitions (#482) et la file d'onboarding (#474),
  mais **déclaré au milieu des routes d'onboarding** — assez loin de ses
  appelants pour que le commentaire de #482 doive expliquer où le trouver. Il
  remonte auprès de `managingViewer` et `administers`, dont il est le voisin.
- **Ce qui compte autant que le 403, c'est que rien n'atteigne le batch.** Ces
  routes suppriment en un `db.batch` : un garde qui refuserait après avoir
  écrit serait indiscernable du dehors, d'où un test par route qui vérifie
  qu'aucun `DELETE` n'est parti.
- **Les créations et modifications ont suivi** (#576) : quatorze routes de plus
  — saisons, phases, divisions, poules, `POST /clubs`, et les imports qui
  bâtissent cette structure — toutes du même appel d'une ligne. Le squelette de
  la compétition se démonte et se monte sous la même règle, ce qui est la seule
  façon dont elle reste lisible.
- **`/teams/import`, `/games/import` et `/schedule-documents/import` ne sont pas
  de cette famille** : ils sont clavés sur un club et suivent `administers`
  (#577). Les `/fftt/*-preview` non plus — elles ne font que lire la base pour
  annoter ce que le navigateur a récupéré.
- Un test qui admet un administrateur général sur une route qui appelle la FFTT
  **stube `fetch`** : sans cela la suite compose un vrai serveur fédéral, ce qui
  se voyait à un cas passé de 19 à 331 ms.

### Répondre, composer, diriger une équipe (#569)
- **La règle existait ; elle n'était nulle part.** Dispos, compositions et
  `PATCH /teams/:id` ne demandaient qu'une session valide : n'importe quel
  licencié connecté répondait à la place de n'importe qui, sur la rencontre de
  n'importe quel club, composait l'équipe d'en face, ou déplaçait une équipe de
  club. Le rôle, lui, était vérifié **quatre fois** côté client —
  `useMatchDayEditing`, une seconde copie inline dans `MatchDaysPage`,
  `mobile/utils/roles.ts` — et zéro fois côté serveur.
- `src/lib/teamAuthority.ts` est la seule copie, partagée par le web
  (`@/lib/...`), l'app (`@shared/lib/...`) et l'API, comme
  `competitionEligibility` depuis #498.
- **Deux questions, pas une** (#462) : `mayManageTeam` — qui dirige une équipe,
  donc son effectif, son capitaine, son lien WhatsApp *et* sa composition — et
  `mayAnswerFor` — qui parle pour un licencié. Elles se ressemblent et diffèrent
  là où ça compte : un administrateur général compose n'importe quelle équipe
  **mais ne répond pour personne**, une disponibilité étant une déclaration
  personnelle. Le `canEditGameSelection` du web omettait l'administrateur
  général et le `canManageTeam` de l'app l'admettait ; c'est la seconde qui est
  l'intention écrite, et qui l'emporte.
- **Le club du licencié est le seul conjoint ajouté**, et non déplacé. Les
  écrans n'avaient jamais eu à l'énoncer — ils ne listent que les licenciés du
  club — mais sur le serveur le site d'appel ne contraint plus rien : sans lui,
  un administrateur de club répondait pour les joueurs d'en face sur ses
  propres rencontres. L'effectif, lui, n'est pas la question : « Autres joueurs
  du club » est exactement quelqu'un qu'aucune équipe ne porte encore.
- **Une dispo ne nomme pas d'équipe** — ni le web ni l'app n'en envoient — donc
  la question est posée **des deux côtés de la rencontre**
  (`mayAnswerOnFixture`), et non résolue d'abord. Résoudre « l'équipe » par
  l'effectif, comme le fait la notification de #495, serait faux ici : le
  licencié peut n'être sur aucun des deux.
- **`overriddenBy` se dérive, ne se croit pas.** C'est une affirmation que
  l'appelant fait sur lui-même, et c'est elle qui fait dire à l'écran « répondu
  par le capitaine ». Les écrans la calculent encore pour l'étiquette ; l'API
  la recalcule et écrit la sienne. Le corps de la requête n'est honoré que sous
  `AUTH_GUARD_DISABLED`, où il n'y a personne de qui la dériver.
- **Le capitaine dirige, l'administrateur situe.** `TEAM_STRUCTURAL_FIELDS`
  (`clubId`, `phaseId`, `number`, `groupId`, `isArchived`) demande
  `administers` en plus : un capitaine tient son équipe, il ne décide pas de sa
  poule ni de son numéro. Et `clubId` est jugé aux deux bouts, pour la raison
  de #558.
- **La matrice n'écrit plus que les compos de son club.**
  `setPlayerSelectedForMatchDay` envoyait les deux côtés de chaque rencontre de
  la journée : la ligne de l'adversaire partait inchangée — un no-op, mais une
  écriture sur la composition d'un autre club, que l'API refuse désormais et
  qui aurait emporté tout le lot. Un joueur ne peut de toute façon être aligné
  que dans les équipes de son propre club.
- **`AUTH_GUARD_DISABLED` veut dire « ne pas demander »**, et surtout pas
  « administrateur général » comme dans `managingViewer` : un administrateur
  général ne répond pour personne, donc le même raccourci rendrait toute
  saisie de disponibilité impossible en local — exactement ce que l'échappatoire
  de #138 existe pour éviter.

### Aligner un joueur qui a répondu « Non » (#816)
- **Permis, jamais en silence.** Un joueur a pu dire oui par un autre canal
  (message, à la table) : la composition l'accepte, mais rien ne doit plus
  afficher « Compo 4/4 » en vert pour une composition qui compte un « Non ».
  `declinedPicks` (`src/lib/declinedPicks.ts`) est la seule dérivation, web et
  app ; seul « Non » compte — « Peut-être » et l'absence de réponse ne sont pas
  un refus.
- **En l'alignant, la question** : « Sa présence a-t-elle été confirmée
  depuis ? » — « Présence confirmée » passe sa réponse à « Oui », « Laisser
  « Non » » non ; **dans les deux cas il est aligné**. Posée à qui peut
  répondre pour lui (`mayAnswerFor`, donc jamais l'administrateur général), et
  jamais à lui-même : sa propre réponse se change sur sa ligne. Les autres
  voient l'avertissement sans question.
- **La confirmation s'écrit avec la composition** : gardée dans la feuille,
  envoyée à « Enregistrer » (en dérogation, comme toute réponse donnée pour
  quelqu'un, #569), perdue à « Annuler ». L'avertissement en tête de la feuille
  offre aussi « Présence confirmée » pour un joueur déjà aligné.
- **Partout où l'on aligne** : la feuille de composition (écran du match,
  accueil, web et app), et la matrice des Journées — web et tablette — où le
  choix de l'équipe pose la même question.
- **Sur l'écran du match web, pas de bandeau** : la pastille « Compo » passe à
  l'ambre et porte « · ⚠ 1 « Non » », et la ligne du joueur dit « ⚠
  Sélectionné », à côté du OUI qui confirme. Le bandeau de licence (#488)
  prend déjà la seule ligne qu'un téléphone laisse avant que « Composer
  l'équipe » ne sorte de l'écran (`journees-mobile.spec.ts`), et un second l'en
  sortait. Dans l'app, qui défile de toute façon, une carte le dit en phrase.

### Groupes de membres (#602)
- **« Groupe » est déjà pris** : dans le code, `groups` / `Group` sont les
  poules d'une division. Les groupes d'un club sont donc `member_groups` /
  `MemberGroup` partout — table, type, `DataState.memberGroups`. L'interface
  dit « Groupes », les poules y restant des « Poules ».
- Un groupe appartient à **un club et à aucune saison** : le Bureau de
  septembre est encore le Bureau en janvier, et un groupe à recréer chaque
  août est un groupe qu'on cesse d'entretenir.
- **L'appartenance porte sur le membre, pas sur la licence** : un président de
  Bureau peut n'en avoir aucune. Les écrans proposent donc tous les membres du
  club (`users`), non licenciés compris ; la liste Joueurs, qui est une liste
  de joueurs, ne les montre simplement pas.
- **Lire est à tout le club, écrire à ses administrateurs.** Les cinq routes
  `/clubs/:clubId/member-groups…` suivent `administers` (#558), et chaque
  requête est **épinglée au club de l'URL** : un groupe ou un membre d'un
  autre club n'y est pas trouvé, plutôt qu'écrit par l'URL de quelqu'un
  d'autre.
- **`GET /api/data` ne porte que les groupes du club de celui qui regarde**
  (tous pour un administrateur général) — à la différence de presque tout le
  reste de ce payload. C'est la façon dont un club range ses propres gens, pas
  de la vie sportive que chaque club lit sur les autres.
- **Deux remplacements, jamais des bascules** : les membres d'un groupe (depuis
  le club) et les groupes d'un membre (depuis sa fiche). Deux administrateurs
  qui cochent en même temps finissent sur la liste de l'un d'eux, pas sur un
  mélange. Le second ne touche **que les groupes de ce club**.
- Et donc **un remplacement ne doit rien perdre de ce qu'il n'a pas montré** :
  `ChecklistDialog` (web) et `ChecklistSheet` / `MemberGroupEditor` (app)
  gardent ce qui était coché sans être proposé — un archivé, un membre que
  l'écran ne liste pas. Une case que personne n'a vue n'est pas une case que
  quelqu'un a décochée.
- **Créer et renommer sont attendus**, sur le web comme dans l'app : le seul
  refus qui compte — un nom que le club utilise déjà, casse et espaces
  ignorés (`groupNameTaken`) — appartient à l'API (409 `name_taken`, plus un
  index unique `COLLATE NOCASE` pour la course). Supprimer et ranger restent
  optimistes.
- **Changer de club fait quitter les groupes de l'ancien** — dans `PATCH
  /players/:id` comme dans le `DataContext` du web.
- **Le filtre vit dans l'URL** (`?groupes=a,b&mode=tous`, et les paramètres de
  route dans l'app) : un groupe, sur la page du club ou sur une fiche, mène à
  la liste déjà filtrée, et le retour ramène à la même liste.
  `memberGroupFilter` est la seule dérivation : **rien de choisi garde tout le
  monde**, dans les deux modes — « tous » de rien serait vrai, « au moins un »
  de rien faux, et la liste se viderait au dernier choix levé. Un identifiant
  choisi qui n'existe plus est ignoré plutôt que de vider la liste en ET pour
  une raison invisible.
- Les deux modes se disent comme une phrase sur le membre — « Au moins un
  groupe » / « Tous les groupes » — et non ET / OU, **en interrupteur** comme
  « Joueurs actifs uniquement » : éteint, « au moins un » ; allumé, « tous » ;
  et le libellé dit celui qui est en vigueur. Il n'apparaît qu'à la deuxième
  pastille, avant quoi les deux réponses sont les mêmes.
- **Les contrôles de la liste Joueurs sont dans le même ordre partout** — web
  bureau, web téléphone, app téléphone, app tablette : la recherche
  (`PLAYER_SEARCH_LABEL`, le libellé du capitaine), les pastilles de groupes
  (qui passent à la ligne, jamais coupées au bord), les deux interrupteurs,
  puis le compte « N joueurs », **toujours** affiché : c'est ainsi qu'on lit
  ce que les contrôles au-dessus ont fait, et une ligne qui va et vient
  déplace la liste sous le pouce.
- **Deux lignes de pastilles au plus**, le reste replié en « +N » qui ouvre
  tous les groupes dans la feuille du capitaine (« Appliquer », recherche
  « Rechercher un groupe »). `inlineGroupChips` en décide avec un budget de
  caractères, et non une mesure de mise en page : une mesure par plateforme
  donnerait deux réponses, l'arithmétique une seule. C'est un **préfixe de
  l'alphabet**, pas un remplissage — un groupe court après un long qui ne tient
  pas resterait sinon affiché avec un trou avant lui. Et **les groupes choisis
  passent d'abord** : ils ont toujours leur pastille — la rangée est aussi ce
  qui dit sur quoi la liste est filtrée, et un filtre caché derrière « +3 »
  serait invisible —, et les autres se partagent la place qu'ils laissent.
  Choisir un groupe replié ne fait donc pas passer la rangée à trois lignes :
  il en repousse d'autres derrière « +N ». Elle ne grandit que si les groupes
  choisis, à eux seuls, débordent — et ne montre alors qu'eux.
- **« Effacer » est à côté du compte**, pas parmi les pastilles : il porte sur
  ce que la liste montre, et dans la rangée il prenait une ligne à lui dès
  qu'un nom long remplissait la précédente. La rangée ne contient que des
  groupes et « +N ».
- **On choisit des membres comme un capitaine compose son équipe**, et avec
  les mêmes pièces, pas un sosie : `SelectionPanel` / `SelectionRow` sur le
  web, `Selection.tsx` dans l'app (rond qui se remplit de rouge, recherche
  au-delà de `PLAYER_SEARCH_THRESHOLD`, titre qui compte, « Annuler /
  Enregistrer » côte à côte en bas). `SelectionSheet` et
  `CaptainSelectionSheet` en sont bâtis ; `ChecklistDialog` et
  `ChecklistSheet` aussi, et l'éditeur de groupe n'est que ce dernier avec le
  nom du groupe en tête. Créer, renommer et remplir un groupe se font donc
  dans **une seule** feuille, sur les deux plateformes : un groupe se crée avec
  ses gens. **Supprimer n'en est pas** : c'est une action sur la ligne du
  groupe (le « … » du web, la corbeille de l'app), jamais dans l'éditeur — on
  supprime un groupe, on ne le fait pas en le remplissant. La recherche passe par `matchesSearch`, la règle même du
  capitaine, étendue à un libellé quelconque.
- **Un groupe ouvert depuis l'app doit avoir un retour, qui dit où il mène.**
  Pousser `/joueurs` changeait d'onglet, et un onglet est une racine : la
  liste filtrée s'affichait sans chevron. Depuis l'onglet Club, un groupe
  s'ouvre donc sur `/club/membres`, poussé sur la pile du Club (l'en-tête dit
  « Club », l'onglet Club reste allumé) ; depuis une fiche poussée, sur
  `(detail)/membres`, poussé sur la même pile que la fiche. C'est chaque fois
  l'écran des Joueurs lui-même, pas une copie. Seule exception : la fiche en
  volet, à côté de la liste, qui filtre la liste **en place** (`setParams`) et
  n'a rien à défaire.

### Entraînements collectifs (#608)
- **Deux calendriers, une table.** Un entraînement *libre* est un créneau —
  « tous les mardis à 20 h » — qui tient toute la saison sauf ses exceptions ;
  un entraînement *dirigé* suit le planning d'un encadrant, une date à la
  fois. Les deux sont une ligne `trainings` (la série : club, horaire, lieu,
  pour qui) ; ce qui diffère, c'est d'où viennent les dates.
- **`training_sessions` est une ligne par date dont on a dit quelque chose.**
  Pour une série dirigée, la ligne EST la séance : pas de ligne, pas de
  séance. Pour un créneau libre, c'est une exception — le mardi où le gymnase
  est fermé — et les autres mardis n'en ont aucune. Un créneau n'est jamais
  matérialisé en quarante lignes : il se déroule à la lecture.
- `trainingOccurrences` (`src/lib/trainings.ts`) est la seule dérivation des
  dates, partagée par le web, l'app et le balayage. Une exception pour un jour
  que le créneau n'a pas est ignorée : elle n'est l'exception de rien.
- **Annulée n'est pas supprimée.** Une séance annulée reste affichée, avec son
  motif, parce que les membres doivent voir qu'elle l'est — et le balayage la
  lit pour prévenir ceux qui comptaient dessus. Supprimer, c'est pour une date
  saisie par erreur. Une exception qui ne dit plus rien (rétablie, sans note)
  est supprimée plutôt que gardée vide.
- **Annuler et retirer sont deux gestes**, offerts ensemble sous le « … »
  d'une séance dirigée, sur le web comme dans l'app. *Annuler* : la séance
  n'a pas lieu — elle reste listée, barrée, avec son motif, et ceux qui
  comptaient dessus sont prévenus. *Retirer cette date* : elle n'aurait jamais
  dû exister — la ligne disparaît, les réponses avec elle, et personne n'est
  prévenu. Un créneau libre n'a que le premier : ses mardis ne sont pas des
  lignes qu'on aurait pu saisir par erreur. La confirmation du retrait dit
  « Garder », jamais « Annuler », qui s'y lirait comme l'autre geste.
- **Le type ne change jamais après la création** : les lignes d'une série
  dirigée sont ses séances, celles d'un créneau ses exceptions, et basculer
  transformerait l'un en l'autre sans un mot.
- **Qui est attendu, ce sont les groupes (#602).** Aucun groupe veut dire *tout
  le club* — comme une liste de catégories vide (#482) — et « tout le club »
  veut dire ses licenciés actifs : lu littéralement, il sonnerait le trésorier
  pour un mardi. Un groupe, lui, compte tous ses membres, licenciés ou non.
- **Seules les séances dirigées demandent une réponse.** Un créneau libre est
  là où viennent les habitués ; le leur demander chaque semaine apprendrait au
  club à couper l'app. « Sans réponse » est l'absence de ligne, comme pour un
  match, et le décompte ne porte que sur les attendus.
- Écrire le calendrier suit `administers`, le club lu dans l'URL et chaque
  requête épinglée à lui, comme les groupes. Répondre suit le membre : lui-même,
  ou qui administre son club — l'encadrant, pour le licencié qui l'a dit à la
  porte. `GET /api/data` ne porte que les entraînements du club de celui qui
  regarde.
- **Dans l'app, Entraînements est un sixième onglet**, à côté de Club et non à
  sa place : Accueil · Club · Équipes · Journées · Entraînements · Joueurs,
  l'ordre du web. Le rail d'une tablette a la place ; sur un téléphone chaque
  onglet a ~65 pt à 390 pt, donc `TabBar` laisse un libellé rétrécir
  (`adjustsFontSizeToFit`, jusqu'à 80 %) plutôt que de couper
  « Entraînements » en « Entraînem… ». Un essai à cinq, Club rangé dans Mon
  compte, a été écarté : le club y devenait introuvable.
- **L'onglet est masqué, jamais désinscrit** (`tabBarItemStyle`, comme Compte),
  pour un club qui ne publie aucun entraînement — une destination toujours
  vide est une question à laquelle personne ne peut répondre. `href: null`
  ferait passer un `router.push` à l'OS, et une notification ouvre
  Entraînements au démarrage à froid, avant que les données disent si le club
  en publie.
- **Sur l'accueil, les entraînements sont un groupe à eux**, après tout ce qui
  concerne les matchs (carte, compteurs, « Tous mes matchs ») — les deux ne
  s'entremêlent jamais. **Un seul carrousel**, dirigés et libres mêlés dans
  l'ordre des dates (`upcomingSessionsFor` sans sorte) : chaque carte porte
  déjà sa pastille « Dirigé » / « Libre ». Deux colonnes, une par sorte, ont
  été essayées et retirées — deux rangées à lire pour une seule question,
  « quand est mon prochain entraînement ? ». Les cinq prochaines séances du
  membre (`ACCUEIL_SESSIONS`), **deux par page** sur une tablette et à partir
  de `md:` sur le web, une sur un téléphone ; la dernière page porte ce qui
  reste (`carouselPages`). Les points dans l'app, ‹ 1/3 › sur le web, comme le
  carrousel des matchs, et « Tous les entraînements » en dessous. Chaque carte
  est celle de la liste. Une séance annulée reste dans la rangée, et le dit.
  Rien quand aucune séance n'attend ce membre.
- **La liste montre tout, dix par dix** (« Voir plus »), sur le web comme dans
  l'app. Un horizon par sorte a été essayé et retiré : il coupait les séances
  dirigées de décembre et les mardis au-delà d'un mois, précisément ce qu'un
  membre vient y chercher. Le seul horizon est un an (`LIST_HORIZON_DAYS`),
  qu'on n'atteint pas en pratique : il ne sert qu'à ne pas dérouler un créneau
  sans fin pour toujours. Les cinq séances, c'est l'accueil seulement.
- **Au-delà de cinq, l'accueil le dit** : un carrousel qui s'arrête à cinq
  sans un mot se lit comme « il y en a cinq ». Une dernière carte mène à la
  liste (`accueilSessions`) — « +5 autres séances à venir » quand chaque série
  a une fin ; « Et les suivantes » dès qu'un créneau n'en a pas
  (`isOpenEnded`), où un total serait un nombre que personne ne lit. Elle
  compte comme une carte dans la pagination : sur une tablette, la cinquième
  séance partage sa page avec elle plutôt que de rester seule à côté d'un
  vide.
- **Depuis l'accueil ou le Club, la liste des séances est poussée, jamais
  l'onglet** : pousser `/entrainements` changeait d'onglet, et un onglet est
  une racine — la liste s'affichait sans retour vers l'écran d'où l'on
  venait. Même réponse que pour les membres d'un groupe (#602) : l'écran de
  l'onglet lui-même, poussé avec son chevron — `(detail)/seances` depuis
  l'accueil (l'onglet Entraînements allumé), `club/entrainements` depuis le
  Club (le Club reste allumé). Une notification ouvre toujours l'onglet : il
  n'y a rien derrière elle où revenir.
- **Les séries sont au Club ; leurs séances, aux Entraînements.** Une série
  décrit le club — ce qu'il entraîne, quand, où, pour qui, et qui la tient —
  alors que la page Entraînements est la semaine qu'on lit et à laquelle on
  répond. Sur le web, `ClubTrainings` est une section de `/club` (et de
  `/clubs/:id` pour un administrateur général) : créer, modifier, poser les
  dates d'une série dirigée, supprimer. `/entrainements` ne garde que les
  séances — annuler, rétablir, retirer une date — et un « Gérer les séries »
  vers `/club#entrainements` pour qui tient une série. Dans l'app, une section
  Entraînements du Club, une entrée de plus dans le rail d'une tablette, où
  l'on fait la même chose que sur le web ; chaque série y mène à ses séances.
  Un essai en section repliable en tête de la page Entraînements a été écarté.
- **« Ma disponibilité », pas « Vous venez ? »** — et le même contrôle, pas un
  sosie : `MyAvailability` dans l'app, `MyAvailabilityField` autour
  d'`AvailabilityButtons` sur le web, partagés par la carte du match et celle
  d'une séance dirigée. La première carte de séance en portait une copie, qui
  avait déjà dérivé (44 pt et une bordure de 1 contre 40 pt et 1,5) : sur
  l'accueil, la même question en deux tailles, l'une sous l'autre.
- **Une série dirigée a ses responsables** (`managerIds`, 0058) : son
  encadrant, qui n'est presque jamais administrateur. Ils tiennent le
  *planning* — ajouter et retirer des dates, annuler une séance, répondre pour
  les attendus ; la série elle-même (horaire, lieu, pour qui, et qui la tient)
  reste aux administrateurs. `mayManageSchedule` côté écrans, `runsSchedule`
  côté API, et la question est posée avant « existe-t-elle ? », pour qu'un
  inconnu n'apprenne rien des entraînements d'un autre club. Un créneau libre
  n'a pas de responsable : il n'a pas de planning à tenir.
- **Ajouter à l'agenda : cette séance, ou toute la série**, pour une séance
  dirigée. Sur le web, un .ics construit sur place — un VEVENT par date encore
  maintenue à partir d'aujourd'hui, l'UID clavé sur (série, date) pour qu'un
  second import mette à jour au lieu de doubler. Dans l'app, une séance passe
  par l'écran natif comme un match (#416) ; **la série ne peut pas** : cet
  écran prend un seul événement, et en écrire plusieurs demanderait la
  permission d'agenda que l'app refuse exprès (#418). La série est donc le .ics
  de l'API, ouvert dans le navigateur du téléphone, qui le passe à l'agenda
  (« Ajouter tout » sur iOS). Ce navigateur ne porte aucune session : le lien
  porte la clé de la série (`calendar_token`), vérifiée en temps constant, et
  une mauvaise clé répond 404 comme une série absente. Il ne révèle que les
  dates et le lieu de cette série.
- **`ics.ts` ne touche pas au DOM** : l'API s'en sert pour le .ics d'une série,
  donc `downloadIcs` vit à part (`icsDownload.ts`).
- **Les dates d'une série dirigée se posent de deux façons** : chaque semaine
  (une première date, « chaque semaine jusqu'au »), ou cochées sur un
  calendrier (`MultiDateCalendar`) pour un encadrant dont le planning n'est pas
  hebdomadaire. Les dates que la série a déjà sont montrées et jamais
  comptées deux fois ; le passé ne se coche pas.
- **L'app tient les séries comme le web** : `TrainingEditorSheet` est le
  formulaire de `TrainingEditor`, champ pour champ, et `AddDatesSheet` celui
  d'`AddDatesDialog`. **Sans sélecteur natif** : une heure se règle par − / +
  et les minutes par quart d'heure (`TimeField`), une date s'ouvre sur un mois
  (`MonthCalendar`, le calendrier du web en natif). Un module natif de date
  aurait exigé une nouvelle version sur les stores là où ceci part par une mise
  à jour. `sessionDates` est la règle des dates des deux côtés, pour que « 3
  séances » soient les trois mêmes.
- La création attend l'API dans l'app aussi, et **refuse hors connexion** :
  annoncer une série enregistrée qui n'a jamais quitté le téléphone est le
  piège de #495.
- **Les rappels sont le registre de #495 sous deux autres `kind`**
  (`training_reminder`, `training_cancelled`), la clé d'occurrence
  (`training@date`) dans la colonne `game_id`. La question reste « qui, parmi
  les attendus, n'a pas encore été prévenu ? » — et c'est ce qui rend le délai
  propre à chacun : un membre qui a choisi « la veille » n'est simplement pas
  dû avant.
- Jamais le jour même : le balayage passe en début de soirée, après la plupart
  des séances du jour. Un avis d'annulation, lui, part aussi le jour même, et
  seulement à qui comptait dessus — prévenu, ou qui avait dit venir.

### Préférences de notification (#608)
- **Par catégorie, par membre, jamais par appareil** : matchs, dirigés, libres.
  Stockées dans `users.notification_preferences`, **creuses** — seul ce que le
  membre a changé — et résolues par `resolveNotificationPreferences`, pour
  qu'un défaut révisé plus tard atteigne tous ceux qui n'y ont pas touché.
- **Matchs et dirigés activés, libres désactivés, trois jours avant.** Seuls les
  entraînements laissent choisir le délai (1, 2, 3, 5 ou 7 jours) : les sept
  jours d'un match sont l'avance du capitaine pour combler un trou, pas celle
  du joueur.
- `notifications_enabled` reste l'interrupteur général : un build qui ne
  connaît que lui continue de marcher, et l'écran ne montre les catégories que
  sous lui allumé.
- **`tokensByUser` prend la catégorie en argument obligatoire**, et filtre
  dessus comme sur l'interrupteur général : aucun expéditeur futur ne peut
  oublier l'une ou l'autre. L'alerte capitaine est de la catégorie matchs.

### Imports and pool changes (#422)
- Imports are additive by default: they create what is missing and never remove
  what disappeared. Removing what a rebuilt poule no longer holds is opt-in per
  import, counted in the preview first, and it takes the availabilities and
  compositions of the deleted matches with it.
- The comparison lives in `src/lib/poolChanges.ts`, shared by the FFTT and the
  document import. It only judges the journées the source itself covers:
  silence about a round is not a statement that its matches are gone.
- Never offered when an import is scoped to one team (#287) — that scope sees a
  slice of the calendar, so all the rest would read as obsolete.
- **A group's `teamIds` is the poule's composition**, not `team.groupId`: it is
  the list the imports prune when a team leaves. Read it wherever "who is in
  this poule" is the question (`gameEditOpponentOptions`, say).
- A team can change poule without being recreated — `PATCH /teams/:id` with a
  new `groupId` moves it, and its fixtures in the poule it leaves go with it.
  The phase never moves: team ids are derived from (club, phase, number) (#282).

### La salle d'un club adverse (#613)
- Les imports créent le club adverse **nu** — un numéro, un nom. La FFTT publie
  pourtant sa salle (`xml_club_detail.php`), et c'est sans elle qu'un match à
  l'extérieur n'avait aucun lieu à montrer (#611).
- **La FFTT bloque Cloudflare** : c'est donc le navigateur qui lit la fiche et
  la remet à `POST /clubs/:id/fftt-venue`, après chaque import pour les clubs
  qu'il vient de créer (en arrière-plan : le résumé n'attend pas la FFTT), et
  sur `/clubs` pour l'administrateur général, en rattrapage.
  `fillVenuesFromFftt` (`src/lib/clubVenues.ts`) est la seule règle des deux.
- **Un club de l'AGR seule** n'a pas de fiche FFTT : sa salle se lit
  dans l'annuaire de l'AGR (#857), par le même chemin et sous les mêmes gardes.
- **La route ne remplit qu'un blanc** : un club qui a une adresse, quelle
  qu'elle soit, répond 409, et la condition est dans l'`INSERT` lui-même — deux
  exécutions concurrentes ne peuvent pas atterrir toutes les deux. Rejouer
  l'import ou le rattrapage ne fait donc rien.
- **Qui** : un administrateur général ; ou l'administrateur d'un club qui
  partage une poule avec lui — ceux dont l'import l'a créé — **tant que ce club
  n'a aucun administrateur à lui**. Un club qui utilise l'app tient sa propre
  adresse. La donnée vient du navigateur, comme les noms de clubs que l'import
  crée déjà : la confiance est la même.

### Inviter un club par un lien (#852)
- **L'inverse de la demande d'accès (#474)** : là, quelqu'un demande un club et
  nous vérifions ; ici, nous écrivons au club, et son correspondant devient
  administrateur en ouvrant un lien. L'administrateur général crée les liens
  sur `/demandes` (un club, ou un CSV) ou depuis un club de `/clubs`
  (« Inviter… »).
- **Créer un lien n'envoie rien ; l'envoyer est un second geste** (`POST
  /club-invitations/:id/send`), le message sous les yeux et modifiable
  (`src/lib/invitationMessage.ts`, `{prénom}`, `{club}`, `{lien}`). Un e-mail
  par personne, signé de l'administrateur, les réponses à **son** adresse.
  L'API n'a que l'empreinte du lien : le navigateur le lui rend, et le message
  doit le contenir. `emailed_at` dit quand ; un lien refait l'efface. Le lien, le message ou un CSV peuvent toujours partir d'ailleurs,
  d'où « Pas encore ouverte » et non « Envoyée ».
- **Une invitation révoquée ou expirée se supprime** (#907,
  `isDeletableInvitation`), noms et adresses compris ; la condition est aussi
  dans le `DELETE`. Jamais une ouverte (on la révoque d'abord), une acceptée, ni
  un refus : c'est lui qui empêche de réinviter le club.
- **Un lien par personne** (`club_invitees`, 0084), une invitation par club :
  chacune des personnes invitées accepte de son côté et devient administratrice.
  La première fait passer l'invitation à « Acceptée » ; le lien des autres
  s'ouvre encore jusqu'à sa date (`inviteeStatus`, `awaitsSomeone`), se refait
  ou se ferme seul. Un seul lien pour deux adresses fermait la porte à la
  seconde, et obligeait la page à demander à chacun qui il était.
- **Le lien sait à qui il est, donc la page ne le redemande pas** : ni l'adresse
  (le code part à celle du lien, montrée masquée), ni le nom. Rien de tout cela
  n'est dit avant le code : un lien se transfère. Le nom enregistré pour cette
  adresse l'emporte sur celui de l'invitation.
- **D'où viennent les noms** (`peopleFor`, `src/lib/invitedPeople.ts`) : une
  fédération publie un correspondant et parfois deux adresses. Le nom va à
  l'adresse qui l'épelle, l'autre peut épeler le sien (`lea.dubois@`), sinon il
  reste vide — jamais deviné. L'administrateur général le voit et le corrige
  avant que le lien n'existe, la personne avant de confirmer.
- **La licence se cherche dans la liste du club** (`licencesOfName`) : un
  licencié du même nom la remplit, un même nom de famille est une question.
  Nos fiches et la liste de l'AGR viennent de `/invitations/licences`, derrière
  le code ; celle de la FFTT est lue par la page (#613). **Un champ par
  fédération du club** (`licences`, par fédération) : le correspondant de l'AGR
  n'a souvent pas d'autre licence, et la sienne n'en est pas une de la FFTT.
  **Une licence ne se juge pas à sa longueur** (`isPlausibleLicenceNumber`) :
  celle d'un ancien de la FFTT a quatre chiffres, celle d'un Corse une lettre
  (« 2A123 »).
- Une même personne derrière deux adresses n'est pas deux administrateurs
  (`already_yours`).
- `src/lib/clubInvitations.ts` est la règle, web et API ; `invitationRoutes.ts`
  les routes. Celles du club (`/invitations/open|code|verify|licences|accept|decline`)
  sont **publiques, en POST, le jeton dans le corps** ; aucune autre n'est
  ouverte par `PUBLIC_INVITATION_PATH`.
- **« Rechercher un club »** (`ClubSearch`, `src/lib/clubSearch.ts`) remplit la
  fiche d'une invitation : nos clubs d'abord, puis l'annuaire de la FFTT, par
  nom (`xml_club_b.php`, dont le paramètre `ville` cherche en fait dans le nom)
  ou par numéro. **La FFTT ne cherche qu'une suite de caractères** — « saint
  louis » manque SAINT-LOUIS —, donc on lui demande le mot le plus parlant
  (`ffttSearchTerm`) et `clubNameMatches` lit les autres. L'adresse proposée est
  celle du correspondant publié ; **une adresse tapée n'est jamais remplacée**.
  Les deux annuaires de l'AGR sont cherchés aussi (#857, #858), adresse du
  correspondant comprise.
- **Les clubs trouvés se cochent, un par fédération** (`toggleFoundClub`) :
  cocher « Benfeld Laurentia » à l'AGR coche « Benfeld Laurentia S.S.C. » à la
  FFTT, et chaque ligne se décoche. Coché d'avance seulement quand la paire est
  **une à une** (`counterpartOf` : même nom, ou seul club de la ville, même
  département) ; à Colmar, trois clubs FFTT pour un seul à l'AGR, on coche à la
  main. Les deux cochés : une invitation pour les deux, et les deux
  correspondants proposés. Décoché, l'autre n'est plus demandé.
- **Le nom de la FFTT l'emporte** (`asOneClub`) ; sur une fiche à nous que l'AGR
  avait nommée, à l'acceptation aussi — jamais sur un nom que quelqu'un a écrit.
- **L'autre fédération n'est pas dans la liste** (recherche par numéro, club
  ambigu) : cela se règle sur les personnes. Le même
  correspondant à la FFTT et à l'AGR, une seule invitation avec les deux
  numéros ; deux correspondants, deux invitations. Inviter les deux ensemble —
  ou, pendant les premiers pas, désigner le correspondant de l'autre fédération
  administrateur (`ClubAdmins`, web) — réunit : le club y est affilié, et les
  premiers pas couvrent les deux. `src/lib/otherFederation.ts` est la règle ;
  une personne se reconnaît à son nom ou à son adresse. Sans personne commune,
  le club trouvé n'est qu'un nom ou une ville — les trois clubs FFTT de Colmar
  trouvent tous le seul de l'AGR —, donc une question. Deux fiches chez nous ne
  sont jamais réunies ici : elles se fusionnent (#730).
- **Un club dont on a les deux numéros est un seul club** : plus de question,
  les deux fiches sont lues et **les deux correspondants proposés**
  (`peopleOfBoth`), que le second numéro vienne de notre fiche ou soit tapé. En
  retirer un se dit (`leftOut`), et rien ne se crée pendant la lecture : la
  première version ne lisait que la FFTT et invitait la moitié du club.
  **Chacun administre le côté qui le nomme** (#877, `federationsNaming`) : les
  cases « Administre : FFTT, AGR » sous son nom le disent, se changent, et la
  dernière ne se décoche pas. Nommé par les deux, ou tapé à la main : les deux.
  Le lien, le message, la page et la liste de `/demandes` disent la fédération
  (« Benfeld (AGR) »).
- **Un CSV dit la même chose par ses colonnes** (#907, `invitationCsv.ts`) :
  « Emails FFTT » et « Emails AGR », avec « Correspondant FFTT » et
  « Correspondant AGR ». Même règle (`peopleOfBoth`, `federationsNaming`) : nommé
  par les deux, un seul lien pour les deux côtés. Une ligne qui ne remplit aucune
  des deux se lit sur « Emails », pour tout le club — et la revue le signale quand
  le club est des deux et que plusieurs personnes sont invitées.
- **La revue du CSV met une puce par personne, la fédération d'abord** (« AGR :
  Paul Simon · … »), et **« Deux fiches existent » s'y règle sur place** : la
  fusion de #730 s'ouvre au-dessus, les deux fiches déjà choisies, et la ligne se
  coche ensuite — sauf si le club a refusé.
- **Une ville trouve aussi les clubs de l'AGR**, dont l'annuaire ne donne que
  des noms : « STBG » se lit Strasbourg, « WILLER/THUR » se trouve par « Willer
  sur Thur », et les trois clubs dont le nom ne dit pas la ville la portent dans
  `AGR_TOWNS`. La liste garde douze clubs **de chaque source**
  (`limitFoundClubs`) : coupée d'un bloc, les onze clubs FFTT de Strasbourg en
  chassaient ceux de l'AGR.
- **Le lien ne suffit pas** : il se transfère. Accepter demande un code reçu à
  l'adresse pour laquelle il a été fait. Le jeton est haché en base — un lien
  n'est donc montré qu'**une fois** ; perdu, il se refait, et l'ancien meurt.
  Usage unique, 60 jours ; par lien, cinq essais par code et dix codes, puis il
  faut le refaire.
- **Deux clics ne font qu'un administrateur** : l'acceptation est un seul batch
  dont les premières écritures mettent `status` ou `code_attempts` à NULL quand
  l'invitation n'est plus ouverte, ou que cette personne a déjà accepté ; les
  colonnes sont `NOT NULL`, donc tout le batch échoue. Deux personnes au même
  instant passent toutes les deux.
- **Le club se reconnaît à un numéro, ou à son nom AGR exact**
  (`findInvitedClub`) ; un nom qui ressemble (`possibleClub`) est une question
  de la revue, jamais une réponse. Deux fiches pour un club, ou un numéro qui
  en contredit un autre, refusent la ligne : elles se fusionnent d'abord
  (#730). Rien n'est créé avant l'acceptation ; un club qui existe ne voit que
  ses blancs remplis.
- **La personne suit #655** : une adresse connue garde sa personne (un profil
  de plus, ou un membre du club promu) ; une adresse qui est celle de quelqu'un
  d'autre refuse et n'écrit rien. Un club déjà administré gagne un second
  administrateur, et la page le dit avant.
- **Un refus se retient, pas les adresses.** « Ne plus me contacter » ne
  demande pas de code ; il garde le club, la date, le motif et l'adresse qui a
  refusé, et efface les noms et les autres adresses de l'invitation (RGPD, dit
  sur la page et sur `/confidentialite`). Une fois le club accepté par
  quelqu'un, un refus n'enlève que cette personne. Réinviter un club qui a
  refusé se fait à la main (« Inviter quand même », ou la case du CSV, décochée
  d'office) — l'API le refuse sinon.
- **Les listes de correspondants sont des données personnelles** : jamais dans
  le dépôt ni dans une fixture, et les invitations ne vont pas dans la base dev
  (#909).
- **Premiers pas** (`/premiers-pas`, `src/lib/firstSteps.ts`) : la fiche, les
  licenciés, les équipes, le calendrier, le partage de l'app. À l'AGR seule,
  quatre étapes : un PDF apporte équipes et rencontres ensemble
  (`firstStepOrder`). Le milieu se lit sur la donnée ; la fiche et le partage se
  disent — d'où `club_first_steps`, une ligne seulement pour un club entré par
  une invitation et sans administrateur. Pas de ligne, pas de premiers pas :
  c'est le cas de tous les autres clubs. **Les licenciés sont faits quand la
  liste de chaque fédération du club a été importée** (#883), jamais parce qu'un
  membre a été saisi à la main : à la FFTT, un licencié que l'import a inscrit
  pour la saison (`player_season_licences`, #488) ; à l'AGR, dont l'import ne
  laisse pas d'autre trace, un licencié qui en porte la licence. Les
  administrateurs ne comptent pas : ils sont venus par l'invitation. **Les équipes sont faites quand chacune
  a sa salle, son capitaine ou un joueur, le calendrier quand chacune a plus d'un
  match** : une équipe sans rien de cela est ce que le calendrier d'un autre club
  laisse d'un adversaire. Le capitaine est facultatif dans chaque import, donc
  son absence est un rappel et ne retient pas l'étape ; ce qui la retient est
  **nommé** (« Reste à importer : équipe 3 FFTT »). Tant qu'il en reste, une ligne en tête de « À faire »
  (#817) et un bandeau sur `/club` ; dans l'app, la ligne ouvre le site, où sont
  les imports.
- **Pour un club de deux fédérations, une étape est faite quand elle l'est pour
  chacune** (« Fait pour la FFTT, reste l'AGR ») : les licenciés par leur
  licence, les équipes par la phase active de la fédération — celle qui n'en a
  pas n'attend aucune équipe.
- **La phase active, ou celle par laquelle le club est arrivé** : la FFTT ouvre sa
  phase 2 des semaines avant d'y engager une équipe, et un club qui a importé la
  phase 1 n'a plus rien à faire. Les phases déjà passées de la saison comptent
  donc, jamais une phase à venir ni la saison d'avant.
- **« Importer les résultats » y est facultatif** (`firstStepResults`, à part de
  `firstSteps`) : sans numéro, jamais compté dans ce qui reste, et **absent tant
  qu'aucun match n'a été joué** — une étape que personne ne peut faire ne doit pas
  se lire comme une étape à faire. Il ouvre sur place la revue des résultats
  (#804, #831, compositions comprises) pour toutes les équipes du club, toutes les
  phases de la saison, une source à la fois. Fait quand chaque match joué a son
  score et sa composition.
- **Importer une équipe la règle** (`ImportTeamsModal`, et la revue d'un
  calendrier AGR pour les équipes de son propre club) : le capitaine s'y choisit
  (`CaptainSelect`, premier de l'effectif, facultatif ; l'API n'admet qu'un
  membre du club), et une couleur vient avec (`newTeamColor`,
  `src/lib/teamColors.ts`) : **un numéro, une couleur** — celle de la même
  équipe dans une autre phase, sinon du même numéro dans un autre championnat,
  sinon celle que ce numéro a toujours. Une équipe sans couleur ne compte pour
  rien : lue comme rouge, celle de la phase 1 faisait de l'équipe 1 de la phase 2
  une bleue. 0085 a remis d'accord les phases d'une même saison, 0088 les
  fédérations : la couleur de l'équipe FFTT du même numéro l'emporte.
- **Une équipe connue comme adversaire seulement est « À compléter »**, plus
  « Déjà présente » : ni salle, ni capitaine, ni effectif, elle vient du
  calendrier d'un autre club, et l'import de son propre club la règle. Une
  équipe déjà réglée n'est jamais touchée.
- **La salle se lit depuis le navigateur du nouvel administrateur** (la FFTT
  bloque Cloudflare, #613) : `POST /clubs/:id/fftt-venue` admet donc aussi
  l'administrateur du club lui-même, qui n'a encore aucune poule.

### Import from a file (#260, #486)
- **One FFTT export holds every poule of a division**, one page each (the real
  "GE 7 phase 1" file holds poules 42 to 45). The extracted lines are cut into
  one section per "… Poule N" header (`splitScheduleDocumentSections`) and each
  section becomes its own import row with its own division/group mapping.
  Parsing a whole file as one poule stacks four calendars into the first one.
- **A date's year is its season's, not the source's** (#859). A GE Elite
  phase 2 round was stored on 22 May 2026 in season 2026/2027: listed before
  J1, on the wrong weekday, already "played". `dateInSeason`
  (`src/lib/seasonDates.ts`, July to June) corrects every FFTT date coming in —
  file, calendar, rencontres added with the results. The file import says so in
  its warnings, and corrects nothing when most of its dates disagree with the
  header: the header is then the likelier misread.
- pdf.js comes from `pdfjs-dist/legacy/build/`, and not for old browsers: the
  default build calls `Map.prototype.getOrInsertComputed`, which Chrome 141 does
  not have, so rendering a page throws there. Only the legacy build polyfills it.
- **Never `for await` over a stream here**, and never call pdfjs's
  `getTextContent()`, which does: WebKit has no async iteration over a
  `ReadableStream` (webkit.org/b/194379), so on an iPhone that call threw before
  a single line came back and every text-layer PDF was refused. `readTextItems()`
  reads the same `streamTextContent()` stream with a reader. An E2E test deletes
  `ReadableStream.prototype[Symbol.asyncIterator]` to hold this.
- **OCR never sees a PDF.** `createImageBitmap` decodes images, not documents,
  and throws on one. A PDF with no text layer goes through
  `renderPdfPages` first — that is the whole scanned-calendar path.

### Importer les licenciés depuis l'app (#555)
- **Le tableau n'était pas la fonctionnalité.** #384 a bâti la revue champ par
  champ comme un tableau, et #381 l'a cachée sous `md:` parce qu'un tableau de
  quatre-vingts lignes ne tient pas sur 375 px. La revue est pourtant une
  *suite* de licenciés : sur un téléphone c'est un carrousel, une carte à la
  fois, et chaque champ y reste décochable — FFTT exporte les noms sans accent
  et parfois périmés, donc « prends tout » n'est pas une réponse qu'un club
  peut donner, quelle que soit la largeur.
- **Le carrousel est celui de l'app**, `components/Pager.tsx` : les points de
  l'accueil et de #552, et la même règle de balayage. #552 l'avait écrit pour
  lui seul ; le second usage l'a sorti de `GamePager`, qui ne garde que ce qui
  lui appartient — l'axe que les points comptent.
- **`playerImportWrites` est la seule dérivation** de « ce que cette revue
  écrit », partagée par les deux écrans. Elle était inline dans
  `ImportPlayersModal` ; deux copies auraient fini par écrire deux choses
  différentes de la même liste FFTT. Elle rend des *lignes*, pas des appels :
  le web les écrit optimistement par son DataContext, l'app les attend.
- **`parseClubLicencesXml` n'a plus de DOM.** React Native n'en a pas, et c'est
  le même import des deux côtés — donc un scanner (`parseFlatXmlRecords`) et
  non une expression régulière : un enregistrement est un `<licence>` qui
  contient un `<licence>`, et seule la profondeur distingue les deux.
- **L'import de l'app n'est pas optimiste**, seule écriture de `DataContext` à
  ne pas l'être. Le reste y corrige une ligne qu'on a sous les yeux ; celui-ci
  écrit un club entier, et annoncer « 12 créés » sur des écritures qui n'ont
  jamais quitté le téléphone est exactement le piège de #495 — un échec
  silencieux se rattrape, un succès affirmé à tort, non. Il refait un
  `GET /data` plutôt que d'insérer quatre-vingts lignes à la main : après une
  écriture de cette taille, seul le serveur sait ce que le club contient.
- **Le deck ne contient que ce qu'il y a à écrire.** Sur le web les licenciés
  déjà à jour sont des lignes qu'un coup d'œil balaie ; ici chacun serait une
  carte à faire défiler. Ils sont comptés et énoncés, jamais tus.
- **La phase des points est énoncée, pas choisie.** Le web offre un sélecteur ;
  sur un téléphone ce serait une décision de plus devant ce qu'on est venu
  faire, et la réponse est la phase active tous les jours sauf les quelques-uns
  qui entourent un changement. Qui a besoin de l'autre a le web.
- Le résumé — tant de créés, tant de mis à jour — est **dans la confirmation**,
  pas au-dessus du bouton : au-dessus, c'est la ligne qu'on dépasse en allant
  vers ce qu'on est venu presser. Dans le dialogue, c'est la dernière chose
  entre la décision et l'écriture, et il en coûte un geste pour en sortir. Le
  compte porte sur tout le deck et non sur la carte sous le doigt.
- **Les absents de la liste FFTT sont repliés**, compte visible : un club de
  soixante en a couramment cinquante-trois — un effectif antérieur à son
  premier import — et déplié, cela fait vingt lignes de noms entre la revue et
  le bouton qui agit dessus.
- **Une liste de licenciés dépasse ce qu'une rangée de points peut indiquer.**
  Soixante points font 726 pt sur une colonne de 343 : une ligne pointillée
  sans point courant. `PagerDots` refuse les deux extrémités — au-delà de
  `MAX_DOTS`, et en deçà de deux, une carte n'étant pas un carrousel (ce que
  dit déjà `gameNeighbours` en rendant `null` sur un axe d'un seul match).
- **`PagerPosition` est ce qui tranche entre les deux formes** : les points
  tant qu'ils tiennent, « 12 / 65 » au-delà, rien en deçà de deux. Un seul
  endroit décide, sinon chaque appelant porte la question « y en a-t-il trop
  pour des points ? ». La fraction n'est pas un pis-aller : c'est la seule
  forme qui dit *combien* il y en a, ce qu'un deck de soixante-cinq se voit
  demander en premier. Elle est sous la carte, là où seraient les points —
  donc l'indicateur du carrousel, et non une ligne de la carte.
- **Le compte est énoncé avant la première carte** (« 65 licenciés à revoir »)
  et compte le **deck**, pas les cases cochées : c'est le même nombre que le
  dénominateur de la position juste dessous, donc 65 veut dire une seule chose
  sur l'écran. Ce que l'import écrira vraiment reste à la confirmation, qui est
  le seul endroit où la question se pose.
- **Deux sources, une revue** (#557). La liste du club est ce qui s'ouvre ; le
  champ « n° licence » au-dessus en cherche une seule — le geste qu'un
  téléphone sert le mieux, quelqu'un venant d'arriver et lisant son numéro à
  voix haute. Les deux passent par `showRows`, donc une licence se revoit de la
  même façon quelle que soit la façon dont on l'a atteinte.
- **Ce qui diffère, c'est ce que chacune a le droit d'écrire.** Une recherche
  par licence n'inscrit **rien** dans `player_season_licences` : ce jeu est un
  *remplacement* pour le club et la saison (#488), et regarder une licence ne
  dit rien des cinquante-neuf autres — l'écrire les effacerait. Pas d'« absents
  de la liste FFTT » non plus : c'est une phrase sur un listing du club, et une
  licence n'en est pas un. `scope` porte cette différence, et n'est donc pas
  cosmétique.
- Le champ **répond sous lui-même** et ne remplace jamais la revue : un numéro
  mal tapé ne doit pas coûter le deck déjà à l'écran. C'est aussi pourquoi
  `Search` est un état à part de `Status`.
- « Déjà à jour » se dit **au singulier** après une recherche : la phrase du
  club — « tout ce que la FFTT liste » — serait une affirmation sur soixante
  personnes tirée d'en avoir regardé une.
- **L'entrée est sur la liste des Joueurs** — elle y est revenue en #604 après
  un passage par l'écran Club : l'import fait entrer l'effectif, et c'est là
  qu'on vérifie ce qu'il a apporté. Web : une action d'en-tête, sur ordinateur
  seulement. App : une icône à côté du champ de recherche — pas un bandeau
  pleine largeur, qui poussait la liste pour une tâche de quelques fois par
  saison, ni une action d'en-tête : `AppHeader` porte la marque et l'avatar.

### Un homonyme déjà au club (#566)
- **Un numéro de licence faux fabrique un doublon.** Un club portait Nathan
  Santoro deux fois : sous 681243, un numéro simplement erroné, et sous le
  6810333 de la FFTT que cet import venait de créer à côté. La ligne supprimée
  était la seule à porter son e-mail — or la connexion se fait par code envoyé à
  l'adresse de `users` —, donc la nettoyer voulait dire reporter e-mail et
  téléphone avant de supprimer, pas supprimer.
- **La protection existait et ne s'exécutait jamais.** `findImportCandidate`
  et `PlayerImportRow.link` datent de #474, mais les deux écrans passaient `[]`
  comme vivier. `DataState.users` porte pourtant tous les membres des deux
  côtés : ce n'était pas une donnée manquante, c'était un argument oublié.
- **Le vivier, c'est tout le club** (`importCandidates`) : les joueurs, les
  administrateurs qui ne jouent pas, et **les archivés**. C'est aux archives que
  ce doublon-là dormait, et sauter l'archive est précisément ce qui fait qu'un
  club finit par tenir deux fois le même licencié. Jamais au-delà du club qui
  importe : un homonyme du club d'à côté n'est pas son licencié.
- **La règle a été inversée, et c'est tout le correctif.** #474 n'offrait qu'un
  membre ne portant *aucune* licence, au motif que quiconque en porte une autre
  « n'est pas ce licencié ». Cela suppose que le numéro détenu est juste, alors
  qu'un numéro faux est exactement ce que cet import est là pour corriger.
- **Ce qui rend l'élargissement sûr, c'est `claimed`** : un membre qu'une autre
  licence du même lot apparie déjà — sur son numéro, ou par une confirmation
  déjà donnée — est pris, et ne doit pas être proposé une seconde fois. Sans
  quoi deux licenciés réellement homonymes se verraient offrir le même membre,
  les deux corrections atterriraient sur une seule personne, et la seconde
  licence ne serait jamais créée — en silence.
- **Un autre numéro est une question, jamais une réponse** (sans aucun numéro de
  cette fédération, le membre est présumé le même : #877). La FFTT ne donne ni
  adresse ni date de naissance sur un enregistrement de licence : il ne reste
  que le nom, et deux personnes d'un même club peuvent le partager. Rattacher
  tout seul fusionnerait deux membres définitivement — pire que le doublon que
  cela évite. Le texte énonce ce qui est vrai du membre trouvé et rien de ce
  qui suit : cocher un champ ne fusionne rien, donc « sera fusionné » serait un
  mensonge (même raison qu'en #482 et #495).
- **Une confirmation entre dans `buildImportRows`, pas dans
  `playerImportWrites`.** Une ligne rattachée est bâtie exactement comme une
  ligne appariée sur sa licence, contre ce membre : elle porte alors un
  `playerId`, la ligne « N° licence » énonce la correction (681243 → 6810333),
  et l'écriture passe par `updates` sans qu'aucune seconde règle n'ait à rester
  d'accord avec la première. `PlayerImportUpdate.patch` gagne `licenseNumber`
  pour cela, et ce champ n'est écrivable que là : une ligne appariée sur sa
  licence détient déjà ce numéro.
- **Les cases sont reprises au rattachement**, pas conservées : la ligne de
  licence ne devient écrivable qu'à cet instant, et garder les anciennes cases
  laisserait décoché le seul champ qu'on vient de demander.
- Le deck de l'app ne change pas de longueur en rattachant — une ligne
  confirmée a toujours sa licence à écrire — donc la carte sous le doigt reste
  la carte sous le doigt.
- **L'app rebâtit depuis un instantané**, une fermeture gardée dans un `ref` et
  posée quand les licences arrivent, et non un `useMemo` sur `players` : la
  règle de #555 tient toujours, un rafraîchissement qui atterrit en pleine
  revue ne doit pas reconstruire le deck sous le doigt.

### iOS 27 exige le cycle de vie par scènes (#588)

- Une app construite avec le **SDK iOS 27** qui ne l'a pas adopté est refusée
  au lancement : `_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`
  lève et le processus meurt sur EXC_BREAKPOINT, avant qu'une ligne de
  JavaScript ne tourne. Vu du dehors, c'est un plantage au démarrage sans
  message.
- **Ce n'était pas « appareil contre simulateur », c'était iOS 27 contre
  iOS 26**, et c'est la leçon à garder. Le même binaire se lance sans broncher
  sur un simulateur resté en 26.5 et meurt sur un iPad en 27. S'être arrêté sur
  l'axe appareil/simulateur a coûté une demi-journée à innocenter le réseau,
  expo-updates, la signature, le verrouillage, le greffon Babel de Reanimated
  et la saveur du React core préconstruit. **Devant un plantage qui n'arrive
  que sur l'appareil, comparer d'abord les versions d'OS des deux côtés** :
  trente secondes, et cela désigne la bonne famille de causes.
- Expo 57 livre `ExpoAppSceneDelegate` exprès, mais son gabarit de prebuild
  génère encore l'`AppDelegate` d'avant les scènes. Un greffon à nous
  (`withSceneLifecycle.js`) en a fait la migration jusqu'à ce qu'Expo l'offre
  lui-même : **`ios.enableSceneSupport` d'`expo-build-properties`** (#787,
  57.0.24 ; sans objet à partir du SDK 58, dont le gabarit adopte les scènes).
  Il fait les mêmes gestes — `UIApplicationSceneManifest`, `AppDelegate` en
  `ExpoReactNativeFactoryProvider`, fenêtre et démarrage de React Native
  retirés — et nomme directement `EXExpoAppSceneDelegate`, la classe dont
  notre `SceneDelegate` n'était qu'une sous-classe vide. Les liens (URL du
  démarrage à froid, liens universels de #747) passent par elle, de la scène
  vers l'`AppDelegate`, comme avant.
- **Les deux ne cohabitent pas** : l'option d'Expo lève si l'app déclare déjà
  un manifeste de scènes. Elle lève aussi si l'`AppDelegate` ne ressemble plus
  au gabarit du SDK 57 — un échec au prebuild est le comportement voulu, pas
  une panne à contourner : un no-op silencieux livrerait une app qui meurt au
  lancement sur tout appareil en iOS 27.
- **Le SDK iOS 27 vient de l'image de build EAS, pas d'Expo** (#787) : sans
  `image`, EAS prend `auto`, qui est pour le SDK 57 `macos-tahoe-26.5-xcode-26.6`
  — d'où l'avertissement ITMS-90725 d'Apple à la 1.10.0 (« built with the iOS
  26.5 SDK »), bloquant à partir d'avril 2027. `eas.json` épingle
  `macos-tahoe-26.6-xcode-27.2` sur les trois profils : un nom complet, pas
  `latest`, qui change à chaque image et pointait sur une RC (27.1) ce
  jour-là. La liste est sur la page « Build infrastructure » de la doc Expo.
- **Le premier build sur cette image se vérifie sur un appareil en iOS 27**
  (TestFlight), avant toute soumission aux stores — jamais sur un simulateur
  resté en 26.
- Corollaire pour toute vérification sur simulateur : `xcrun simctl list
  runtimes` dit sur quel iOS on regarde vraiment. Un parc de simulateurs en
  retard d'une version ne prouve rien de ce que fait l'app sur le dernier iOS.

### Version des clients (#508)
- **Le serveur publie un plancher, jamais un verdict.** `GET
  /api/client-version` répond deux chaînes ; c'est le client qui compare. Un
  build trop vieux pour qu'on lui fasse confiance est aussi trop vieux pour
  qu'on lui demande une décision — mais l'inverse coûterait plus cher : une
  route qui dit « toi, dehors » doit connaître chaque client, et la seule façon
  de relever le plancher sans rien publier est qu'il soit une donnée, pas du
  code.
- **Tout échoue ouvert.** Pas de réponse, une réponse illisible, une version
  qu'on n'arrive pas à lire : `ok`. L'app est ouverte dans des gymnases en
  sous-sol sans réseau (#387) ; un contrôle qui prendrait le silence pour un
  refus fermerait la porte précisément là où on vient lire une composition.
  `versionVerdict` (`src/lib/clientVersion.ts`) est la règle, sans réseau ni
  base, et c'est le seul endroit qui la porte.
- Une version avec suffixe (`1.4.0-beta.1`) est **illisible** exprès : l'ordonner
  supposerait de choisir une convention, et se tromper ici bloque des gens.
  Illisible est une réponse sûre ; mal ordonné, non.
- **Deux visages, délibérément dissemblables** : une barre qu'on écarte d'un
  geste au-dessus d'une app qui marche, et un mur. Les dire pareil ferait du mur
  une notification de plus. Le mur recouvre l'écran de connexion aussi — un
  build que le serveur n'admet plus ne se connecte pas davantage.
- Le mur est une **surimpression**, pas un remplacement du navigateur : c'est
  l'écran dessous qui retire le splash, et une porte qui le démonterait
  garderait le splash pour toujours par-dessus son propre message.
- **L'en-tête `X-Client-Version` part sur toutes les requêtes**, et rien ne le
  lit encore. C'est le seul moyen de savoir un jour ce qui tourne réellement, et
  il ne peut pas être ajouté après coup à un binaire déjà distribué — d'où le
  fait qu'il parte avant d'être utile. C'est aussi toute la raison d'être de
  l'interrupteur : on ne peut pas livrer le correctif au build qui est le
  problème, donc le garde-fou doit exister *avant*.
- **Une mise à jour OTA ne rattrape jamais une version précédente.** EAS Update
  est configuré, mais `runtimeVersion.policy` vaut `appVersion` : un OTA ne
  touche que les builds portant déjà la version pour laquelle il est publié. Le
  seul recours est le magasin, et c'est là que les deux écrans renvoient.
- `CLIENT_LATEST_VERSION` suit `mobile/app.json` à chaque release ; en retard
  elle cesse simplement de proposer, ce qui ne coûte rien. **En avance, elle
  devient un rappel sans remède** — `src/test/mobileConfig.spec.ts` casse le
  build dans ce sens-là seulement. `CLIENT_MIN_VERSION` bloque, et ne se
  relève que pour une raison nommée dans le commit — jamais avec une release.
  Elle vaut **1.6.0** depuis #604 : une 1.5 compose avec des exclusions que
  `/data` n'envoie plus.
- **`CLIENT_LATEST_VERSION` est un plafond, pas une annonce** (#708). Relevée
  dans la PR de montée de version, elle était en ligne des jours avant que la
  revue d'Apple ou de Google ne rende la version installable : chaque membre
  voyait la barre, touchait « Mettre à jour » et trouvait au magasin la version
  qu'il avait déjà. Le test de `mobileConfig.spec.ts` ne pouvait rien y voir —
  il compare à `app.json`, et `app.json` n'est pas le magasin.
- **`latest` est la plus petite de la variable et de ce que les magasins
  servent** (`store_releases`, 0075). `.github/workflows/store-versions.yml` lit
  les deux chaque heure (`scripts/store-versions.mjs`) ; le worker ne lit que la
  table, et la clé du compte de service Play reste un secret GitHub. Les builds
  jusqu'à 1.7.0 ne lisent que `latest` et ne savent pas de quel magasin ils
  viennent : c'est donc ce que servent **les deux**. Les suivants lisent
  `latestByPlatform`, leur magasin à eux — un iPhone n'attend pas la revue de
  Play.
- **App Store** : la recherche publique (`itunes.apple.com/lookup`), sans
  identifiant ; elle retarde de quelques heures, ce qui va dans le bon sens.
  **Play** : l'API Developer, la piste la plus publique qui porte une version
  (`production`, puis `beta`, puis `alpha` — l'app est en test fermé et la
  production était vide au moment de #708), **jamais `internal`**, où chaque
  build atterrit d'abord. Seule une release **publiée par Google**, et à tous,
  compte : un déploiement progressif n'est pas installable hors de sa fraction,
  même à la main.
- **Sur Play, `completed` ne veut pas dire publiée** (#903) : `edits.tracks` rend
  la piste telle que la console l'a laissée, donc une release y est `completed`
  dès son envoi en revue. La 1.13.0 a été annoncée ainsi avant que Google ne
  l'examine. L'état réel est dans `tracks.releases.list`, qui en revanche dit
  « publiée » d'un déploiement partiel : il faut les deux. La ligne Android peut
  redescendre ; celle d'Apple non, sa recherche répondant en retard (#838).
- **Ne pas savoir n'annonce rien** : un magasin pas encore lu, une table
  illisible, une base absente — pas de version pour ce magasin, et la route
  répond quand même (le plancher n'en dépend pas). Un magasin que le workflow
  n'arrive pas à lire garde sa dernière valeur et rend l'exécution rouge.

### Captures d'écran des stores (#520)
- **Maestro, pas `snapshot`/`screengrab`.** Les outils de capture de fastlane
  exigent une cible de test *dans* le projet natif — XCUITest dans `ios/`,
  Espresso dans `android/`. Ces deux dossiers sont ignorés par git et
  régénérés par `expo prebuild`, qu'on relance systématiquement depuis #495 :
  une cible ajoutée là ne survit pas au prebuild suivant. Maestro pilote l'app
  installée depuis l'extérieur, donc il n'a rien à y perdre. fastlane garde la
  moitié qu'il fait bien : `deliver` et `supply` téléversent ce que Maestro a
  capturé.
- **Les simulateurs sont résolus par nom, à l'exécution.** Un UDID appartient
  au Mac qui l'a créé ; en stocker un ferait marcher le script sur une seule
  machine. Même raison pour l'AVD Android, cherché par préfixe.
- **Les deux tailles iOS partagent un seul dossier de locale**, parce que
  `deliver` classe une capture iOS d'après ses **dimensions en pixels** et non
  d'après son dossier — d'où le préfixe `iphone_` / `ipad_` dans les noms de
  fichiers, sans lequel la seconde cible écraserait la première.
- **Le simulateur ne tourne pas vraiment.** `setOrientation` fait pivoter
  l'interface de l'app dans un tampon d'affichage qui, lui, reste en portrait.
  D'où deux conséquences, et elles commandent l'ordre du flow :
  `takeScreenshot` rend un PNG **portrait au contenu couché**, que le script
  redresse (`sips -r -90`) — une rotation exacte et non un bricolage : les
  pixels sont déjà un rendu paysage, seul le cadre est de travers ; et
  l'arbre d'accessibilité continue d'annoncer des **coordonnées portrait**.
  Les taps *dans l'app* atterrissaient quand même lors des captures, mais
  **les alertes de SpringBoard cessent de les recevoir** : le même `tapOn` qui
  ne fait rien en paysage referme la demande de notifications en portrait. On
  se connecte donc à l'endroit, et on ne tourne l'appareil qu'ensuite.
  **Sur un iPhone 17 en iOS 27, ils n'atterrissent plus** (#625) : un flow
  couché enchaînant `tapOn: id:` a rapporté chaque tap « COMPLETED » et fini
  sur l'onglet Équipes, loin de l'écran visé. Le flow iPad, lui, passe
  en entier, couché, sur un iPad Pro 13 pouces en iOS 27.0 (#893).
- **L'appareil de capture se voit refuser les notifications**
  (`permissions` sur `launchApp`). Pas par hygiène : le compte de revue est
  capitaine d'un match à six jours, donc le balayage nocturne (#495) poserait
  une vraie bannière en travers d'une capture de store. Et une demande laissée
  sans réponse par une exécution précédente survit à `clearState` comme à
  `clearKeychain` — elle appartient à SpringBoard, pas à l'app — puis revient
  au lancement suivant en tenant toute la hiérarchie, masquant chaque élément
  en dessous. C'est à ça que ressemble une exécution iPad bloquée.
- **Une rotation `sips` laisse une étiquette qui la refait.** `-r` tourne bien
  les pixels (l'IHDR revient en 2752x2064) puis écrit `Orientation = 8` dans un
  chunk `eXIf` **et** dans le XMP. Un lecteur qui l'honore tourne l'image une
  seconde fois : le même fichier est droit dans une visionneuse et couché dans
  la suivante. App Store Connect l'honore — les captures iPad sont parties à la
  bonne taille et se sont affichées de travers sur la fiche. Les deux porteurs
  sont retirés après rotation ; l'absence d'étiquette vaut orientation 1, ce
  qu'un fichier correctement tourné aurait dû annoncer d'emblée. Devant une
  capture de travers, regarder la métadonnée avant les pixels.
- **L'iPad se capture en paysage.** Une tablette se
  tient en travers, et c'est la forme pour laquelle #447 a dessiné l'app : les
  cinq destinations deviennent un rail à gauche et la matrice des journées a
  enfin sa largeur. Le sens est **passé au flow** (`-e ORIENTATION=…`) plutôt
  que laissé à ce que le simulateur avait gardé de la dernière fois, et il est
  **vérifié** à la sortie : une cible qui demande le paysage et revient en
  portrait a shooté tout un jeu de travers, ce qui doit s'entendre.
  Sur tablette la joueuse se choisit dans l'onglet **Joueurs** (la liste du
  club reste à côté de sa fiche) et le planning se dessine dans le volet de
  « Tous les matchs » plutôt que dans une feuille : ce sont les deux vraies
  bifurcations du flow — `TWO_PANE`, passé par la cible comme `ORIENTATION`,
  plutôt que deviné sur un élément propre aux tablettes. `dropScreens` reste
  sur la cible pour le prochain écran qui n'existerait que d'un côté ; depuis
  #634, aucune cible n'en écarte.
- **Le jeu est de huit écrans parce que Google Play n'en prend pas plus** sur
  un téléphone (l'App Store en prend dix). Le planning de la phase et les
  entraînements, absents de toute fiche jusqu'à #634, y sont entrés en
  `09-planning` et `10-entrainements` en prenant la place de deux écrans qui
  redisaient autre chose : `04-equipes`, la liste que `05-equipe` montre avec
  une équipe dedans (sur tablette, une liste à côté d'un écran d'attente), et
  `06-joueur-apercu`, la même joueuse que `07-joueur-profil` dans une
  feuille. **#893 a refait de même** : `11-classements` et `12-resultats`
  (« Partager la journée » sur la dernière jouée) à la place de `03-feuille`,
  un formulaire, et de `05-equipe`, une liste de noms que 02 et 09 montrent
  déjà. **Un numéro désigne un écran pour toujours** : 03 à 06 restent vides
  plutôt que d'être donnés aux nouveaux.
- **Le numéro n'est pas le rang** (#893). La fiche suit l'ordre de
  `REQUIRED_SCREENS` ; `deliver` et `supply` rangent par nom de fichier, donc
  `fileNameFor` met le rang devant : `iphone_03_11-classements.png`. Ni l'un
  ni l'autre n'est l'ordre du parcours.
- **Une capture qui sort du jeu est retirée du dossier** (`staleScreenshots`).
  `store:fastlane -- notes` téléverse tous les PNG qu'il y trouve et remplace
  la fiche avec : un `04-equipes` resté d'une capture antérieure partait sinon
  avec les autres — dix images pour Play, qui en refuse au-delà de huit.
  Une image dont le rang a changé en fait partie : la fiche l'aurait deux fois.
  Seulement les fichiers de la cible : iPhone et iPad partagent un dossier.
- **Le n° 8 n'est pas le même selon l'appareil.**
  Un téléphone liste les journées, une tablette affiche la matrice de
  disponibilités à la place — `journees/index.tsx` bifurque sur `isTablet`,
  donc la matrice n'existe tout simplement pas sur iPhone. Ce n'est pas un
  manque à contourner : ce sont deux écrans différents, et la fiche de chaque
  appareil doit montrer le sien.
- **`02-composition` est sous garde**, et c'est un bloc `runFlow: when:`, pas
  trois commandes `optional`. `takeScreenshot` réussit toujours : un tap sauté
  laisserait la capture enregistrer l'écran du match sous le nom de la
  composition — une mauvaise image qui ressemble exactement à une bonne. Les
  trois étapes passent ensemble ou pas du tout. La garde n'autorise pas pour
  autant un jeu incomplet : l'écran reste requis, et son absence dit que la
  donnée de démo est fausse.
- Le script vérifie qu'un PNG est en portrait et de taille plausible ; il ne
  sait pas distinguer une bonne capture d'une capture montrant un bandeau
  d'erreur ou une saison vide. **Quelqu'un les regarde avant de commiter.**
- `LANG`/`LC_ALL` en UTF-8 : CocoaPods appelle `String#unicode_normalize` sur
  un chemin, ce que Ruby refuse sous la locale « C » — celle de tout shell non
  interactif. Sans ça, `expo prebuild` meurt en plein `pod install` sur une
  erreur Ruby qui ne parle pas de locale. Même correctif que pour
  `store:fastlane`.
- **Une feuille se ferme par son propre bouton, jamais par son fond.** Le
  `Pressable` du fond couvre tout l'écran, *sous* le panneau (#625) : son
  centre — ce que vise `tapOn: id:` — tombe sur le panneau, qui reçoit le
  toucher à sa place. Et viser un point ne marche que sur un téléphone :
  au-dessus du seuil tablette, `Sheet` devient un dialogue de 520 pt centré
  dans une fenêtre de 1032, donc le point qui est du fond sur l'un est le
  panneau sur l'autre. `pool-standings-close` et `selection-cancel` répondent aux
  deux. *Annuler*, pas *Enregistrer* : une session de captures ne doit pas
  réécrire la composition que `demo:refresh` vient de poser.
- **Tout se sélectionne par `testID` — le texte n'existe pas.** L'app n'expose
  presque aucun texte à l'arbre d'accessibilité : un vidage de la hiérarchie
  sur l'écran d'accueil ne rend ni le nom du membre, ni la rencontre, ni les
  boutons de disponibilité, ni « Composer l'équipe » — seulement des `testID`
  et quelques `0%`. Un sélecteur par texte ne marchera donc jamais ici, quelle
  que soit la graphie ou l'accent. Deux échecs successifs du flow venaient de
  là avant que la cause commune apparaisse.
- **Les onglets se tapent par testID, et ils ont un nom.**
  `accessibilityRole="button"` fait de chaque onglet UN élément
  d'accessibilité et replie le `Text` qu'il contient : sans libellé propre,
  VoiceOver annonçait cinq boutons sans nom, et aucune automatisation ne
  pouvait trouver un onglet par le mot imprimé dessus. Le libellé retombe
  désormais sur le titre visible — un vrai correctif d'accessibilité, trouvé
  en écrivant le flow — et chaque onglet porte `tab-<route>`, qui survit à un
  renommage comme à un accent.
- **`clearState` ne vide pas le trousseau iOS.** `expo-secure-store` y garde le
  jeton de session, et le trousseau survit à un effacement de données comme à
  une désinstallation. Sans `clearKeychain`, l'app restaurait sa session en
  pleine saisie : le champ e-mail était trouvé et rempli, puis l'écran de
  connexion disparaissait sous le flow et le bouton en dessous n'existait plus.
  Android n'en a pas besoin — `expo-secure-store` y passe par les
  SharedPreferences, que `clearState` vide bien — d'où le garde `when:
  platform: iOS` plutôt qu'une commande nue qui échouerait sur l'émulateur.
- **Le calendrier du club de démo est fait d'écarts, pas de dates.** Des dates
  fixes se périment par construction : le club de démo portait une journée au
  18 mai 2030, une date choisie pour que « prochaines journées » cesse de se
  vider — le problème rustiné plutôt que résolu. `scripts/demo-data.mjs`
  recalcule tout depuis aujourd'hui : trois journées jouées, une
  dans la semaine qui vient, puis le reste de la phase de quinze en quinze.
  À relancer avant une session de captures **et avant une revue de store** :
  un examinateur qui
  ouvre l'app en novembre ne doit pas tomber sur une saison finie en septembre.
- Le compte de revue s'appelle **Julien Mercier** : un nom inventé et
  ordinaire, pas « Démo App Store », qui est une étiquette et se lisait comme
  de la donnée de test partout où l'app imprime le nom d'un membre. Ses dix
  coéquipiers portaient déjà des noms crédibles ; c'était le seul intrus.
- Le compte de revue est **joueur** et capitaine de `demo-team-1`. Les deux
  comptent : `isPlayer` décide de quel accueil on obtient, et avec
  `is_player = 0` le compte tombait sur la vue générique — celle qui liste les
  journées de tous les clubs de la base (#522), et c'est ce qui a été capturé
  en premier, avec les dates de quatre vrais clubs dessus. Capitaine décide
  ensuite de la présence de « Composer l'équipe ».
- **Les dispos du match à venir sont peuplées** : trois oui, un peut-être, un
  non, un sans réponse. Un panneau vide — « 0 disponibles · 6 sans réponse » —
  est ce à quoi ressemble l'écran quand personne ne s'est servi de la
  fonctionnalité, soit l'inverse de ce qu'une fiche de store doit montrer. Le
  sixième est délibérément absent de la table : « sans réponse » est
  l'**absence** de ligne, pas une valeur, et c'est ce qui donne son sens au
  compteur que lit le capitaine. Les lignes sont réécrites, jamais fusionnées,
  pour qu'une réexécution ne fabrique pas un état que personne n'a choisi.
- **Le compte de revue a un classement** (1491). Les dix joueurs de démo en
  portent un (905 à 1520) et lui n'en avait pas : c'était la seule ligne de
  l'écran avec un blanc là où va un nombre, sur sa propre carte d'accueil comme
  en tête de l'effectif qu'il capitaine. Les points se déclarent par **phase**
  (0038), donc le script écrit ceux de tout l'effectif dans la phase du club.
- **Le club de démo suit la phase active de la FFTT** (`ACTIVE_PHASE_SQL`) :
  `demo:refresh` y amène ses divisions et ses équipes. Il restait dans la phase
  de son seed : à l'ouverture de la phase 2, le compte de revue n'avait plus
  d'équipe « cette phase », donc l'accueil vide de #818, pour un examinateur
  comme pour la capture de la 1.13.0. Un essai en local n'y voit rien si sa base
  n'a qu'une phase.
- **La fiche de Camille Durand est remplie**, parce que `07-joueur-profil`
  est son écran à elle : une catégorie (V40, saison active — une catégorie
  appartient à une saison, #482) et un numéro de téléphone, sans lequel
  `PhoneRow` et son bouton de copie (#503) n'apparaissent pas du tout. Le
  numéro est pris dans la plage réservée à la fiction par l'ARCEP
  (07 99 98 xx xx) : la capture part sur une fiche publique, et « qui a l'air
  inventé » n'est pas « qui n'est attribué à personne ».
- **La phase de démo fait sept journées, et le club de démo s'entraîne**
  (#634). Trois colonnes faisaient d'un planning de la phase un moignon : une
  vraie poule FFTT a huit équipes et en joue sept, chacune une fois (#893), et
  ce que la base n'a pas, clubs adverses compris, est **créé** par
  `demo:refresh` — les rencontres sont dérivées dans le script
  (`demoFixtures`) et non relues en base, parce qu'un calendrier qu'on ne fait
  que mettre à jour ne peut pas grandir. Les réponses s'éclaircissent avec la
  distance, comme celles d'une vraie équipe ; un joueur de l'équipe 1 est
  prêté à l'équipe 2 (la case hachurée) : Noah Fontaine, qui n'a pas joué en
  équipe 1 et peut donc descendre. Prêté **pour une raison** : Hugo Girard, de
  l'équipe 2, a dit non ce jour-là, et la composition ne le nomme pas (#636).
- **Trois journées jouées, avec le score de toute la poule** (#893) : la
  quatrième est celle de la semaine. Un classement compte la poule entière
  (#806), donc les rencontres **entre adversaires** sont écrites aussi ; avec
  les seuls matchs du club, la plupart n'auraient jamais joué. Les scores
  ne laissent aucun rang partagé, et la dernière journée porte une victoire et
  un nul.
- **Le club de démo s'appelle « Démo TT »** (#893), et `demo:refresh` écrit son
  nom : « Club Démo Pongiste 2 » était coupé dans le classement d'une tablette.
  **Les adversaires ne s'appellent pas « Démo »** : des noms inventés, mêlés
  comme en vrai — l'équipe 3 d'un club dans la poule de Démo TT 1, quatre clubs
  dans les deux poules, trois dans une seule.
- **Un essai se fait en local** : `demo:refresh -- --local --persist-to=<dossier>`
  écrit le même club de démo dans une D1 à part (migrations, `seed.sql`,
  `seed-demo.sql`), et l'app construite avec `EXPO_PUBLIC_API_URL` la lit.
  `demo-data.test.ts` passe les mêmes instructions sur un SQLite migré.
- **L'équipe 2 aussi a ses compositions déclarées** (#636), à quatre : non
  déclarée, la production en tenait trois, et la matrice des journées — la
  capture 08 sur tablette — l'imprimait en rouge, « Compo 3/4 ». L'erreur de
  #598, corrigée pour l'équipe 1 et restée chez sa voisine : ce que le script
  n'énonce pas dérive, y compris d'une équipe à l'autre. Celle du match à venir
  aussi (#893) : sans elle, « À faire » la réclame en tête de la capture 01.
- **Le script décrit tous les entraînements du club de démo**, et supprime
  ceux qu'il ne nomme pas — deux séries créées à la main pour essayer #608,
  aux dates figées, y traînaient. Un créneau libre le mardi, une série
  dirigée le jeudi dont les séances sont des **écarts** depuis aujourd'hui,
  une annulée avec son motif, des réponses sur les suivantes. Le public est
  tout le club (`[]`) et non un groupe : le compte de revue doit être
  attendu, sinon la carte n'a pas de « Ma disponibilité ». La clé
  d'agenda est posée une fois, jamais renouvelée par un nouveau passage.
- **Chaque club des poules de démo a sa salle**, dans une ville qui n'existe
  pas (Démoville) : le prochain match se joue **à l'extérieur**, et sans
  adresse chez l'adversaire l'accueil tirait une ville de « ASTT Delta ».
  Une vraie rue d'une vraie ville est la porte de quelqu'un, et un toucher
  sur l'adresse ouvre le plan.
- **`demo:refresh` lit la date sur le calendrier local**, plus en UTC : lancé
  entre minuit et 2 h, il ancrait tout sur la veille (#561).
- **Les identifiants du compte de revue se lisent dans `.dev.vars`.**
  `REVIEW_LOGIN_EMAIL` et `REVIEW_LOGIN_CODE` sont des secrets Cloudflare
  Pages : ils sont déjà là sur toute machine qui a lancé l'API en local, dans
  le fichier que `wrangler pages dev` lit et que git ignore. Pas un nouvel
  endroit où ranger un secret — celui qui existe. L'environnement l'emporte sur
  le fichier, et pas l'inverse : une variable passée à la main est quelqu'un
  qui surcharge délibérément (un code qu'on vient de faire tourner), et un
  fichier prioritaire l'ignorerait en silence.
- **L'émulateur garde le DNS de son démarrage.** Que le réseau du Mac change
  ensuite — un VPN qui monte suffit — et il affiche un Wi-Fi connecté qui ne
  résout plus rien : l'app imprime « Une erreur est survenue » sur la demande
  de code, et Maestro échoue sur « login-code-input not found », un message
  de sélecteur pour une panne de réseau. Le script fait pinger `clubping.fr`
  **depuis l'émulateur** avant le flow (`connectivityComplaint`), comme il en
  lit l'horloge, et dit quoi faire : le redémarrer. Lu sur la sortie et non
  sur le code de retour, avec un délai à lui : le `ping` d'un émulateur
  imprime des temps absurdes, et `-c 2` a été vu ne jamais rendre la main.
- **Un seul chemin de SDK Android, pas deux.** Une machine qui a Android Studio
  *et* le `android-commandlinetools` de Homebrew exporte `ANDROID_HOME` et
  `ANDROID_SDK_ROOT` vers deux dossiers différents, et AGP refuse de trancher.
  Le script retire la variable dépréciée de l'environnement qu'il passe à la
  build et dit laquelle il garde — même raison que la locale UTF-8 forcée.
- **Plus de métaspace que ce que le gabarit demande.** Le `gradle.properties`
  généré dit `-Xmx2048m -XX:MaxMetaspaceSize=512m` et
  `:expo-updates:kspReleaseKotlin` l'épuise : la build meurt au bout de quatre
  minutes sur le mot « Metaspace », sans rien dire d'une limite mémoire. Le
  script réécrit cette ligne **après** le prebuild, et pas dans git : `--clean`
  régénère le fichier à chaque exécution, donc une valeur commitée survivrait
  jusqu'à la capture suivante. Attention si ça semble sans effet : un
  `gradle.properties` dans `GRADLE_USER_HOME` prime sur celui du projet.
- **L'app est désinstallée avant d'être installée.** `appVersionSource:
  "remote"` fait d'EAS le propriétaire du versionCode, et `app.json` n'en
  déclare aucun : un `prebuild` local produit donc le versionCode **1**. Tout
  émulateur ayant déjà reçu un build EAS en porte un bien plus haut, et Android
  refuse (`INSTALL_FAILED_VERSION_DOWNGRADE`). Le `-d` que passe expo ne lève
  ça que pour un build *debuggable*, et celui-ci est Release exprès — une
  capture doit montrer le binaire qui part. Rien n'est perdu : le flow démarre
  avec `clearState: true` de toute façon.
- **La cible Android exige un JDK 17, et il faut le *nommer*.** Le plugin Gradle
  de React Native demande `jvmToolchain(17)` ; sans JDK 17 visible, Gradle tente
  d'en **télécharger** un, et le résolveur foojay épinglé à `0.5.0` par
  `@react-native/gradle-plugin` référence `JvmVendorSpec.IBM_SEMERU`, champ
  supprimé par Gradle 9. L'erreur ne parle alors ni de Java, ni de version, ni
  de rien à installer. Et l'installer ne suffit pas : `openjdk@17` est
  keg-only chez Homebrew, donc absent de `/Library/Java/JavaVirtualMachines`
  comme du `PATH` — d'où la ligne `org.gradle.java.installations.paths` dans
  `~/.gradle/gradle.properties`. Le script vérifie avant de lancer la build,
  dans les trois endroits où Gradle regarde lui-même : douze minutes de build
  ne sont pas une façon de l'apprendre.
- Ce script écrit en **production**, et refuse tout identifiant hors du club de
  démo (`assertDemoOnly`). Il affiche son plan et n'écrit rien sans `--apply`.
- **La capture reste manuelle ; le téléversement, non.** On recapture quand un
  écran a visiblement changé, pas à chaque version — mais `store:fastlane --
  notes` envoie ce qui se trouve dans `fastlane/screenshots/` et dans les
  `phoneScreenshots` d'Android, et remplace ce que la fiche montre. Trois
  états, parce qu'un téléversement écrase : rien de capturé laisse les images
  en place (le cas ordinaire) ; un jeu complet les remplace ; **tout le reste
  arrête la lane** : une moitié de jeu, parce qu'une exécution qui n'a fait que
  `iphone` ressemble exactement à une qui a fait les deux, jusqu'à ce qu'une
  fiche App Store n'ait plus ses images iPad ; et un jeu d'avant un changement
  de liste (#895), que la lane laissait passer en ne cherchant qu'une image par
  appareil. `uploadProblems` est la règle, `store:screenshots -- --check` la
  pose, et `preflight` l'appelle **avant les builds**. `overwrite_screenshots` suit la même
  réponse et n'est pas une option à part : laissé à `false`, deliver *ajoute*
  et la fiche accumule deux versions de chaque écran.
- `demo:refresh` est dans la compétence `mobile-release`, **à chaque version**
  et pas seulement avant une capture : un examinateur ouvre l'app en vrai. Il
  passe avant la capture, et la capture avant les builds.

### Notifications push (#495)
- **Un registre d'envois, pas un calcul de date.** La règle n'est pas « les
  matchs qui sont à J-7 aujourd'hui » mais « qui, dans l'effectif d'un match à
  moins de 7 jours, n'a pas encore été prévenu ? ». La première formulation ne
  voit pas le joueur ajouté à l'effectif à J-3 — le seul que personne n'a
  prévenu — et exige donc un second déclencheur sur les effectifs, qui doit
  ensuite s'accorder avec le premier sur ce qui est déjà parti.
  `notifications_sent`, clé `(kind, user_id, game_id)`, répond aux deux avec un
  seul balayage, et rend le cron rejouable : deux exécutions n'envoient rien
  deux fois.
- Rien n'est inscrit au registre pour quelqu'un **sans appareil ou qui a coupé
  les notifications**. L'inscrire voudrait dire qu'installer l'app le jeudi ne
  ramène plus la demande pour le match de samedi.
- **Le déclencheur est un workflow GitHub**, pas Cloudflare : les Pages
  Functions n'ont pas de cron trigger. `POST /api/notifications/dispatch`
  s'authentifie avec `NOTIFY_SECRET`, et **un environnement sans ce secret
  répond 404** — pas 401. Une preview n'admet donc même pas que la route
  existe. C'est aussi pour ça que la route est dans `needsSession` : elle porte
  sa propre preuve, plutôt qu'une session de 30 jours créée pour un cron.
- **Le ping capitaine part de `POST /game-availabilities/set`**, le seul
  endroit qui voit l'ancienne réponse à côté de la nouvelle — web et mobile y
  passent tous les deux. Il ne se déclenche **que sur un changement**, jamais
  sur une première réponse : remplir la grille est le retour attendu du rappel
  quotidien, et un capitaine notifié une fois par coéquipier le soir du rappel
  ne lit plus la neuvième, celle qui dit qu'il manque quelqu'un.
- **L'auteur du changement n'est jamais notifié.** Cela couvre le capitaine qui
  force la dispo de quelqu'un depuis la composition, sans que `captainsToAlert`
  ait à savoir si l'écriture est un override ou non.
- **Le message dit si la composition nomme déjà l'intéressé**, parce que c'est
  la différence entre « je trouverai quelqu'un » et « la feuille que j'ai
  rendue est fausse » — la seule chose que le capitaine lit la notification
  pour savoir. Énoncé comme un fait, jamais comme une conséquence : un
  changement de dispo ne défait rien, la composition nomme toujours qui elle
  nomme, donc « sera remplacé » serait un mensonge (même raison qu'en #482).
  Dit dans les deux sens, y compris un retour à disponible : ne le dire que
  quand ça empire supposerait un ordre entre les trois statuts qui n'existe
  nulle part ailleurs dans l'app.
- Pas de pronom dans ce texte : le français oblige à en choisir un, et on ne
  sait rien du genre du licencié. « Figure dans la composition » s'en passe.
- La notification ne porte **pas d'équipe**, seulement `gameId` : l'écran de
  match est la vue d'**une** équipe sur une rencontre, et la bonne équipe est
  celle dont l'effectif contient celui qui tape — réponse différente pour le
  joueur et pour son capitaine, et résolue à l'ouverture plutôt que figée dans
  une charge utile écrite une semaine plus tôt.
- **`push_tokens` est clé sur le token, pas sur (membre, token)** : un
  téléphone de club repris par le capitaine suivant réenregistre le *même*
  token sous un autre membre, et seul le remplacement de la ligne le déplace.
  Sinon l'ancien porteur continue de recevoir les matchs du club.
- Le token est **écrit dans AsyncStorage avant d'être envoyé**. La
  déconnexion est le moment où `getExpoPushTokenAsync` a le moins de chances de
  répondre, et un token qu'on ne sait plus nommer est un token qu'on ne peut
  plus faire oublier — donc un téléphone déconnecté qui sonne encore.
- **La base dev ne reçoit pas `push_tokens`** (#909), au même titre que les
  sessions. Pire qu'une session, même : une session copiée laisse *lire* une
  preview, un token de push laisse une preview *écrire* sur l'écran verrouillé
  d'un vrai licencié.
- L'icône Android est une **silhouette** : Android ignore les couleurs et ne
  garde que le canal alpha. `notification-icon.svg` est donc dessinée comme un
  masque — la balle et la fente entre les raquettes sont des trous, sans quoi
  la marque se réduit à une tache. Lui passer `icon.png` donne le carré blanc.
- **Un ticket n'est pas une livraison.** Expo répond deux fois : le *ticket*,
  immédiat, dit « message accepté » ; le verdict est dans le *reçu*, quelques
  secondes à quelques minutes plus tard, et c'est là que se trouvent les refus
  d'APNs et de FCM. Ne lire que le ticket a produit exactement une fois ce
  qu'il fallait éviter : « sent: 1 », la ligne de registre qui garantit qu'on
  ne redemandera jamais, et rien de livré. Un échec silencieux se rattrape ; un
  succès affirmé à tort, non.
- Un worker ne peut pas attendre le reçu — il répond et meurt. Les tickets sont
  donc consignés dans `push_receipts` et **le balayage du lendemain commence
  par les relever**, avant de décider quoi que ce soit de neuf : un rappel dont
  on apprend qu'il n'est jamais arrivé est remis en jeu à temps pour que le
  balayage du jour le renvoie.
- Un reçu en erreur **supprime la ligne de `notifications_sent`** qu'il
  adossait : le membre n'a rien reçu, le rappel est donc de nouveau dû. Rien ne
  boucle — la fenêtre de sept jours borne les reprises, et un
  `DeviceNotRegistered` supprime le jeton plutôt que de le réessayer.
- Le silence ne conclut rien. Un reçu qu'Expo n'a pas encore est laissé en
  attente, et abandonné passé 36 h (Expo les garde environ un jour) **sans**
  toucher au registre : on ne sait pas, ce n'est pas « non livré ».
- Les mots de la plateforme sont recopiés dans le log, jamais résumés : c'est
  la phrase de FCM nommant le projet qu'il attendait qui a transformé un
  après-midi de suppositions en un diagnostic d'une ligne.
- **`expo-notifications` ne s'importe que depuis `utils/expoNotifications.ts`.**
  Le module *lève à l'import* sur Android dans Expo Go depuis le SDK 53 — avant
  qu'aucune de ses fonctions ne soit appelée, donc aucun garde autour d'un appel
  n'y peut rien. Et `push.ts` est importé par `AuthContext`, que tous les écrans
  importent : la levée ne désactivait pas les notifications, elle tuait l'app au
  lancement. Le `require` est donc tenté une fois, dans un `try`, et son échec
  devient « pas de module » (`Notifications === null`) au lieu de se propager.
  Le push est un supplément ; une app qui ne peut pas enregistrer un appareil
  doit quand même afficher le calendrier.
- Les règles (fenêtre, destinataires, textes) sont dans
  `src/lib/pushNotifications.ts`, sans base ni réseau ; `functions/api/push.ts`
  est le transport Expo, et le seul à savoir purger un token qu'Expo déclare
  mort — personne d'autre ne le remarquera jamais.

### L'horloge des tâches planifiées (#836)
- **Le cron de GitHub n'est pas une horloge** : « toutes les heures » partait
  deux ou trois fois par jour, et le rappel de 17 h entre 23 h et 9 h le
  lendemain. Une version approuvée le matin n'était annoncée que le soir
  (#708), et la demande de dispo arrivait pendant la nuit.
- **L'horloge est un Worker Cloudflare à lui** (`workers/cron`), dont le
  déclencheur part à la minute : à :17, il lance `store-versions.yml` par
  `workflow_dispatch` ; à 17 h UTC, il appelle `POST
  /api/notifications/dispatch`, comme `notify.yml`. **Les tâches ne bougent
  pas** : la clé de Play reste un secret GitHub, et le Worker ne tient que
  deux secrets — un jeton GitHub limité à « Actions » sur ce dépôt, et
  `NOTIFY_SECRET` —, posés une fois à la main (`wrangler secret put`).
- **Les plannings de GitHub restent, en filet** : les deux tâches sont
  rejouables (#495, #708), donc un passage en retard n'envoie et n'écrit rien
  de plus.
- Les expressions de `wrangler.toml` sont les clés de `JOBS` (Cloudflare rend
  l'expression telle quelle) ; `index.test.ts` tient les deux d'accord. Un
  échec lève, pour se lire dans les journaux du Worker.
- Déployé par `cron-worker.yml`, à part de `deploy.yml` : un jeton Cloudflare
  sans droit sur les Workers ne doit pas empêcher le site de partir.

### Deux comptes Cloudflare (#871, #878)
- **Le quota gratuit de D1 est par compte** (5 M de lignes lues par jour, remis
  à zéro à minuit UTC). Production et préversions en partageaient un : dépassé,
  la base de production cesse de répondre pour tout le monde.
- **Les préversions ont leur compte** : projet Pages et base
  `clubping-fr-dev`, secrets GitHub `CLUBPING_FR_DEV_CLOUDFLARE_…`, adresses
  `pr-N.clubping-fr-dev.pages.dev`. La production garde le sien, avec son DNS
  et le Worker cron. `workflows.spec.ts` tient les deux paires séparées.
- `db:refresh:dev` lit la production avec un compte et n'écrit qu'avec l'autre ;
  sans les variables du compte dev il s'arrête, plutôt que de retomber sur la
  connexion ambiante.
- **La branche de production du projet dev est `main`, où rien ne se déploie** :
  wrangler applique `[env.preview]` à toute autre branche, et la configuration
  de production à celle-là.
- **Le site de dev est une préversion de plus** (#911, `dev-site.yml`) : à chaque
  fusion, `main` est aussi déployé sous la branche `dev`, toujours à
  `dev.clubping-fr-dev.pages.dev`. Pas comme déploiement de production du projet
  dev, qui prendrait la configuration de production. Pas de `dev.clubping.fr` :
  un domaine sur une branche demande un DNS proxifié, et le DNS est dans l'autre
  compte. La base est celle des PR : leur migration l'atteint avant la fusion.
- **`wrangler pages project create`, `list` et `delete` ignorent
  `CLOUDFLARE_ACCOUNT_ID`** si `node_modules/.cache/wrangler/pages.json` a
  retenu un compte : ils visent l'autre, et répondent « Authentication error ».
  Passer `WRANGLER_CACHE_DIR=$(mktemp -d)`. `deploy` et `secret put` lisent
  bien la variable.

### Ce que la base des préversions prend à la production (#909)
- **Les vrais clubs, noms, licences, salles et résultats ; rien de ce qui
  atteint quelqu'un.** Des noms remplacés empêchaient d'essayer un import, un
  rapprochement ou une fusion, et ceux-là sont sur les sites des fédérations.
  Restent en production : e-mails, téléphones, naissances, liens WhatsApp,
  sessions, jetons, invitations, demandes d'accès, photos. Les noms des mineurs
  y sont : c'est décidé, à cause du mot de passe ci-dessous.
- **`scripts/dev_copy.py` est la seule règle, colonne par colonne.** Une colonne
  qui n'y est pas déclarée arrête le rafraîchissement, et `dev-copy.test.ts`
  casse sur la PR qui l'ajoute : dire là si une préversion la reçoit. Les mots
  d'un club (motif d'une séance annulée) restent en production ; la note d'une
  poule, publiée par la fédération, est gardée.
- **Le tri se fait sur la machine qui lance `db:refresh:dev`**, avant tout
  chargement : la base dev ne reçoit jamais la valeur. Le fichier produit est
  relu en cherchant une adresse, un numéro ou un lien de groupe là où l'on n'en
  attendait pas ; trouvé, rien n'est chargé, et seule la colonne est nommée.
- **Un mot de passe est demandé avant la liste** des profils, pas seulement avant
  la connexion : l'adresse d'une préversion est publique (`DEV_LOGIN_PASSWORD`,
  un secret du projet dev ; dix essais par adresse et par quart d'heure). Sans
  secret, la connexion dev est **fermée**. `DEV_LOGIN_ENABLED=open` ne demande
  rien : `.dev.vars` seulement, et c'est aussi la seule valeur qui rend le code
  de connexion dans la réponse (`shownCode`).
- **Une vieille préversion lit la même base avec son vieux code** : le
  rafraîchissement s'arrête tant qu'une seule, en ligne, liste ses membres sans
  mot de passe (`check-dev-login.mjs`).

### Les lignes lues se comptent (#880)
- **D1 facture les lignes parcourues, pas les lignes rendues.** Une recherche
  sans index lit toute la table, donne la bonne réponse, et ne se voit dans
  aucun autre test. Une nouvelle colonne de recherche (`WHERE x_id = ?`) sur une
  table qui grandit prend son index dans la même migration ;
  `functions/api/queryPlans.test.ts` lit les plans sur la base migrée.
- **Reconstruire une table supprime ses index** : les recréer dans la même
  migration (0089).
- **Pas de sous-requête corrélée par membre** : le sélecteur des préversions
  parcourait toutes les équipes pour chacun, ~100 000 lignes par appel. Il
  n'est demandé que sans session.
- **Une liste d'ids se joint** (`json_each(?) ids CROSS JOIN …`), jamais `IN
  (SELECT value FROM json_each(?))` (#905) : D1 facture alors la liste deux
  fois, et chercher 565 matchs dans `game_selections` coûtait 1 268 lignes,
  contre 220 pour la table entière. Une jointure rend deux fois un id répété :
  la liste passe par `idList` (`dataScope.ts`).
- **Un plan sans `SCAN` ne prouve rien** : `rowsRead.test.ts` compte ce que le
  D1 local facture (`billedD1.testkit.ts`), et plafonne une ouverture à 5 000
  lignes, à 8 clubs comme à 32.
- **`reaches` se cherche depuis `o`, `reachedBy` depuis `u`** (`reach.ts`) : lue
  du mauvais côté, la relation essaie chaque profil. Le rappel du jour comparait
  chaque appareil à chaque membre.
- **`wrangler d1 insights` est échantillonné** : une migration passée une fois
  s'y lit « 15 exécutions ». Le total qui fait foi est `rows_read_24h`, de
  `wrangler d1 info`.

### Une ouverture ne lit que son club (#889)
- **`GET /data?scope=club`**, web et app : les clubs que la session atteint
  (`reaches`), leurs équipes, **tout ce qui est dans leurs poules** —
  adversaires, rencontres, dispos, compositions —, et les gens que cela nomme.
  Tout envoyer lisait 30 000 lignes et 4,5 Mo par ouverture à vingt clubs :
  165 ouvertures épuisaient le quota du jour. La part d'un club ne grandit pas
  avec le nombre de clubs.
- `functions/api/dataScope.ts` est la seule copie de la règle. **Rien de ce qui
  est envoyé ne désigne une ligne absente** (`dataScope.test.ts`) : une table de
  plus dans `/data` y prend son filtre, et son index.
- **Sans le paramètre, tout**, pour les apps installées ; tout aussi pour
  l'administrateur général et pour qui n'a pas de club. Un administrateur de
  club a en plus **tous les clubs et toutes les poules** (petites tables) : il
  y choisit où ranger une équipe. Leurs `teamIds` peuvent nommer une équipe
  qu'il n'a pas.
- **`DataState.isPartial` le dit.** Un écran qui cherche **au-delà du club** —
  un import qui rapproche des noms, des licences, des salles, un délégué —
  demande le reste : `<FullData>` autour du dialogue, ou `useFullData()`
  (`contexts/partialData.ts`, web et app). Sans cela, il ne trouve personne et
  crée un doublon, en silence. Tant que le dialogue est ouvert, chaque
  rechargement est entier ; ensuite, non.
- **Un match d'un autre club** (lien partagé, #819) se charge à la demande avec
  sa poule (`&match=`, `useMatchLookup`) : « introuvable » ne se dit qu'après.
- **Une équipe rangée dans une poule qu'on n'avait pas** recharge
  (`loadPoule`) : ses adversaires et ses rencontres n'étaient pas là.
- **Un rechargement ne vide pas l'écran** : ni « Chargement », ni la copie
  locale par-dessus — il fermerait le dialogue qui l'a demandé.
- La fiche d'un adversaire ne montre donc que ses matchs dans nos poules.

### Anciens déploiements Pages (#875)
- **Deux déploiements gardés, le courant et le précédent** : par PR tant
  qu'elle est ouverte, et en production — plus celui qui est en ligne, s'il a
  été rétabli depuis le tableau de bord. Aucun après la fermeture d'une PR. Le
  site de dev (#911) en garde deux aussi.
  `scripts/prune-deployments.mjs` est la seule règle, appelée par `preview.yml`,
  `dev-site.yml` et `deploy.yml` ; sans `--apply`, il montre et ne supprime rien.
- **Une seule exécution à la fois par PR** (`concurrency` de `preview.yml`) :
  fusionner juste après un push lançait le nettoyage pendant que la préversion
  se construisait. Il ne trouvait rien, réussissait, et la préversion arrivait
  ensuite pour toujours — 286 déploiements s'étaient accumulés ainsi.

### Demander un avis sur les stores (#781)
- **Deux formes, et ce sont les règles des stores qui tranchent.** Sur iOS,
  la demande **native** (`expo-store-review`, `SKStoreReviewController`) : la
  règle 5.6.1 d'Apple refuse toute invite d'avis maison, et le système se
  plafonne déjà à trois affichages par an. Sur Android, **notre feuille** —
  « Donner mon avis », « Plus tard », « Ne plus demander » — dont le premier
  bouton ouvre la fiche Play : l'API In-App Review de Google interdit de
  poser une question avant elle, et un lien vers la fiche n'est pas cette API.
- **Personne ne sait si un avis a été laissé.** La demande iOS ne dit ni
  qu'elle s'est affichée, ni ce que le membre a fait. Ce qu'on appelle
  « avis donné », c'est être allé sur la page d'avis — depuis la feuille, ou
  depuis « Noter Club Ping » dans Compte, le lien permanent que les deux
  stores admettent. Ça suffit pour ne plus demander.
- **Le moment est un « Oui » du membre pour lui-même**, jamais une dérogation
  d'un capitaine : `setAvailability` lève `noteOwnYes`, et `ReviewPrompt`,
  monté à côté du navigateur avec une session, regarde **une fois par
  lancement**. Un signal plutôt qu'une veille sur la donnée : un
  rafraîchissement qui apporte une réponse donnée sur le web n'est pas une
  tâche qu'on vient de finir ici.
- **Rarement** (`reviewPromptDue`, `src/lib/reviewPrompt.ts`) : pas avant 14
  jours depuis la première lecture, trois réponses à soi, 120 jours entre deux
  demandes, trois au plus, et jamais plus après un refus ou un avis. « Plus
  tard » et un fond touché comptent comme une demande ; « avis donné »
  l'emporte sur « refusé ».
- **Jamais sous un profil géré** (#749), jamais depuis le cache (hors ligne),
  jamais sur le web. Un serveur muet ne demande rien : le silence n'est pas un
  oui.
- **L'état est celui de la personne** (#655), `review_prompts` (0078) :
  « Ne plus demander » tient sur ses autres profils de club, sur son prochain
  téléphone et après une réinstallation. Lu et écrit **depuis qui s'est
  connecté** (#702, `sessionRoot`), jamais depuis le profil ouvert. Une fusion
  de deux personnes replie l'état de l'une dans l'autre
  (`mergeReviewPromptStates`) avant que la cascade ne l'emporte.
- **Module natif, livré à partir de 1.10.0** : il ne s'importe que depuis
  `utils/storeReview.ts`, dans un `try` comme `documentPicker.ts`. Sur un
  binaire plus ancien atteint par OTA, iOS ne demande rien — sans repli sur
  une invite maison, pour la même règle 5.6.1. Android n'en dépend pas.
- Sous TestFlight la demande iOS ne s'affiche jamais, mais elle est comptée :
  un testeur consomme ses trois demandes sans rien voir.

### Supprimer une colonne, ou changer un schéma sous le code (#410)

- **Le code d'abord, le schéma ensuite, et jamais dans le même déploiement.**
  `deploy.yml` applique les migrations *avant* de remplacer le worker : entre
  les deux, il s'écoule la build et le déploiement Pages — une à deux minutes
  pendant lesquelles c'est l'**ancien** code qui sert le **nouveau** schéma. Une
  colonne supprimée en même temps que le code qui cesse de la lire disparaît
  donc sous des requêtes encore en vol, et `no such column` est tout ce qu'il
  reste.
- Ce n'est pas une panne de deux minutes, c'est une **déconnexion** — pour les
  apps installées d'avant #872, qui lisent tout statut non-2xx comme un refus
  de la session : le jeton est effacé, et le cache hors-ligne avec lui. Le
  membre se retrouve devant l'écran de connexion d'une app où l'on ne rentre
  que par un code reçu par e-mail. Depuis #872 seul un 401 déconnecte, et ces
  deux minutes ne montrent que des données d'avant. C'est exactement ce que les trente
  jours d'attente de #410 servaient à éviter, et ça se serait produit au
  dernier pas.
- Donc deux PR et deux déploiements : celle qui cesse de lire, puis celle qui
  supprime. La seconde ne se fusionne qu'une fois la première **déployée**, pas
  seulement fusionnée — et le code de la première doit marcher contre les deux
  schémas, ce qui se teste des deux côtés plutôt que ce qui se suppose.
- **Le découpage crée sa propre chausse-trappe.** Entre les deux déploiements,
  les lignes écrites par la première PR prennent les `DEFAULT` de la colonne
  qu'elle ne nomme plus. Un balayage clavé sur ce drapeau — `DELETE ... WHERE
  token_hashed = 0`, ce que l'issue proposait — supprimerait donc précisément
  les sessions créées entre les deux, c'est-à-dire les membres qui se sont
  connectés pendant l'opération. Trier sur ce qui a un sens (`expires_at` : la
  ligne est morte), jamais sur un drapeau que la migration est en train de
  retirer.
- **La forme d'une valeur ne prouve pas sa nature.** Vérifier que tous les
  jetons stockés font 64 caractères hexadécimaux ne dit rien : `randomToken`
  produit exactement la même forme, donc un jeton en clair passe le test. La
  seule preuve est de **rejouer** une valeur lue en base en `Authorization:
  Bearer` et d'obtenir un 401.
