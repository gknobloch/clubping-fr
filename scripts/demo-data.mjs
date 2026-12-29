// ---------------------------------------------------------------------------
// The demo club's calendar, re-anchored on today (#520)
//
// `clubping.demo@leskno.fr` is the account App Store and Play reviewers sign
// in with, and the one scripts/store-screenshots.mjs drives. Its club exists
// for those two jobs alone — nobody plays in it.
//
// Its fixtures were written once, with fixed dates, and a calendar with fixed
// dates goes stale by definition. It already had: journée 1 yesterday,
// journée 2 four weeks out, and journée 3 on 18 May 2030 — a date somebody
// picked to keep "prochaines journées" from emptying, which is the same
// problem being patched rather than solved. An App Store reviewer opening the
// app in November should not find a season that ended in September.
//
// So the dates are not data here; the OFFSETS are. Three journées played, one
// this coming week, the rest of the phase a fortnight apart — recomputed from today's date
// every time this runs, which is before a screenshot session and before a
// store review.
//
// It also settles who the account IS: a player (not merely a club_admin, which
// gets a different Accueil entirely — see #522), captain of demo-team-1, and
// named like a person rather than "Démo App Store".
//
// It writes to PRODUCTION, so it refuses to touch anything that is not the
// demo club: see assertDemoOnly. And it prints its plan and changes nothing
// unless given --apply.
//
// `--local` aims it at the local D1 instead — `--persist-to=<dir>` for one kept
// apart — which is how a new screenshot is tried before production is touched
// (#893). The demo club has to exist there: seed.sql, then seed-demo.sql.
// ---------------------------------------------------------------------------

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const DB = 'clubping-fr-prod'

/** The review account, and the only user row this may touch. */
export const DEMO_USER = 'user-appstore-demo'
/**
 * Who the review account is, on screen.
 *
 * It was "Démo App Store", which is a label rather than a person: it appeared
 * as the member's own name on the Accueil card, in the line-up, and beside
 * every availability — and a store listing showing a user called "Démo App
 * Store" advertises test data. Its ten team-mates were always real-looking
 * names (Alex Martin, Léa Moreau, Hugo Girard…); this one was the odd one out.
 *
 * Invented, and deliberately ordinary: it must not name anybody who plays in
 * this league. The licence number continues the demo club's own 9999xxxx
 * series, which no federation issues.
 */
export const DEMO_IDENTITY = {
  firstName: 'Julien',
  lastName: 'Mercier',
  licenseNumber: '99990011',
  /**
   * His classement. Every one of the ten demo players carries one (905 to
   * 1520) and the review account carried none — so the member reading his own
   * Accueil, and the captain at the head of his own squad, were the one line
   * on screen with a blank where a number goes.
   *
   * Points are stated per PHASE (#482's sibling rule, migration 0038), so
   * they are written for the phase the club is moved to — see
   * ACTIVE_PHASE_SQL. Stored as text, as the column is: FFTT sends a string
   * and nothing here does arithmetic on it.
   */
  points: '1491',
}

/** The other players' classements, seed-demo.sql's: stated again every phase. */
export const DEMO_POINTS = {
  'demo-player-1': '1520',
  'demo-player-2': '1390',
  'demo-player-3': '1240',
  'demo-player-4': '1105',
  'demo-player-5': '980',
  'demo-player-6': '1460',
  'demo-player-7': '1315',
  'demo-player-8': '1190',
  'demo-player-9': '1040',
  'demo-player-10': '905',
  [DEMO_USER]: DEMO_IDENTITY.points,
}

/**
 * The phase the demo club plays in: whichever one the FFTT is in now.
 *
 * It used to be read off demo-team-1, so the club stayed in the phase its seed
 * was run in. When phase 2 opened, its teams were in an archived one: the
 * review account had no team « cette phase », and its Accueil was the empty
 * one — for a store reviewer as for the capture. Each federation has its own
 * active phase (#645); the demo club is the FFTT's.
 */
export const ACTIVE_PHASE_SQL =
  "SELECT id FROM phases WHERE status = 'active' AND federation_id = 'fftt'"

/** The team it captains — the one whose next match the Accueil screen shows. */
export const DEMO_TEAM = 'demo-team-1'

/**
 * How the squad answered for the match that is coming up.
 *
 * An empty availability panel — "0 disponibles · 6 sans réponse" — is what the
 * screen looks like when nobody has used the feature, which is the opposite of
 * what a store listing should show. A spread is also the only way to see the
 * three states side by side, and the counts the captain actually reads.
 *
 * The sixth member of the squad is deliberately missing from this map:
 * "sans réponse" is a real state, it is the ABSENCE of a row rather than a
 * value, and the screen has to show it alongside the rest. It is also what
 * makes the count on the card mean something.
 */
export const DEMO_AVAILABILITY = {
  'user-appstore-demo': 'available', // the captain answers for himself first
  'demo-player-1': 'available',
  'demo-player-2': 'available',
  'demo-player-3': 'maybe',
  'demo-player-4': 'unavailable',
  // demo-player-5: rien — sans réponse
}

/**
 * Kick-off. Late afternoon reads better on a screenshot than late evening.
 *
 * Written to the GAMES and to the teams' declared slot both. They are two
 * different facts — a team says when it normally receives, a game says when it
 * is actually played — and the team detail screen shows the *declared* one
 * ("Calendrier : Samedi 17h00"). Setting only the games left that card
 * contradicting every fixture under it.
 */
export const KICK_OFF = '16h00'

/** The day that slot falls on, stated for the same reason as the hour. */
export const KICK_OFF_DAY = 'Samedi'

/**
 * The line-up the captain has already made for the coming match.
 *
 * The three who said yes, plus one borrowed from the second team — which is
 * what "Autres joueurs du club" is for, and the only way a screenshot shows
 * that the picker reaches beyond one squad.
 *
 * Camille Durand has to be one of them for screen 07: two games across the
 * club's teams is what `computeBrulage` counts as burned, and she has them —
 * as anybody who has played most of a phase does.
 */
export const DEMO_LINEUP = [
  'user-appstore-demo', // Julien Mercier — oui
  'demo-player-1', //      Alex Martin — oui
  'demo-player-2', //      Camille Durand — oui
  'demo-player-7', //      Hugo Girard — équipe 2, monté en équipe 1
]

/**
 * What screen 07 says about Camille Durand beyond her name.
 *
 * Her profile is one of the eight store screenshots, and an empty fiche does
 * not demonstrate a fiche. The category is the field
 * #482's whole eligibility rule hangs off, and it is what makes the profile
 * print "Vétéran 40" instead of nothing; the phone number is what puts
 * `PhoneRow` on the screen at all — copy button and WhatsApp both (#503), two
 * affordances that are invisible on a licensee who has no number.
 *
 * The number is in ARCEP's range reserved for fiction (07 99 98 xx xx, the
 * French equivalent of 555-0100): this image goes on a public store listing,
 * and an invented-looking number is not the same thing as an unallocated one.
 * Written with the spaces it should be read with — `PhoneRow` prints the
 * string verbatim and strips non-digits itself for the wa.me link.
 *
 * A category belongs to a SEASON, not to a licensee (#482, migration 0050), so
 * the row is keyed on the active season — looked up here rather than written
 * down, since "27" is this August's answer and not next August's.
 */
export const DEMO_PROFILE = {
  'demo-player-2': { category: 'V40', phone: '+33 7 99 98 12 34' },
}

/**
 * When each demo member last opened the app, in DAYS AGO.
 *
 * Offsets, like the calendar and for the same reason — a stored timestamp is
 * stale the week after it is written, and "Jamais connecté" is what an absent
 * one renders as.
 *
 * Which was the whole problem: every licensee but the review account carried
 * no visit, so the Joueurs list read as eleven people who have never opened
 * the app — an advertisement for a club that does not use it. The spread is
 * what a live club looks like: somebody today, somebody yesterday, somebody a
 * fortnight ago.
 *
 * Under 28 days on purpose. Past that `src/lib/lastSeen.ts` stops saying
 * "il y a N semaines" and prints a bare date, which reads as a record rather
 * than as activity.
 */
export const DEMO_LAST_SEEN = {
  'user-appstore-demo': 0, //  Julien Mercier — aujourd'hui
  'demo-player-1': 0, //       Alex Martin
  'demo-player-2': 1, //       Camille Durand — hier
  'demo-player-3': 2, //       Sam Petit
  'demo-player-4': 3, //       Léa Moreau
  'demo-player-5': 6, //       Noah Fontaine
  'demo-player-6': 8, //       Jade Robert — « il y a 1 semaine »
  'demo-player-7': 1, //       Hugo Girard
  'demo-player-8': 4, //       Manon Bonnet
  'demo-player-9': 11, //      Louis Dupont
  'demo-player-10': 16, //     Emma Lambert — « il y a 2 semaines »
}

/** The journée whose match the Accueil hero card shows: the one coming up. */
export const UPCOMING_JOURNEE = 4

/**
 * Who played what is behind us, journée by journée — demo-team-1.
 *
 * Declared rather than inherited, for the reason the dates are (#520): what
 * this script does not state drifts, and nobody notices, because four names
 * and five names look alike. `seed-demo.sql` puts four players on
 * `demo-g-1-1`; production had five, so the journées matrix printed
 * « Résumé — Compo 5/4 » in red onto both store listings — the impossible
 * line-up that #583 added that row to catch (#598).
 *
 * Three journées, not one (#893): a classement after a single one is eight
 * teams told apart by nothing. Four players each, because that is what the
 * division asks for, and they rotate, because a squad of six does.
 *
 * - **The review account** plays all three, so « Matchs joués » on the first
 *   screen of the listing says he plays the matches he captains.
 * - **Camille Durand** plays two, which is what burns her: her badge is the
 *   subject of screenshot 07.
 * - **Noah Fontaine** plays none — see LENT.
 */
export const DEMO_PLAYED_LINEUPS = {
  1: ['user-appstore-demo', 'demo-player-2', 'demo-player-3', 'demo-player-4'],
  2: ['user-appstore-demo', 'demo-player-1', 'demo-player-2', 'demo-player-3'],
  3: ['user-appstore-demo', 'demo-player-1', 'demo-player-3', 'demo-player-4'],
}

/** The journées already played — the club's past, and its classements. */
export const PLAYED_JOURNEES = Object.keys(DEMO_PLAYED_LINEUPS).map(Number)

/** The demo club itself — the key every club-wide statement below is pinned to. */
export const DEMO_CLUB = 'demo-club'
/**
 * Its name, stated like the rest. Short on purpose (#893): « Club Démo
 * Pongiste 2 » was cut off in the classement a tablet draws, on a store image.
 */
export const DEMO_CLUB_NAME = 'Démo TT'

/**
 * How many journées the demo phase holds (#634).
 *
 * The planning de la phase (#623) reads the WHOLE phase for one team, and the
 * three it started with read as a stub — screenshot 09 is that grid. Seven is
 * what a real FFTT phase plays: a poule of eight, each opponent once (#893).
 */
export const JOURNEES = 7

/**
 * The clubs the demo club meets. Invented, and none of them called « Démo »:
 * in a real poule nothing but its own line tells a club apart.
 *
 * The first three are seed-demo.sql's; the others are written by this script,
 * which is how a poule already in production grows from four teams to eight.
 *
 * The halls (#611, #613): the coming match is AWAY — at ASTT Delta — and the
 * Accueil card and the match screen show where it is played, the home club's
 * address. With none, both fell back to a town read out of the club's name,
 * which is no town.
 */
export const DEMO_OPPONENTS = [
  { letter: 'a', name: 'Alpha TT', hall: 'Salle Alpha', street: '14 rue du Stade' },
  { letter: 'b', name: 'Bravo PPC', hall: 'Gymnase Bravo', street: '8 avenue des Sports' },
  { letter: 'c', name: 'CTT Charlie', hall: 'Complexe Charlie', street: '3 allée des Tilleuls' },
  { letter: 'd', name: 'ASTT Delta', hall: 'Halle Delta', street: '21 rue des Raquettes' },
  { letter: 'e', name: 'Echo TT', hall: 'Salle Echo', street: '5 place du Filet' },
  { letter: 'f', name: 'TTC Foxtrot', hall: 'Gymnase Foxtrot', street: '12 chemin du Rebond' },
  { letter: 'k', name: 'Kilo PPC', hall: 'Complexe Kilo', street: '9 rue du Service' },
  { letter: 'o', name: 'Oscar TT', hall: 'Salle Oscar', street: '2 rue de la Balle' },
  { letter: 's', name: 'CTT Sierra', hall: 'Gymnase Sierra', street: '17 avenue du Top-Spin' },
  { letter: 't', name: 'AS Tango TT', hall: 'Halle Tango', street: '6 impasse du Lob' },
]

/** Every club of the demo poules, the numbers continuing seed-demo.sql's. */
export const DEMO_CLUBS = [
  { id: DEMO_CLUB, affiliationNumber: '09990001', name: DEMO_CLUB_NAME },
  ...DEMO_OPPONENTS.map(({ letter, name }, i) => ({
    id: `demo-club-adv-${letter}`, affiliationNumber: String(9990002 + i).padStart(8, '0'), name,
  })),
]

/** The opposing teams of a poule, from (club, team number) pairs. */
const opposing = (poule, teams) =>
  teams.map(([letter, number]) => ({
    id: `demo-opp-${letter}${poule}`, clubId: `demo-club-adv-${letter}`, number,
  }))

/**
 * The two poules the demo club plays in, who it meets, and what the journées
 * played ended on — home first, as every score is stored (#793).
 *
 * `opponents` is in the order the club meets them, one a journée. Mixed the
 * way real poules are: a club's second or third team plays the first team of
 * another, four clubs are in both poules — with a lower team in the lower
 * division — and three are in one only.
 *
 * `scores[n]` holds the four matches of journée n, in `demoFixtures`' order:
 * the club's own, then the three between its opponents. All of them, because a
 * classement counts the whole poule (#806): with the club's matches alone,
 * most opponents would not have played at all. Fourteen parties a match, what
 * four players make (#801). And chosen so nobody shares a rank, the club wins,
 * draws and loses somewhere, and journée 3 — the poster of screenshot 12 — is
 * not two identical victories.
 *
 * The fixtures are DERIVED from this rather than read back from the database:
 * a calendar that is only updated can never grow. The club receives on odd
 * journées, which keeps the first three as the database already held them
 * for demo-team-1 (at home to Alpha, away at Bravo, at home to Charlie).
 */
export const DEMO_POULES = [
  {
    key: '1',
    divisionId: 'demo-div-1',
    groupId: 'demo-grp-1',
    teamId: 'demo-team-1',
    opponents: opposing('1', [['a', 2], ['b', 1], ['c', 3], ['d', 1], ['e', 2], ['f', 1], ['k', 1]]),
    // Premier, à égalité de points avec Delta — le prochain adversaire.
    scores: {
      1: [[9, 5], [8, 6], [6, 8], [9, 5]],
      2: [[7, 7], [5, 9], [7, 7], [7, 7]],
      3: [[10, 4], [8, 6], [8, 6], [10, 4]],
    },
  },
  {
    key: '2',
    divisionId: 'demo-div-2',
    groupId: 'demo-grp-2',
    teamId: 'demo-team-2',
    opponents: opposing('2', [['o', 1], ['a', 3], ['s', 2], ['b', 2], ['t', 1], ['d', 3], ['c', 4]]),
    // Quatrième : une défaite, une victoire, un nul.
    scores: {
      1: [[6, 8], [9, 5], [7, 7], [6, 8]],
      2: [[5, 9], [6, 8], [6, 8], [10, 4]],
      3: [[7, 7], [4, 10], [9, 5], [8, 6]],
    },
  },
]

/**
 * How demo-team-1 answered for the rest of the phase (#634): the journées to
 * come after this week's, and, for those played, whoever did not play.
 *
 * This is what the planning de la phase prints, row by row, so it is written
 * the way a real squad answers: nearly everybody for the next fortnight,
 * fewer the further out, and nobody yet for the last one but the captain and
 * one hesitant player. A grid of seven full columns would read as invented; a
 * grid of four empty ones would read as unused.
 *
 * The played ones state their two non-players as well. Leaving them without a
 * row made a played match print « sans réponse » for two of its six, which
 * reads as a squad nobody asked.
 */
export const PHASE_AVAILABILITY = {
  1: {
    'demo-player-1': 'unavailable', // Alex Martin — absent ce jour-là
    'demo-player-5': 'available', //   Noah Fontaine — disponible, pas retenu
  },
  2: {
    'demo-player-4': 'unavailable',
    'demo-player-5': 'maybe',
  },
  3: {
    'demo-player-2': 'unavailable',
    'demo-player-5': 'available',
  },
  5: {
    'user-appstore-demo': 'available',
    'demo-player-1': 'available',
    'demo-player-2': 'maybe',
    'demo-player-3': 'available',
    'demo-player-4': 'available',
    'demo-player-5': 'available', // …and lent to team 2 that day, see LENT
  },
  6: {
    'user-appstore-demo': 'available',
    'demo-player-1': 'available',
    'demo-player-2': 'available',
    'demo-player-3': 'unavailable',
  },
  7: {
    'user-appstore-demo': 'available',
    'demo-player-1': 'maybe',
  },
}

/**
 * A team-1 player that team 2 fields, so the planning shows its hatched
 * « En renfort » cell (#623) — with its yes still under the hatching.
 *
 * Noah Fontaine, because he has not played for team 1 at all: two matches
 * there and the rule would not let him come down (`isPlayerEligibleForTeam`).
 *
 * And lent for a reason (#636): Hugo Girard, of team 2's own four, said no
 * for that journée — an answer somebody once entered by hand, kept, and now
 * stated. The first version of this line-up named him anyway, which put a
 * « non » inside a composition. Everybody fielded answers yes, Noah on team
 * 2's match as well as on his own team's: the match screen of either reads
 * the answer filed on its own fixture.
 */
export const LENT = {
  journee: 5,
  teamId: 'demo-team-2',
  lineup: ['demo-player-5', 'demo-player-6', 'demo-player-8', 'demo-player-9'],
  absent: 'demo-player-7',
}

/**
 * Team 2's own line-ups (#636) — four each, what its division asks for.
 *
 * Never stated until #636, and production held three on the journée played:
 * the journées matrix, which is screenshot 08 on a tablet, prints a line-up
 * short of its division as « Compo 3/4 » in red — the error #598 corrected for
 * team 1, still there for its neighbour.
 *
 * The coming journée too (#893). Left out, the review account — who
 * administers the club — was asked for it by « À faire », above his own match
 * on the first screen of the listing. Without Hugo Girard, whom team 1 fields
 * that day: one player, one team a journée.
 */
export const TEAM2_LINEUPS = {
  1: ['demo-player-6', 'demo-player-7', 'demo-player-8', 'demo-player-9'],
  2: ['demo-player-6', 'demo-player-7', 'demo-player-8', 'demo-player-10'],
  3: ['demo-player-6', 'demo-player-7', 'demo-player-9', 'demo-player-10'],
  4: ['demo-player-6', 'demo-player-8', 'demo-player-9', 'demo-player-10'],
}

/**
 * The halls, one per club — the opponents' are explained at DEMO_OPPONENTS.
 *
 * The demo club's own was entered by hand once; it is stated here like
 * everything else, so it cannot drift away from what the screenshots assume.
 *
 * A town that does not exist, on purpose — the same reason Camille Durand's
 * number is in ARCEP's fiction range: a tap on the address opens a map, and
 * these go on a public listing. A real street in a real town is somebody's
 * front door.
 */
export const DEMO_ADDRESSES = [
  { id: 'demo-addr-1', clubId: DEMO_CLUB, label: 'Gymnase Démo', street: '1 rue de la Démonstration' },
  ...DEMO_OPPONENTS.map(({ letter, hall, street }) => ({
    id: `demo-addr-adv-${letter}`, clubId: `demo-club-adv-${letter}`, label: hall, street,
  })),
].map((a) => ({ ...a, postalCode: '68000', city: 'Démoville' }))

/**
 * The club's trainings (#608, #634) — the subject of screenshot 10, and of the
 * carousel the Accueil grows under the matches.
 *
 * Both kinds, because the list's whole point is that they read differently: a
 * free slot that simply holds every Tuesday, and a coached series whose
 * sessions are dated, answered, and sometimes called off.
 *
 * The audience is the whole club (`[]`, #602's rule), not one of the groups
 * somebody created by hand: the review account has to be expected, or the
 * guided card has no « Ma disponibilité » on it, and a group's membership is
 * not something this script states.
 *
 * Alex Martin runs the coached series — a coach is rarely an admin, which is
 * why `managerIds` exists at all.
 */
export const DEMO_TRAININGS = [
  {
    id: 'demo-training-libre',
    kind: 'regular',
    displayName: 'Entraînement libre',
    weekday: 2, // mardi
    startTime: '20:00',
    endTime: '22:00',
    managerIds: [],
  },
  {
    id: 'demo-training-dirige',
    kind: 'guided',
    displayName: 'Entraînement dirigé',
    weekday: null,
    startTime: '18:30',
    endTime: '20:00',
    managerIds: ['demo-player-1'],
  },
]

/** The coached series' day — a Thursday, two days before the matches. */
export const GUIDED_WEEKDAY = 4

/** How many Thursdays ahead the coached series is dated. */
export const GUIDED_SESSIONS = 8

/**
 * Which of those sessions is called off, and why (#608: cancelled is not
 * deleted — it stays listed, struck through, with its reason).
 *
 * The second, so it sits inside the first screen of the list rather than below
 * the fold, and is not the very next one, whose card carries the answers.
 */
export const CANCELLED_SESSION = { index: 1, note: 'Salle prise pour le tournoi du club' }

/**
 * Who answered for the next two sessions held. « Sans réponse » is the absence
 * of a row here as for a match, and the tally only counts the expected — so a
 * few answers out of a club is what a real Thursday looks like.
 */
export const GUIDED_ANSWERS = [
  {
    'user-appstore-demo': 'available',
    'demo-player-1': 'available',
    'demo-player-2': 'maybe',
    'demo-player-3': 'available',
    'demo-player-8': 'unavailable',
  },
  {
    'user-appstore-demo': 'available',
    'demo-player-4': 'available',
  },
]

// ---------------------------------------------------------------------------
// Pure — the offsets, which are the actual subject
// ---------------------------------------------------------------------------

/**
 * Today on the HOST's calendar, not in UTC.
 *
 * `toISOString()` converts first, so a run between midnight and 2 a.m. in
 * France anchored everything on yesterday — the same mistake `todayIso()`
 * exists to avoid in the app (#561). Run on a Saturday night, that is the
 * difference between this week's match and next week's.
 */
export function localToday(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** ISO date `days` away from `from`, in UTC so no timezone can shift the day. */
export function shiftDate(from, days) {
  const d = new Date(`${from}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The next Saturday strictly after `today` — 1 to 7 days out.
 *
 * Saturday because that is when this league plays, and "strictly after" so
 * running this ON a Saturday anchors the coming one rather than declaring
 * today's match still to come.
 */
export function nextSaturday(today) {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay() // 0 = Sunday, 6 = Saturday
  return shiftDate(today, ((6 - dow + 7) % 7) || 7)
}

/**
 * What date each journée should carry, given today.
 *
 * UPCOMING_JOURNEE is the one everything is arranged around: inside the coming
 * week, so the Accueil screen shows its hero card, the availability prompts
 * mean something, and a captain has a line-up worth composing. The journées
 * played are behind it, so the season has a past, and the rest of the phase a
 * fortnight apart after it, so it has a future.
 */
export function journeeDates(today) {
  const coming = nextSaturday(today)
  const dates = {}
  for (let n = 1; n <= JOURNEES; n++) dates[n] = shiftDate(coming, 14 * (n - UPCOMING_JOURNEE))
  return dates
}

/**
 * Every fixture of the demo phase, both poules — see DEMO_POULES: the club's
 * own (`own`), and the three its opponents play that journée (#893).
 *
 * The usual round-robin: the club meets opponent i, and the others pair off
 * around it, i + k with i − k. Who receives alternates with k, so nobody plays
 * three journées running at home.
 *
 * Ids follow what the database already holds (`demo-md-1-2`, `demo-g-1-2`),
 * so a run upserts those onto themselves and the rest are new rows.
 */
export function demoFixtures() {
  return DEMO_POULES.flatMap((p) =>
    Array.from({ length: JOURNEES }, (_, i) => {
      const number = i + 1
      const opponent = (shift) => p.opponents[(i + shift + p.opponents.length) % p.opponents.length].id
      const matches = [
        number % 2 === 1 ? [p.teamId, opponent(0)] : [opponent(0), p.teamId],
        [opponent(1), opponent(-1)],
        [opponent(-2), opponent(2)],
        [opponent(3), opponent(-3)],
      ]
      return matches.map(([homeTeamId, awayTeamId], m) => ({
        poule: p.key,
        number,
        own: m === 0,
        groupId: p.groupId,
        matchDayId: `demo-md-${p.key}-${number}`,
        gameId: `demo-g-${p.key}-${number}${m === 0 ? '' : `-adv${m}`}`,
        homeTeamId,
        awayTeamId,
        score: p.scores[number]?.[m] ?? null,
      }))
    }).flat(),
  )
}

/**
 * Every line-up and every answer the demo phase holds, by fixture — all there
 * is, since the statements below clear these fixtures first.
 */
export function demoLineupsAndAnswers() {
  const gameId = (poule, number) => `demo-g-${poule}-${number}`
  const saidYes = (players) => Object.fromEntries(players.map((id) => [id, 'available']))
  const lineups = [
    ...PLAYED_JOURNEES.map((n) => [gameId('1', n), DEMO_TEAM, DEMO_PLAYED_LINEUPS[n]]),
    [gameId('1', UPCOMING_JOURNEE), DEMO_TEAM, DEMO_LINEUP],
    ...Object.entries(TEAM2_LINEUPS).map(([n, players]) => [gameId('2', n), LENT.teamId, players]),
    [gameId('2', LENT.journee), LENT.teamId, LENT.lineup],
  ].map(([game, teamId, playerIds]) => ({ gameId: game, teamId, playerIds }))

  // Whoever played said yes, which is the only story a finished fixture tells.
  const answers = [
    ...Object.entries(PHASE_AVAILABILITY).map(([n, given]) => [
      gameId('1', n), { ...saidYes(DEMO_PLAYED_LINEUPS[n] ?? []), ...given },
    ]),
    [gameId('1', UPCOMING_JOURNEE), DEMO_AVAILABILITY],
    ...Object.entries(TEAM2_LINEUPS).map(([n, players]) => [gameId('2', n), saidYes(players)]),
    [gameId('2', LENT.journee), { ...saidYes(LENT.lineup), [LENT.absent]: 'unavailable' }],
  ].flatMap(([game, given]) =>
    Object.entries(given).map(([playerId, status]) => ({ gameId: game, playerId, status })),
  )
  return { lineups, answers }
}

/**
 * The coached series' dates: the next GUIDED_SESSIONS Thursdays strictly
 * after today. Strictly, for the reason `nextSaturday` is: a session dated
 * today is half over by the time anybody looks.
 */
export function guidedDates(today) {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay() || 7 // ISO: 1 = lundi … 7 = dimanche
  const first = shiftDate(today, ((GUIDED_WEEKDAY - dow + 7) % 7) || 7)
  return Array.from({ length: GUIDED_SESSIONS }, (_, i) => shiftDate(first, 7 * i))
}

/** Nothing outside the demo club is this script's business. */
export function isDemoId(id) {
  return typeof id === 'string' && (id.startsWith('demo-') || id === DEMO_USER)
}

/**
 * Throws unless every id a statement names belongs to the demo club.
 *
 * This runs against production. The guard is not a formality: a mistyped
 * prefix here rewrites a real club's calendar, and the people it would
 * confuse are playing actual matches.
 */
export function assertDemoOnly(ids) {
  const foreign = ids.filter((id) => !isDemoId(id))
  if (foreign.length) {
    throw new Error(`Refus d'écrire hors du club de démo : ${foreign.join(', ')}`)
  }
}

// ---------------------------------------------------------------------------
// D1
// ---------------------------------------------------------------------------

/**
 * What to do when wrangler cannot reach Cloudflare, or null when the failure
 * is something else.
 *
 * The script runs wrangler with its output piped, so wrangler counts as
 * non-interactive and cannot open a browser to sign in: an expired or missing
 * `wrangler login` surfaces as a demand for CLOUDFLARE_API_TOKEN, buried in a
 * forty-line stack trace. It happened on the very first query of a release
 * run — a read, so nothing had been written — and the trace said nothing about
 * the one command that fixes it.
 */
export function wranglerAuthHint(output) {
  if (!/CLOUDFLARE_API_TOKEN|wrangler login|not authenticated|not logged in/i.test(output)) return null
  return (
    "wrangler n'est pas connecté à Cloudflare. Lancez `npx wrangler login` " +
    '(puis `npx wrangler whoami` pour vérifier), ou exportez CLOUDFLARE_API_TOKEN, ' +
    'et relancez. Rien n’a été écrit.'
  )
}

/** A wrangler failure, already worded for whoever runs the script. */
class WranglerError extends Error {}

function wrangler(args) {
  try {
    return execFileSync('npx', ['wrangler', ...args], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    const output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`
    throw new WranglerError(wranglerAuthHint(output) ?? `wrangler a échoué :\n${output.trim().slice(-1200)}`)
  }
}

/** Which database: production, or a local one to try things in. */
function databaseFlags(argv) {
  if (!argv.includes('--local')) return ['--remote']
  const dir = argv.find((a) => a.startsWith('--persist-to='))
  return ['--local', ...(dir ? ['--persist-to', path.resolve(dir.slice('--persist-to='.length))] : [])]
}

function query(sql, database) {
  const out = wrangler(['d1', 'execute', DB, ...database, '--json', '--command', sql])
  // wrangler prints a banner before the JSON.
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== '[') continue
    try {
      return new JSONDecoderShim().decode(out.slice(i))[0].results
    } catch {
      /* keep looking */
    }
  }
  throw new Error(`Réponse D1 illisible :\n${out.slice(-600)}`)
}

/** JSON.parse cannot stop at the end of a value; this finds where it ends. */
class JSONDecoderShim {
  decode(text) {
    for (let end = text.length; end > 0; end--) {
      try {
        return JSON.parse(text.slice(0, end))
      } catch {
        /* shrink */
      }
    }
    throw new Error('no JSON')
  }
}

const sqlStr = (v) => `'${String(v).replace(/'/g, "''")}'`

/**
 * Every statement a run sends, from the few things read off the database: the
 * active phase and season, and the team's squad. Apart from `main` so a test
 * can run them against the real schema (#893).
 */
export function demoStatements({ today, phaseId, seasonId, roster }) {
  const dates = journeeDates(today)
  const fixtures = demoFixtures()
  const { lineups, answers } = demoLineupsAndAnswers()
  const gameIds = fixtures.map((f) => sqlStr(f.gameId)).join(', ')
  const sessionDates = guidedDates(today)
  const guided = DEMO_TRAININGS.find((t) => t.kind === 'guided')
  // The coached series' sessions held — the ones an answer can attach to.
  const heldDates = sessionDates.filter((_, i) => i !== CANCELLED_SESSION.index)
  const newRoster = roster.includes(DEMO_USER) ? roster : [...roster, DEMO_USER]

  // Here, where the writing is decided, so nothing can be sent unchecked.
  assertDemoOnly([
    ...fixtures.flatMap((f) => [f.gameId, f.matchDayId, f.groupId, f.homeTeamId, f.awayTeamId]),
    ...lineups.flatMap((l) => [l.gameId, l.teamId, ...l.playerIds]),
    ...answers.flatMap((a) => [a.gameId, a.playerId]),
    ...Object.keys(DEMO_PROFILE),
    ...Object.keys(DEMO_POINTS),
    ...Object.keys(DEMO_LAST_SEEN),
    ...DEMO_CLUBS.map((c) => c.id),
    ...DEMO_POULES.flatMap((p) => [p.divisionId, p.groupId, p.teamId, ...p.opponents.flatMap((o) => [o.id, o.clubId])]),
    ...DEMO_ADDRESSES.flatMap((a) => [a.id, a.clubId]),
    ...DEMO_TRAININGS.flatMap((t) => [t.id, ...t.managerIds]),
    ...GUIDED_ANSWERS.flatMap((given) => Object.keys(given)),
    DEMO_CLUB,
    DEMO_TEAM,
    DEMO_USER,
  ])

  return [
    // The poules themselves: eight teams each, four of them unknown to a
    // database from before #893. The club's name too — see DEMO_CLUB_NAME.
    `INSERT INTO clubs (id, affiliation_number, display_name, is_archived) VALUES ` +
      DEMO_CLUBS.map((c) => `(${sqlStr(c.id)}, ${sqlStr(c.affiliationNumber)}, ${sqlStr(c.name)}, 0)`).join(', ') +
      ` ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`,
    // Into the active phase, divisions and teams together: a division is of one
    // phase, and a team of its division's. The poules follow their division, and
    // the calendar its poules.
    `UPDATE divisions SET phase_id = ${sqlStr(phaseId)} ` +
      `WHERE id IN (${DEMO_POULES.map((p) => sqlStr(p.divisionId)).join(', ')})`,
    `UPDATE teams SET phase_id = ${sqlStr(phaseId)} ` +
      `WHERE id IN (${DEMO_POULES.map((p) => sqlStr(p.teamId)).join(', ')})`,
    // No squad and no captain, like any opponent a calendar brought in.
    `INSERT INTO teams (id, club_id, phase_id, number, group_id) VALUES ` +
      DEMO_POULES.flatMap((p) =>
        p.opponents.map((o) =>
          `(${[o.id, o.clubId, phaseId].map(sqlStr).join(', ')}, ${o.number}, ${sqlStr(p.groupId)})`),
      ).join(', ') +
      ` ON CONFLICT(id) DO UPDATE SET phase_id = excluded.phase_id, number = excluded.number, group_id = excluded.group_id`,
    ...DEMO_POULES.map(
      (p) =>
        `UPDATE groups SET team_ids = ${sqlStr(JSON.stringify([p.teamId, ...p.opponents.map((o) => o.id)]))} ` +
        `WHERE id = ${sqlStr(p.groupId)}`,
    ),
    // Upserted, not updated: journées 4 to 7 were not in the seed, nor the
    // opponents' own matches before #893, and a calendar that is only ever
    // updated can never grow.
    `INSERT INTO match_days (id, group_id, number, date) VALUES ` +
      fixtures.filter((f) => f.own).map(
        (f) => `(${sqlStr(f.matchDayId)}, ${sqlStr(f.groupId)}, ${f.number}, ${sqlStr(dates[f.number])})`,
      ).join(', ') +
      ` ON CONFLICT(id) DO UPDATE SET group_id = excluded.group_id, number = excluded.number, date = excluded.date`,
    // The score with it (#893), and its absence just as much: a result somebody
    // tried out on a match to come would otherwise stay there.
    `INSERT INTO games (id, match_day_id, home_team_id, away_team_id, time, date, home_score, away_score) VALUES ` +
      fixtures.map(
        (f) =>
          `(${sqlStr(f.gameId)}, ${sqlStr(f.matchDayId)}, ${sqlStr(f.homeTeamId)}, ${sqlStr(f.awayTeamId)}, ` +
          `${sqlStr(KICK_OFF)}, ${sqlStr(dates[f.number])}, ${f.score?.[0] ?? 'NULL'}, ${f.score?.[1] ?? 'NULL'})`,
      ).join(', ') +
      ` ON CONFLICT(id) DO UPDATE SET match_day_id = excluded.match_day_id, ` +
      `home_team_id = excluded.home_team_id, away_team_id = excluded.away_team_id, ` +
      `time = excluded.time, date = excluded.date, home_score = excluded.home_score, ` +
      `away_score = excluded.away_score, forfeit = NULL, penalty = 0, score_imported = 0`,
    // The reviewer's account is a club_admin with no team, so the Accueil
    // screen had no match to show and no line-up to compose. Being captain of
    // demo-team-1 is what puts the hero card on the first screen they see.
    `UPDATE teams SET player_ids = ${sqlStr(JSON.stringify(newRoster))}, captain_id = ${sqlStr(DEMO_USER)} WHERE id = ${sqlStr(DEMO_TEAM)}`,
    // …and being a PLAYER is what decides which Accueil they get at all.
    // `isPlayer` gates the whole hero-card view (app/(tabs)/index.tsx); with
    // is_player = 0 the account fell through to the generic non-player screen,
    // which lists upcoming journées from every club in the database — so the
    // first screenshot showed four other clubs' fixtures. See #522.
    `UPDATE users SET is_player = 1 WHERE id = ${sqlStr(DEMO_USER)}`,
    // A name, not a label — see DEMO_IDENTITY. The licence is the profile's…
    `UPDATE users SET license_number = ${sqlStr(DEMO_IDENTITY.licenseNumber)} WHERE id = ${sqlStr(DEMO_USER)}`,
    // …and the name the PERSON's (#655): `users` has carried none since 0067.
    `UPDATE people SET first_name = ${sqlStr(DEMO_IDENTITY.firstName)}, ` +
      `last_name = ${sqlStr(DEMO_IDENTITY.lastName)} ` +
      `WHERE id = (SELECT person_id FROM users WHERE id = ${sqlStr(DEMO_USER)})`,
    // Keyed (phase_id, player_id) since 0038: everybody's, or a new phase
    // leaves the whole squad without a classement.
    `INSERT INTO player_phase_points (phase_id, player_id, points) VALUES ` +
      Object.entries(DEMO_POINTS)
        .map(([playerId, points]) => `(${sqlStr(phaseId)}, ${sqlStr(playerId)}, ${sqlStr(points)})`).join(', ') +
      ` ON CONFLICT(phase_id, player_id) DO UPDATE SET points = excluded.points`,
    // Line-ups and answers, rewritten rather than merged: re-running cannot
    // accumulate a state nobody chose, a composition somebody tried out by hand
    // does not survive into a screenshot, and whoever is left silent stays so.
    `DELETE FROM game_availabilities WHERE game_id IN (${gameIds})`,
    `INSERT INTO game_availabilities (game_id, player_id, status, overridden_by) VALUES ` +
      answers.map((a) => `(${sqlStr(a.gameId)}, ${sqlStr(a.playerId)}, ${sqlStr(a.status)}, NULL)`).join(', '),
    `DELETE FROM game_selections WHERE game_id IN (${gameIds})`,
    `INSERT INTO game_selections (game_id, team_id, player_ids) VALUES ` +
      lineups.map((l) => `(${sqlStr(l.gameId)}, ${sqlStr(l.teamId)}, ${sqlStr(JSON.stringify(l.playerIds))})`).join(', '),
    // The halls — see DEMO_ADDRESSES. One per club, so each is its default.
    ...DEMO_ADDRESSES.map(
      (a) =>
        `INSERT INTO club_addresses (id, club_id, label, street, postal_code, city, is_default) ` +
        `VALUES (${sqlStr(a.id)}, ${sqlStr(a.clubId)}, ${sqlStr(a.label)}, ${sqlStr(a.street)}, ` +
        `${sqlStr(a.postalCode)}, ${sqlStr(a.city)}, 1) ` +
        `ON CONFLICT(id) DO UPDATE SET club_id = excluded.club_id, label = excluded.label, ` +
        `street = excluded.street, postal_code = excluded.postal_code, city = excluded.city, ` +
        `is_default = excluded.is_default`,
    ),
    // The trainings — see DEMO_TRAININGS. The club's whole set is stated, so
    // whatever else it holds goes: sessions and answers first, explicitly,
    // rather than trusting the cascade to be switched on. Pinned to the demo
    // club by its id in every WHERE, which is what assertDemoOnly checked.
    `DELETE FROM training_availabilities WHERE training_id IN ` +
      `(SELECT id FROM trainings WHERE club_id = ${sqlStr(DEMO_CLUB)})`,
    `DELETE FROM training_sessions WHERE training_id IN ` +
      `(SELECT id FROM trainings WHERE club_id = ${sqlStr(DEMO_CLUB)})`,
    `DELETE FROM trainings WHERE club_id = ${sqlStr(DEMO_CLUB)} ` +
      `AND id NOT IN (${DEMO_TRAININGS.map((t) => sqlStr(t.id)).join(', ')})`,
    // Upserted, and the calendar key is minted once: rotating it on every run
    // would break the « toute la série » link of anybody who subscribed.
    ...DEMO_TRAININGS.map(
      (t) =>
        `INSERT INTO trainings (id, club_id, kind, display_name, weekday, start_time, end_time, ` +
        `address_id, member_group_ids, valid_from, valid_until, notes, manager_ids, calendar_token) ` +
        `VALUES (${sqlStr(t.id)}, ${sqlStr(DEMO_CLUB)}, ${sqlStr(t.kind)}, ${sqlStr(t.displayName)}, ` +
        `${t.weekday ?? 'NULL'}, ${sqlStr(t.startTime)}, ${sqlStr(t.endTime)}, NULL, '[]', NULL, NULL, NULL, ` +
        `${sqlStr(JSON.stringify(t.managerIds))}, ${sqlStr(randomBytes(16).toString('hex'))}) ` +
        `ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, display_name = excluded.display_name, ` +
        `weekday = excluded.weekday, start_time = excluded.start_time, end_time = excluded.end_time, ` +
        `address_id = excluded.address_id, member_group_ids = excluded.member_group_ids, ` +
        `valid_from = excluded.valid_from, valid_until = excluded.valid_until, notes = excluded.notes, ` +
        `manager_ids = excluded.manager_ids`,
    ),
    ...sessionDates.map((date, i) => {
      const cancelled = i === CANCELLED_SESSION.index
      return (
        `INSERT INTO training_sessions (training_id, date, cancelled, note) ` +
        `VALUES (${sqlStr(guided.id)}, ${sqlStr(date)}, ${cancelled ? 1 : 0}, ` +
        `${cancelled ? sqlStr(CANCELLED_SESSION.note) : 'NULL'})`
      )
    }),
    ...GUIDED_ANSWERS.flatMap((answers, i) =>
      Object.entries(answers).map(
        ([playerId, status]) =>
          `INSERT INTO training_availabilities (training_id, date, player_id, status) ` +
          `VALUES (${sqlStr(guided.id)}, ${sqlStr(heldDates[i])}, ${sqlStr(playerId)}, ${sqlStr(status)})`,
      ),
    ),
    // The slot the team declares, which the team screen prints under
    // « Calendrier » — see KICK_OFF.
    `UPDATE teams SET default_day = ${sqlStr(KICK_OFF_DAY)}, default_time = ${sqlStr(KICK_OFF)} ` +
      `WHERE id IN (${['demo-team-1', 'demo-team-2'].map(sqlStr).join(', ')})`,
    // Visits, computed from today — see DEMO_LAST_SEEN. Stored as epoch ms
    // (migration 0039); the API hands the client an ISO string.
    ...Object.entries(DEMO_LAST_SEEN).map(
      ([playerId, daysAgo]) =>
        `UPDATE users SET last_seen_at = ${Date.parse(`${shiftDate(today, -daysAgo)}T19:00:00Z`)} ` +
        `WHERE id = ${sqlStr(playerId)}`,
    ),
    // What the player screens show — see DEMO_PROFILE.
    ...Object.entries(DEMO_PROFILE).flatMap(([playerId, { category, phone }]) => [
      `UPDATE people SET phone = ${sqlStr(phone)} WHERE id = (SELECT person_id FROM users WHERE id = ${sqlStr(playerId)})`,
      // Keyed (season_id, player_id) since 0050 — upserted, so re-running is
      // a no-op rather than a duplicate the PRIMARY KEY would reject.
      `INSERT INTO player_season_categories (season_id, player_id, category) ` +
        `VALUES (${sqlStr(seasonId)}, ${sqlStr(playerId)}, ${sqlStr(category)}) ` +
        `ON CONFLICT(season_id, player_id) DO UPDATE SET category = excluded.category`,
    ]),
  ]
}

function main(argv) {
  const apply = argv.includes('--apply')
  const database = databaseFlags(argv)
  const local = database[0] === '--local'
  const today = localToday()
  const dates = journeeDates(today)
  const fixtures = demoFixtures()
  const sessionDates = guidedDates(today)

  // What the club holds that this script does not name — trainings created by
  // hand while trying a feature out. Read to be SAID, not to be trusted: the
  // statements replace them, and the plan has to show what goes.
  const strayTrainings = query(
    `SELECT id, display_name FROM trainings WHERE club_id = ${sqlStr(DEMO_CLUB)} ` +
      `AND id NOT IN (${DEMO_TRAININGS.map((t) => sqlStr(t.id)).join(', ')})`,
    database,
  )
  const team = query(
    `SELECT id, phase_id, captain_id, player_ids FROM teams WHERE id = ${sqlStr(DEMO_TEAM)}`,
    database,
  )[0]
  if (!team) throw new Error(`${DEMO_TEAM} introuvable.`)

  // A category is stated per season (#482), and everything unqualified in the
  // app means the ACTIVE one. Read it: hard-coding the id would file next
  // season's demo data under a season nobody is looking at.
  const season = query("SELECT id FROM seasons WHERE status = 'active'", database)[0]
  if (!season) throw new Error('Aucune saison active — la catégorie n’a pas de saison où aller.')

  const phase = query(ACTIVE_PHASE_SQL, database)[0]
  if (!phase) throw new Error('Aucune phase active à la FFTT — le club de démo n’a pas de phase où jouer.')

  const roster = JSON.parse(team.player_ids)
  const statements = demoStatements({ today, phaseId: phase.id, seasonId: season.id, roster })

  console.log(local ? 'Base LOCALE' : 'Base de PRODUCTION')
  console.log(`Aujourd'hui : ${today}`)
  console.log(
    `  phase → ${phase.id}` +
      (phase.id === team.phase_id ? '' : `, la phase active : divisions et équipes quittent ${team.phase_id}`),
  )
  for (const [journee, date] of Object.entries(dates)) {
    const results = fixtures.filter((f) => f.own && f.score && f.number === Number(journee))
      .map((f) => `${f.homeTeamId} ${f.score.join('-')} ${f.awayTeamId}`)
    console.log(`  journée ${journee} → ${date}  (${date < today ? `jouée : ${results.join(', ')}` : 'à venir'})`)
  }
  console.log(`  rencontres → ${fixtures.length}, dont ${fixtures.filter((f) => !f.own).length} entre adversaires`)
  console.log(
    `  ${DEMO_USER} → ${DEMO_IDENTITY.firstName} ${DEMO_IDENTITY.lastName}, joueur et ` +
      `capitaine de ${DEMO_TEAM}, ${DEMO_IDENTITY.points} points` +
      (roster.includes(DEMO_USER) ? ' (déjà dans l’effectif)' : ', ajouté à l’effectif'),
  )
  const counts = Object.values(DEMO_AVAILABILITY).reduce(
    (acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }),
    /** @type {Record<string, number>} */ ({}),
  )
  const silent = roster.length + (roster.includes(DEMO_USER) ? 0 : 1) -
    Object.keys(DEMO_AVAILABILITY).length
  console.log(
    `  dispos sur la journée ${UPCOMING_JOURNEE} → ${counts.available ?? 0} oui, ${counts.maybe ?? 0} ` +
      `peut-être, ${counts.unavailable ?? 0} non, ${silent} sans réponse`,
  )
  console.log(`  composition → ${DEMO_LINEUP.length} joueurs, coup d'envoi ${KICK_OFF}`)
  // Stated, because this is the line that was wrong on two store listings and
  // nobody could see it: the plan has to say what it writes (#598).
  const sizes = (byJournee) => Object.entries(byJournee).map(([n, l]) => `J${n} ${l.length}`).join(', ')
  console.log(`  ${DEMO_TEAM}, compositions jouées → ${sizes(DEMO_PLAYED_LINEUPS)}`)
  console.log(`  ${LENT.teamId}, compositions → ${sizes(TEAM2_LINEUPS)}`)
  console.log(
    `  créneau déclaré des équipes → ${KICK_OFF_DAY} ${KICK_OFF} ` +
      `(le même que les matchs, sinon la fiche équipe les contredit)`,
  )
  const seen = Object.values(DEMO_LAST_SEEN)
  console.log(
    `  dernières visites → ${seen.length} membres, de ${Math.min(...seen)} ` +
      `à ${Math.max(...seen)} jours (plus personne « Jamais connecté »)`,
  )
  for (const [playerId, { category, phone }] of Object.entries(DEMO_PROFILE)) {
    console.log(`  ${playerId} → catégorie ${category} (saison ${season.id}), ${phone}`)
  }
  const later = Object.entries(PHASE_AVAILABILITY)
    .filter(([n]) => Number(n) > UPCOMING_JOURNEE)
    .map(([n, given]) => `J${n} ${Object.keys(given).length}`)
    .join(', ')
  console.log(`  reste de la phase → réponses (${later}), sans composition`)
  console.log(
    `  prêt → ${LENT.lineup[0]} aligné par ${LENT.teamId} en journée ${LENT.journee}, ` +
      `à la place de ${LENT.absent}, absent`,
  )
  console.log(`  poules → ${DEMO_POULES.map((p) => `${p.groupId} ${p.opponents.length + 1} équipes`).join(', ')}`)
  console.log(`  clubs → ${DEMO_CLUBS.map((c) => c.name).join(', ')}`)
  for (const a of DEMO_ADDRESSES) {
    console.log(`  ${a.clubId} → ${a.label}, ${a.street}, ${a.postalCode} ${a.city}`)
  }
  console.log(
    `  entraînements → ${DEMO_TRAININGS.map((t) => t.displayName).join(' et ')} ; ` +
      `séances dirigées ${sessionDates[0]} → ${sessionDates[sessionDates.length - 1]}, ` +
      `annulée ${sessionDates[CANCELLED_SESSION.index]} (« ${CANCELLED_SESSION.note} »)`,
  )
  if (strayTrainings.length) {
    console.log(
      `  ⚠ supprimés, créés hors de ce script : ` +
        strayTrainings.map((t) => `« ${t.display_name} » (${t.id})`).join(', '),
    )
  }
  console.log(`\n${statements.length} instructions.`)

  if (!apply) {
    console.log('\nRien écrit. Relancez avec --apply pour appliquer.')
    statements.forEach((s) => console.log(`  ${s}`))
    return
  }

  // Nobody is reading a local database meanwhile, so one file does it.
  if (local) {
    const dir = mkdtempSync(path.join(tmpdir(), 'demo-data-'))
    try {
      const file = path.join(dir, 'demo.sql')
      writeFileSync(file, `${statements.join(';\n')};\n`)
      wrangler(['d1', 'execute', DB, ...database, '--file', file])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    console.log('\n✓ Club de démo réancré, en local.')
    return
  }

  // The login is checked by the first query, so this only fails mid-way for
  // another reason — and then the statements already sent are said, since
  // they are written.
  statements.forEach((sql, i) => {
    try {
      wrangler(['d1', 'execute', DB, ...database, '--command', sql])
    } catch (err) {
      if (err instanceof WranglerError && i > 0) {
        err.message += `\n${i} instruction(s) sur ${statements.length} déjà appliquée(s).`
      }
      throw err
    }
  })
  console.log('\n✓ Club de démo réancré sur aujourd’hui.')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    if (!(err instanceof WranglerError)) throw err
    console.error(`\n✗ ${err.message}`)
    process.exit(1)
  }
}
