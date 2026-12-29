# Notes de version

Ce fichier est la source des textes que les stores affichent aux membres. Il est
écrit **en français**, du point de vue de quelqu'un qui ouvre l'application — pas
du point de vue du dépôt : un membre ne sait pas ce qu'est un refactoring, et se
moque du numéro de PR.

Une section par version, la plus récente en haut. `## À paraître` recueille ce qui
a touché le binaire depuis la dernière bascule ; elle prend son numéro le jour de
la release.

Le texte d'une version part ensuite dans les trois champs que `eas submit` ne
remplit pas : **Nouveautés de cette version** sur l'App Store, **Éléments à
tester** dans TestFlight, **Notes de version** dans la Play Console. Il n'y va
plus à la main : `node scripts/store-notes.mjs` génère les trois fichiers que
fastlane téléverse, et `mobile/DISTRIBUTION.md` dit comment.

La Play Console n'accepte que 500 caractères, contre 4 000 pour l'App Store. Une
version qui dépasse porte une sous-section `### Play` : le texte court que Play
affichera. C'est un texte **écrit**, pas une troncature — la limite tombe au
milieu d'une phrase, et aucun de ces champs ne se corrige après publication sans
repasser une soumission. Sans cette sous-section, une version trop longue arrête
la release au lieu de partir coupée.

Les versions antérieures à la 1.2.0 sont décrites dans leur issue de release
(#435, #441, #471).

## À paraître

- **Une réponse perdue ne passe plus inaperçue.** Quand une disponibilité, une
  composition ou un score n'a pas pu être enregistré, l'app le dit, remet
  l'ancienne valeur et propose de réessayer. Et une réponse donnée dès
  l'ouverture de l'app est bien envoyée.
- **Une ouverture plus rapide.** L'application ne charge que votre club et vos
  poules, plus les données de tous les clubs.
- **Vos coordonnées restent dans votre club.** E-mail, téléphone et naissance ne
  sont visibles que des membres de vos clubs, tout comme les canaux du club et
  le groupe WhatsApp de chaque équipe.
- **Un derby, une seule carte.** Quand deux équipes de votre club se rencontrent,
  les Journées ne montrent plus le match deux fois : une carte, avec les deux équipes.
- **FFTT | AGR, toujours au même endroit.** Le choix de la fédération ne change plus
  de place ni de taille d'un onglet à l'autre.
- **Récupérer les résultats de la FFTT, plus sûrement.** L'application redemande
  ce que la FFTT n'a pas donné du premier coup, et dit ce qu'elle n'a pas pu lire.
- **Un écran en panne le dit.** Au lieu de se fermer, l'app propose de recharger,
  et nous recevons un rapport technique, qui ne dit pas qui vous êtes.
- **Signaler un problème.** Dans Mon compte, un e-mail à l'équipe de Club Ping,
  avec la version de l'app déjà écrite.
- **Modifier la date et l'heure d'un match.** Sur l'écran du match, un
  administrateur de club change le créneau d'un match à domicile, sans passer
  par le site. Il peut aussi inverser la rencontre, à domicile comme à
  l'extérieur, quand les deux clubs échangent.
- **Toutes les rencontres de la poule.** Sur la fiche d'une équipe, sous le
  classement, les matchs des autres équipes aussi, journée par journée, avec leur date.
  Touchez une rencontre jouée pour voir sa feuille : qui a joué, et le
  vainqueur de chaque partie. À la FFTT comme à l'AGR du Haut-Rhin.
- **Le score arrive avec la feuille.** Ouvrez la feuille d'un match sans
  résultat : son score s'affiche, et s'enregistre pour tout le monde si vous
  dirigez une équipe de la poule.
- **Corriger la composition après le match.** Le capitaine et
  l'administrateur du club peuvent la reprendre une fois le match joué,
  jusqu'à l'import de la feuille officielle.
- **La composition arrive avec le score.** En récupérant un résultat depuis
  la FFTT ou l'AGR, la feuille de match remplit une composition vide et
  corrige celle qui ne dit pas qui a joué, après vous l'avoir montrée.
- **Un résultat officiel ne se modifie plus.** Une fois importés, le score et
  la composition sont verrouillés. Et si l'import contredit ce que vous aviez
  saisi, l'app vous prévient avant de le remplacer.
- **La fiche d'une équipe, plus directe.** Les points de chaque joueur, le
  planning et les matchs dès la section Calendrier, et un balayage pour passer
  d'une équipe du club à l'autre.
- **Composer et Feuille au-dessus des disponibilités.** Sur l'écran d'un
  match, les deux boutons sont côte à côte, sans avoir à descendre.
- **Un match joué, un seul bouton.** « Récupérer depuis la FFTT » (ou l'AGR)
  est maintenant sous le résultat, en haut du match : le score et la
  composition arrivent ensemble. Chaque joueur est
  listé avec son équipe, et celui qui n'en a aucune peut rejoindre l'effectif
  d'une case. La feuille détaillée se lit dans les rencontres de la poule.
- **Modifier l'équipe explique ses absents.** Sous la liste, l'app dit combien
  de licenciés ne sont pas proposés, et pourquoi.
- **La feuille de match garde son ordre.** L'ordre des joueurs et les lettres
  (ABCD ou WXYZ) sont enregistrés. Importer la feuille officielle les remet
  dans le bon ordre, puis les verrouille.
- **Les sélectionnés, cochés dans le planning.** La coche rouge du match
  marque chaque joueur de la composition ; la couleur garde sa réponse.
- **Tous les matchs d'une équipe, d'un coup d'œil.** Une carte courte par
  match : la date, l'adversaire et le score.
- **Une panne du serveur ne vous déconnecte plus.** L'app s'ouvre sur vos
  dernières données, comme sans réseau, au lieu de redemander un code.

## 1.12.0 — 16 décembre 2026

Des résultats complets, et qui a joué, à la FFTT comme à l'AGR.

- **Toute la poule dans le classement.** Importer les résultats ajoute aussi
  les rencontres jouées que votre calendrier n'avait pas — celles entre les
  autres équipes de la poule. Le classement compte enfin chaque match, et
  plus seulement ceux contre votre équipe.
- **Les compositions d'après les feuilles de match.** À l'import des
  résultats, la feuille de chaque rencontre jouée par une équipe que vous
  dirigez remplit sa composition : une composition vide se remplit, une
  composition qui nomme d'autres joueurs vous est montrée et n'est remplacée
  que si vous le demandez. Le brûlage compte donc qui a vraiment joué. À la
  FFTT comme à l'AGR du Haut-Rhin.
- **Qui a joué, à l'AGR aussi.** Sur l'écran d'un match de l'AGR du
  Haut-Rhin, « Voir la feuille de l'AGR » : les joueurs de chaque équipe,
  leur classement et leurs victoires, comparés à la composition — que le
  capitaine peut mettre à jour d'après la feuille.
- Les ententes sont reconnues dans les résultats de la FFTT, même inscrites
  sous l'autre club.
- Le classement montre aussi les victoires, les nuls et les défaites dès
  qu'il a la place : téléphone tourné, ou tablette.

### Play

Des résultats complets, et qui a joué, à la FFTT comme à l'AGR.

- Importer les résultats ajoute les rencontres de la poule qui manquaient :
  le classement compte chaque match.
- Les compositions se remplissent d'après les feuilles de match, FFTT et AGR.
- Qui a joué : la feuille de l'AGR sur l'écran du match.
- Les ententes reconnues dans les résultats de la FFTT.

## 1.11.0 — 14 décembre 2026

Le classement des poules, les résultats de la FFTT et de l'AGR, et ce qu'il
vous reste à faire.

- **Classement de la poule.** Sur la fiche d'une équipe, et depuis Journées
  ou Équipes, le classement de chaque poule FFTT du club, et de chaque poule
  AGR du Haut-Rhin, calculé à partir des scores : points, rencontres jouées,
  parties gagnées et perdues. À l'AGR, avec ses règles : 5 ou 4 points pour
  une victoire selon l'écart, et son départage.
- **Résultats FFTT et AGR.** Dans la saisie du score, « Récupérer depuis la
  FFTT » ou « Récupérer depuis l'AGR » remplit les deux champs avec le score
  publié. Depuis le classement, les résultats de toute la poule s'importent
  d'un coup ; un score qui diffère de celui publié vous est montré, et n'est
  remplacé que si vous le demandez.
- **Qui a joué.** Sur l'écran du match, la feuille de la FFTT : les joueurs
  de chaque équipe, leurs points et leurs victoires, comparés à la
  composition — que le capitaine peut mettre à jour d'après la feuille.
- **À faire.** En tête de l'accueil, pour un capitaine ou un administrateur :
  les compositions à revoir dans la semaine, les matchs joués sans score,
  et pour le club les licences non validées et les licenciés qui n'ont
  jamais ouvert l'app.
- **Aligner un joueur qui a répondu « Non »** reste possible, mais l'app vous
  demande d'abord si sa présence a été confirmée depuis.
- Sur une tablette, Équipes s'ouvre sur votre équipe et Joueurs sur votre
  fiche ; l'écran d'un match et les entraînements passent sur deux colonnes.
- Un joueur sans équipe cette phase le lit sur son accueil, avec les
  journées et les entraînements du club.
- Corrections techniques, et compatibilité avec iOS 27.

Mise à jour du 15 décembre 2026 (sans passer par les magasins) :

- le classement d'une poule montre aussi les victoires, les nuls et les
  défaites dès qu'il a la place : téléphone tourné, ou tablette.

### Play

Le classement des poules, les résultats FFTT et AGR, et ce qu'il vous reste à faire.

- Classement des poules FFTT et AGR du Haut-Rhin, calculé à partir des scores.
- Résultats publiés par la FFTT ou l'AGR, importés en un geste.
- Qui a joué : la feuille de la FFTT, comparée à la composition.
- « À faire » en tête de l'accueil pour les capitaines et les
  administrateurs.
- Une question avant d'aligner un joueur qui a répondu « Non ».
- Corrections techniques.

## 1.10.0 — 28 novembre 2026

Partager une journée, et noter l'app.

- **Partager la journée.** Sur l'écran Journées, l'icône Partager à côté de
  « Journée N » envoie les matchs du club ce jour-là : en texte sur WhatsApp,
  un match par ligne, en lien, ou en affiche à poster en image, avec le logo
  du club. Sur une tablette, le bouton est au bout de la ligne de la saison.
- **Noter Club Ping.** Une ligne dans Compte mène à la fiche de l'app sur
  votre store. L'app vous le propose aussi, rarement, après avoir répondu
  « Oui » pour un match — et plus jamais si vous dites non.
- Corrections techniques.

Mises à jour du 1er décembre 2026 (sans passer par les magasins) :

- l'affiche de la journée remplit toute l'image, au lieu d'une vignette
  dans un coin ;
- sur la carte « Journée N », l'icône Partager ne couvre plus le titre ni
  les dates.

Mises à jour du 10 décembre 2026 (sans passer par les magasins) :

- le score d'un match : le capitaine ou un administrateur du club le saisit
  sur l'écran du match à partir du jour du match, et tout le monde le lit ;
- « Partager la journée » propose aussi les résultats, en texte ou en
  affiche, dès qu'un match a son score ;
- toucher l'adresse d'un match ouvre Google Maps ou Waze quand Plans n'est
  pas sur l'iPhone.

Mises à jour du 11 décembre 2026 (sans passer par les magasins) :

- le score d'un match s'affiche juste sous son titre, avec une icône pour la
  victoire, le nul ou la défaite — sur l'écran du match, sur les cartes des
  Journées et dans la liste des matchs d'une équipe ;
- saisir le score : une ligne par club, et le second se remplit tout seul
  d'après le premier (3 donne 11 quand une rencontre se joue en 14 parties).

### Play

Partager une journée, et noter l'app.

- Partager la journée : depuis l'écran Journées, les matchs du club ce
  jour-là en texte sur WhatsApp, en lien, ou en affiche avec le logo du club.
- Noter Club Ping : une ligne dans Compte, et une demande rare après un
  « Oui » pour un match.
- Corrections techniques.

## 1.9.1 — 22 octobre 2026

La fédération de chaque club, et la liste AGR plus simple à importer.

- **FFTT ou AGR.** Dans le menu du compte, chaque club porte l'étiquette de
  sa fédération — ou des deux.
- **Importer la liste AGR** : les joueurs non classés (« NC ») et les
  classements dames (« 80-D ») sont lus, et « Tout rattacher » relie d'un coup
  les licenciés qui portent le nom d'un membre du club.
- **Feuille de match AGR** : un classement dames est rangé à sa juste place
  (un 60-D joue comme un 75), un non classé après les classés.
- Corrections techniques.

### Play

La fédération de chaque club, et la liste AGR plus simple à importer.

- FFTT ou AGR : l'étiquette de chaque club dans le menu du compte.
- Liste AGR : « NC » et classements dames lus, « Tout rattacher » pour les
  membres du club du même nom.
- Feuille de match AGR : classements dames et non classés à leur place.
- Corrections techniques.

## 1.9.0 — 18 octobre 2026

Partager un match, et toujours savoir sous quel profil on est.

- **Partager un match.** Le bouton Partager, en tête de l'écran d'un match,
  envoie la rencontre sur WhatsApp, copie son lien ou passe par le partage du
  téléphone. Un coéquipier qui touche le lien arrive directement sur le match,
  dans l'app si elle est installée, sous le bon profil — et l'app demande
  lequel quand plusieurs jouent ce match. « Ajouter à mon agenda » est dans le
  même menu.
- **« Ajouter à mon agenda » marche de nouveau**, pour un match comme pour une
  séance d'entraînement : depuis la 1.5.0, il répondait « Impossible d'ouvrir
  le calendrier ».
- **Le club se lit sur l'avatar.** Le logo de votre club est en coin de votre
  photo, en haut de l'écran. Le menu du compte liste « Mes clubs », puis les
  « Profils que vous gérez », le profil ouvert coché.
- **Un profil géré se voit.** En répondant pour votre enfant, un bandeau
  « Vous gérez le profil de… » reste en haut de chaque écran, avec « Revenir à
  mon profil ».
- Une app plus légère sur Android.

### Play

Partager un match, et toujours savoir sous quel profil on est.

- Partager un match : WhatsApp, lien, partage du téléphone ; le lien ouvre le
  match dans l'app, sous le bon profil.
- « Ajouter à mon agenda » marche de nouveau.
- Le logo du club sur l'avatar, et « Profils que vous gérez » dans le menu.
- Sur un profil géré, un bandeau « Revenir à mon profil ».
- Une app plus légère.

## 1.8.0 — 13 octobre 2026

L'AGR à côté de la FFTT, et plusieurs profils derrière une même adresse.

- **Deux fédérations.** Un club peut jouer à la FFTT, à l'AGR, ou aux deux.
  Pour un club des deux, un interrupteur « FFTT | AGR » en tête des Équipes et
  des Journées choisit le championnat ; chaque fédération a ses phases.
  L'accueil s'ouvre sur l'équipe dont le prochain match vient en premier.
- **Les règles de l'AGR.** Les poules s'appellent par leur lettre (« Poule A »),
  la valeur d'un joueur est son classement, la feuille de match prend les
  lettres de l'AGR (A B C D et U V W X, le mieux classé en A ou en V), et le
  brûlage suit son règlement : en composant l'équipe, un joueur qui jouerait
  au-dessus de son équipe affiche « 2/3 au-dessus », et la quatrième rencontre
  est annoncée avant d'enregistrer.
- **Importer la liste des joueurs AGR** depuis son PDF, sur l'onglet Joueurs.
- **Plusieurs profils derrière une adresse** : un parent et son enfant, ou
  quelqu'un qui joue dans deux clubs. Un toucher sur l'avatar, en haut de
  l'écran, montre qui est connecté, mène à « Mon compte » et propose les
  autres profils : un toucher en change, sans nouveau code.
- **Les délégations.** Dans « Mon compte », on donne à quelqu'un l'accès à ses
  profils — un parent pour son enfant ; un administrateur de club peut le faire
  depuis la fiche d'un licencié. Le délégué revient à son propre profil depuis
  le même menu.
- **La note de la poule** (« joue dans la salle du… ») est sur la fiche de
  l'équipe, et les pastilles d'un match abrègent division et poule pour tenir
  sur un téléphone.

Mises à jour du 14 octobre 2026 (sans passer par les magasins) :

- la feuille de match d'une équipe AGR montre le classement seul (« 70 »)
  plutôt que « Classement 70 », qui rognait le nom des joueurs ;
- une photo est celle de la personne, sur tous ses profils : l'en-tête la
  montre aussi pour un profil qui ne joue pas, comme celui de l'administration
  générale.

### Play

L'AGR à côté de la FFTT, et plusieurs profils derrière une même adresse.

- Deux fédérations : un interrupteur « FFTT | AGR » pour un club des deux.
- Les règles de l'AGR : poules par lettre, classement, feuille de match,
  brûlage.
- Import de la liste des joueurs AGR depuis son PDF.
- Un toucher sur l'avatar : qui est connecté, « Mon compte » et les autres
  profils.
- Les délégations : un parent ouvre les profils de son enfant.

## 1.7.0 — 4 octobre 2026

Le planning de toute la phase pour un capitaine, et des feuilles qui tiennent
le téléphone couché.

- **Le planning de la phase.** Depuis « Tous les matchs » d'une équipe, une
  grille joueurs × journées montre la réponse de chacun à chaque match de la
  phase, encadrée quand il figure dans la composition, avec « 5/7 » de oui et
  de sélections par joueur et, par journée, les disponibles et les
  sélectionnés. Un joueur prêté à une autre équipe du club est hachuré, avec
  son badge ; les renforts empruntés tiennent sur une ligne. Couché, toute la
  phase tient ; sur une tablette, la grille s'affiche à côté de la liste.
- **Les feuilles tournent avec le téléphone** et tiennent couchées : elles
  défilent d'où part le doigt, et montent au-dessus du clavier.
- **Balayer vers la droite sur un match** ouvre le match précédent au lieu de
  quitter l'écran.

### Play

Le planning de toute la phase pour un capitaine, et des feuilles qui tiennent
le téléphone couché.

- Le planning de la phase : dispos et sélections de chaque joueur, journée par
  journée, depuis « Tous les matchs ».
- Les feuilles tournent avec le téléphone et montent au-dessus du clavier.
- Balayer vers la droite ouvre le match précédent.

## 1.6.0 — 1er octobre 2026

Les entraînements du club dans l'application, et le lieu de chaque match en un
toucher.

- **Le lieu du match, en entier.** L'écran du match et la carte du prochain
  match de l'accueil montrent la salle, puis son adresse, et un toucher ouvre le
  plan. Sans adresse, c'est la ville du club qui est cherchée. Les salles des
  clubs adverses sont reprises de la FFTT.
- **Le numéro de poule** s'affiche à côté du badge de division, sur la liste et
  la fiche des équipes.

- **Un administrateur de club corrige l'e-mail et le téléphone d'un licencié
  depuis l'application.** La fiche joueur porte désormais une section
  Coordonnées avec son bouton Modifier, y compris pour quelqu'un qui n'en a
  aucune. C'était jusqu'ici réservé au site — or l'e-mail est l'adresse à
  laquelle arrive le code de connexion, donc une erreur y laissait un
  coéquipier à la porte.
- **Les groupes du club.** Bureau, jeunes, loisirs, entraîneurs : un
  administrateur crée les groupes de son club depuis l'onglet Club et y range
  les membres, un membre pouvant être dans plusieurs. Chacun filtre ensuite la
  liste des joueurs par groupe — dans au moins un des groupes choisis, ou dans
  tous — et la fiche d'un joueur dit dans quels groupes il est.
- **L'onglet Club en sections** : aperçu, canaux de communication,
  administrateurs, groupes et compétitions — empilés sur un téléphone, et sur
  une tablette un menu à gauche qui affiche la section choisie. Un
  administrateur y ajoute, modifie et supprime les canaux, désigne ou retire
  un administrateur, et ouvrir un canal demande d'abord, puisqu'on quitte
  l'application.
- **Réserver une compétition à un groupe.** Plutôt que d'exclure ou d'ajouter
  des joueurs un par un, un administrateur réserve une compétition à l'un des
  groupes du club : seuls ses membres des catégories admises sont alors
  proposés dans les compositions. Les joueurs déjà alignés hors du groupe sont
  signalés, et s'y ajoutent d'un geste.
- **L'import des licenciés FFTT** est une icône à côté du champ de recherche
  des joueurs, plutôt qu'un bandeau.
- **Un onglet Entraînements.** Toutes les séances à venir du club, dix par
  dix : les entraînements dirigés, où chacun dit s'il vient, et les créneaux
  libres. Une séance annulée reste affichée avec son motif, et un
  administrateur l'annule ou la rétablit depuis le gymnase.
- **L'accueil dit ce que la semaine tient**, après les matchs : les cinq
  prochaines séances, dirigées et libres mêlées, en carrousel — deux par page
  sur une tablette —, et « Ma disponibilité » sur une séance dirigée, comme
  pour un match.
- **Sur l'accueil d'un membre qui ne joue pas**, chaque prochaine journée
  ouvre les Journées sur elle, et une tablette lui donne toute la largeur,
  comme à un joueur.
- **Une séance dirigée s'ajoute à l'agenda**, seule ou avec toute sa série.
- **Les entraînements du club se gèrent depuis l'onglet Club** : chaque
  créneau et chaque série, avec son horaire, son lieu, son public et ses
  responsables. Un administrateur les crée, les modifie et les supprime ; lui
  et le responsable d'une série dirigée y ajoutent des dates, chaque semaine
  ou cochées sur un calendrier.
- **Le responsable d'une série dirigée** — son encadrant — annule ou rétablit
  une séance depuis l'application, même sans être administrateur du club, et
  retire une date saisie par erreur.
- **Des rappels à la carte.** Mon compte règle séparément les notifications
  des matchs, des entraînements dirigés et des entraînements libres, et le
  délai du rappel, de la veille à une semaine avant. Les dirigés sont activés
  d'office, trois jours avant ; les libres, qui reviennent chaque semaine, ne
  le sont pas. Une séance annulée après son rappel donne lieu à un avis.

### Play

Les entraînements du club dans l'application, et le lieu de chaque match en un toucher.

- Un onglet Entraînements : répondre, voir qui vient, ajouter à l'agenda.
- Des rappels réglables par catégorie.
- Les groupes du club, et les compétitions réservées à un groupe.
- Le lieu du match, avec le plan.

## 1.5.0 — 20 septembre 2026

Mettre son effectif à jour depuis le gymnase, et passer d'un match à l'autre
d'un geste.

- **Les licenciés s'importent depuis la FFTT dans l'application.** La liste du
  club s'ouvre un licencié par carte, qu'on feuillette au doigt : chaque champ
  se coche ou se décoche, et la carte entière s'ignore d'un geste. Un champ en
  tête cherche une licence précise, pour quelqu'un qui vient d'arriver au club
  et lit son numéro à voix haute.
- **Un homonyme déjà au club est proposé plutôt qu'un doublon.** Quand la FFTT
  donne un numéro de licence différent de celui que le club avait noté,
  l'import propose de rattacher les deux au lieu de créer une seconde fiche —
  archives comprises, qui est justement où un doublon dort. Rien n'est
  rattaché tout seul : c'est une question, jamais une réponse.
- **On passe d'un match au suivant d'un balayage.** Depuis les journées, ce
  sont les autres matchs du club ce jour-là ; partout ailleurs, les matchs de
  l'équipe dans sa phase. Des points sous la carte disent où l'on en est.
- **La matrice des journées ouvre ce qu'elle nomme** : un nom ouvre la fiche du
  joueur, un en-tête celle de l'équipe.
- **Une ligne « Résumé » dit ce que la composition tient**, et signale celle
  qui nomme un joueur de trop ou de moins — y compris un joueur aligné depuis
  « Autres joueurs du club », qui n'apparaît dans aucune section.
- **La matrice se lit à la taille du web**, d'un à trois points de plus
  qu'avant sur chaque ligne.
- **Une fiche s'ouvre d'où qu'on vienne** : un tap dans la matrice ouvre la
  même fiche d'équipe que l'onglet Équipes, et un lien reçu ouvre l'écran
  qu'il nomme.
- **Un match joué hier n'est plus annoncé comme celui d'aujourd'hui.** Il
  tenait la tête de « Prochains matchs » jusqu'au dimanche suivant, en
  demandant une disponibilité pour une rencontre déjà jouée.
- **L'accueil ne liste plus que les journées de votre club**, et non le
  calendrier de tous les clubs de la base.
- **Ouvrir l'application sans réseau affiche vos données, et celles de personne
  d'autre** : la mémoire hors ligne est désormais rattachée au membre
  connecté, ce qui compte sur un téléphone que le club se passe.
- Le bandeau « Une mise à jour est disponible » se distingue enfin de
  l'en-tête qu'il surplombe.

### Play

Mettre son effectif à jour depuis le gymnase, et passer d'un match à l'autre
d'un geste.

- Les licenciés s'importent depuis la FFTT, un par carte, avec la recherche
  par numéro de licence.
- Un homonyme déjà au club est proposé plutôt qu'un doublon.
- Un balayage passe d'un match au suivant.
- La matrice des journées ouvre ses noms et résume la composition.
- L'accueil ne liste que les journées de votre club, et un match déjà joué
  n'y est plus annoncé comme prochain.

## 1.4.1 — 14 septembre 2026

- **La fiche d'un licencié indique son brûlage.** L'aperçu rapide et la matrice
  des journées le disaient déjà ; la fiche, non — alors que c'est l'écran qu'on
  ouvre justement pour savoir si on peut aligner quelqu'un.
- **Les champs de recherche s'écrivent droit sur iPhone et iPad.** « Rechercher
  un joueur » s'affichait lettre par lettre, espacée, dans la composition d'une
  équipe, sur la fiche d'une équipe et dans la matrice des journées.
- **Les onglets du bas ont un nom.** VoiceOver annonçait cinq boutons sans
  intitulé ; il lit maintenant Accueil, Club, Équipes, Journées et Joueurs.

### Play

La fiche d'un licencié indique désormais son brûlage, comme le faisaient déjà
l'aperçu rapide et la matrice des journées. Les champs de recherche s'affichent
correctement sur iPhone et iPad, au lieu d'espacer les lettres de leur texte
d'invite. Et les cinq onglets du bas ont un nom pour VoiceOver.

## 1.4.0 — 12 septembre 2026

Être prévenu, et une application qui tient sans réseau.

- L'application prévient désormais sur votre téléphone. Une semaine avant chaque
  match, chaque joueur de l'équipe reçoit une demande de disponibilité — et
  ceux qui rejoignent l'effectif entre-temps la reçoivent aussi.
- Les capitaines sont prévenus quand une disponibilité déjà donnée change dans
  les sept jours qui précèdent le match. Une première réponse ne déclenche rien :
  seul un changement d'avis remonte.
- Une notification ouvre directement le match concerné.
- Mon compte : un interrupteur pour tout couper.
- Ouvrir l'application sans réseau ne vous déconnecte plus. Elle affiche ce
  qu'elle a en mémoire — ce qui est précisément l'usage en salle, où il n'y a
  pas de signal.
- Composer une équipe ne propose plus que les joueurs que la compétition admet,
  sur la matrice des journées comme sur la feuille de match, et signale ceux
  qu'un effectif retient déjà sans qu'ils y soient éligibles.
- L'email et le téléphone d'un joueur se copient d'un geste, sur sa fiche comme
  sur Mon compte. Le numéro ouvre toujours WhatsApp quand on tape dessus.
- L'application signale qu'une mise à jour est disponible.

### Play

Être prévenu, et une application qui tient sans réseau.

- Une demande de disponibilité arrive sur votre téléphone une semaine avant
  chaque match, et les capitaines sont prévenus quand une disponibilité change.
  Un interrupteur dans Mon compte coupe tout.
- Ouvrir l'application sans réseau ne vous déconnecte plus : elle affiche ce
  qu'elle a en mémoire.
- Composer une équipe ne propose que les joueurs que la compétition admet.
- L'email et le téléphone d'un joueur se copient d'un geste.

## 1.3.0 — 9 septembre 2026

Les licences sous les yeux du capitaine.

- Un joueur dont la licence n'est pas validée pour la saison porte un tag **Sans
  licence** partout où son nom apparaît — liste, fiche, effectif d'équipe, feuille
  de composition — et l'aligner affiche un avertissement, au moment de composer
  comme sur une composition déjà enregistrée. Rien n'est interdit : un
  renouvellement en cours reste une affaire de club.
- La fiche d'un joueur affiche sa catégorie d'âge.
- Sur tablette, la matrice des journées montre aussi les autres joueurs du club,
  et plus seulement ceux déjà retenus.
- Les écrans sont dimensionnés avec les polices de la marque, ce qui corrige des
  textes coupés ou décalés d'un ou deux pixels.
- Face ID demande son autorisation en français.

### Play

Les licences sous les yeux du capitaine.

- Un joueur dont la licence n'est pas validée porte un tag « Sans licence »
  partout où son nom apparaît, et l'aligner affiche un avertissement. Rien n'est
  interdit : un renouvellement en cours reste une affaire de club.
- La fiche d'un joueur affiche sa catégorie d'âge.
- Sur tablette, la matrice des journées montre aussi les autres joueurs du club.
- Face ID demande son autorisation en français, et des textes coupés ou décalés
  sont corrigés.

## 1.2.0 — 28 août 2026

L'application sur tablette.

- L'application tourne : plein écran sur iPad, mode paysage, encoches respectées.
- En paysage, la navigation passe le long du bord gauche ; **Équipes** et
  **Joueurs** affichent la fiche à côté de leur liste, sans aller-retour.
- **Journées** devient la grille du web : les joueurs en lignes, deux ou trois
  journées en colonnes, disponibilités et compositions modifiables sur place.
- Le choix d'un joueur écarte les licenciés archivés et se filtre par nom.
- L'en-tête d'une journée décrit les matchs listés en dessous.
- Répondre pour un coéquipier suit la règle des disponibilités.

Sur téléphone, rien ne change : mêmes écrans, même barre en bas, mêmes gestes.

### Play

L'application sur tablette.

- Plein écran sur iPad, mode paysage, encoches respectées.
- En paysage, la navigation passe le long du bord gauche ; **Équipes** et
  **Joueurs** affichent la fiche à côté de leur liste.
- **Journées** devient la grille du web : joueurs en lignes, journées en
  colonnes, disponibilités et compositions modifiables sur place.
- Le choix d'un joueur écarte les licenciés archivés et se filtre par nom.

Sur téléphone, rien ne change.
