/**
 * What to say when a change did not reach the server (#884) — the words, shared
 * by the web and the app. Each keeps its own list of failures: the app puts the
 * previous value back on screen, the web leaves it and offers to reload.
 */

/** What a write is about, from the route it goes to. First match wins. */
const LABELS: [RegExp, string][] = [
  [/^\/(game|training)-availabilities\b/, 'disponibilité'],
  [/^\/game-selections\b/, 'composition'],
  [/^\/games\/[^/]+\/score$/, 'score'],
  [/^\/(games|match-days)\b/, 'match'],
  [/^\/groups\b/, 'poule'],
  [/^\/teams\b/, 'équipe'],
  [/^\/player-phase-points\b/, 'points'],
  [/^\/player-season-categories\b/, 'catégorie'],
  [/^\/players\b/, 'joueur'],
  [/^\/seasons\b/, 'saison'],
  [/^\/phases\b/, 'phase'],
  [/^\/divisions\b/, 'division'],
  [/\/member-groups\b/, 'groupe du club'],
  [/^\/clubs\/[^/]+\/competitions\b/, 'groupe d’une compétition'],
  [/^\/competitions\b/, 'compétition'],
  [/\/channels\b/, 'canal du club'],
  [/\/addresses\b/, 'adresse du club'],
  [/\/logo$/, 'logo du club'],
  [/\/trainings\b/, 'entraînement'],
  [/\/licences$/, 'licences de la saison'],
  [/\/affiliations\b/, 'fédération du club'],
  [/\/first-steps$/, 'premiers pas'],
  [/^\/users\/[^/]+\/avatar$/, 'photo'],
  [/^\/clubs\b/, 'club'],
]

export function saveLabel(path: string): string {
  return LABELS.find(([route]) => route.test(path))?.[1] ?? 'modification'
}

export interface SaveRefusal {
  reason: string
  /** Whether asking again could work: no network, or a server in trouble. */
  retryable: boolean
}

export const SAVE_OFFLINE = 'Connexion indisponible.'
/** Somebody else, or this member since: sending it now would undo theirs. */
export const SAVE_OUTDATED = 'Modifié entre-temps : vérifiez avant de refaire ce changement.'

/** Why a write did not land. `status` is null when nothing answered. */
export function saveRefusal(status: number | null, body?: unknown): SaveRefusal {
  if (status === null) return { reason: SAVE_OFFLINE, retryable: true }
  if (status >= 500 || status === 408 || status === 429) {
    return { reason: 'Le serveur ne répond pas.', retryable: true }
  }
  const { message, error } = (body ?? {}) as { message?: unknown; error?: unknown }
  const refused = (reason: string) => ({ reason, retryable: false })
  if (status === 401) return refused('Votre session a expiré : reconnectez-vous.')
  if (typeof message === 'string' && message) return refused(message)
  // Imported since this screen loaded (#866): the federation's stands.
  if (error === 'score_imported') return refused('Le résultat officiel a été importé entre-temps.')
  if (error === 'lineup_imported') return refused('La composition de la feuille de match a été importée entre-temps.')
  if (status === 403) return refused('Vous n’avez pas le droit de faire cette modification.')
  return refused('Le serveur a refusé cette modification.')
}

/** « Non enregistré : disponibilité », or how many when they differ. */
export function saveFailureTitle(failures: { what: string }[]): string {
  const [first] = failures
  if (!first) return ''
  return failures.length === 1
    ? `Non enregistré : ${first.what}`
    : `${failures.length} modifications non enregistrées`
}

/** The reasons, each said once. */
export function saveFailureReasons(failures: { reason: string }[]): string {
  return [...new Set(failures.map((f) => f.reason))].join(' ')
}
