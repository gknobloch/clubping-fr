// The invitation a club receives (#852): the text proposed to the general
// admin, who may rewrite it, and what fills it in for each club.
//
// Shared by the web, which writes it, and the API, which checks it holds the
// link before it leaves. No browser and no Node here.

/** Two placeholders and a greeting; `{lien}` is the one that cannot be missing. */
export const INVITATION_LINK_MARK = '{lien}'
/** Where the admin's own name goes, for a profile that has none. */
const NAME_MARK = '[votre nom]'
export const INVITATION_MESSAGE_MAX = 6000

export const invitationSubject = (clubName: string) => `Club Ping : une invitation pour ${clubName}`

/**
 * What an invitation says unless it is rewritten. `month` (1 to 12) only
 * decides the last line: a phase is about to start in August-September and in
 * December-January, and saying so in March would be wrong.
 */
export function defaultInvitationMessage(sender: { name: string; towns: readonly string[]; month: number }): string {
  const { name, towns, month } = sender
  const plays = towns.length === 0 ? '' : ` et je joue à ${towns.join(' et à ')}`
  const soon = month === 12 || month === 1 ? 'La phase 2 commence bientôt'
    : month === 8 || month === 9 ? 'La saison commence bientôt' : ''
  return [
    'Bonjour {prénom},',
    '',
    `Je suis ${name || NAME_MARK}${plays}. J’ai développé Club Ping, une application qui simplifie l’organisation des championnats par équipes.`,
    '',
    'Pendant la première phase de la saison 2026/2027, deux clubs l’ont utilisée en conditions réelles : le PPA Rixheim, en championnat FFTT (Ligue Grand Est), et l’ASL Landser, en championnat AGR 68.',
    '',
    'Ce que l’application apporte à votre club :',
    '',
    '- Joueurs : ils renseignent leur disponibilité, reçoivent un rappel avant chaque match et retrouvent la date, l’adresse de la salle et la composition au même endroit.',
    '- Capitaines : ils composent l’équipe en voyant qui est disponible, le brûlage est vérifié (règles FFTT et AGR), et ils sont prévenus si un joueur sélectionné change d’avis.',
    '- Résultats : les scores se saisissent ou s’importent depuis la FFTT ou l’AGR, et le classement de chaque poule est calculé automatiquement.',
    '- Dirigeants : licenciés, équipes et calendrier s’importent, sans ressaisie.',
    '',
    'Il y a aussi les entraînements, les groupes de membres et le partage de la journée du club sous forme d’affiche. L’application est disponible sur iPhone, Android et navigateur (clubping.fr). Elle est gratuite pour les clubs.',
    '',
    'Pour rejoindre Club Ping avec {club}, ouvrez ce lien :',
    INVITATION_LINK_MARK,
    '',
    `${soon ? `${soon} : c’est le bon moment pour démarrer. ` : ''}N’hésitez pas à me répondre pour toute question.`,
    '',
    'Sportivement,',
    name || NAME_MARK,
  ].join('\n')
}

/** What keeps a text from being sent, or null. */
export function invitationMessageProblem(template: string): string | null {
  if (!template.includes(INVITATION_LINK_MARK)) return `Le message doit contenir ${INVITATION_LINK_MARK}.`
  if (template.includes(NAME_MARK)) return `Remplacez ${NAME_MARK} par votre nom.`
  return null
}

/** The message for one club. With no name known, the greeting is « Bonjour, ». */
export function fillInvitationMessage(template: string, club: { clubName: string; firstName: string; url: string }): string {
  return template
    .replace(/ ?\{pr[ée]nom\}/g, (m) => (club.firstName ? `${m.startsWith(' ') ? ' ' : ''}${club.firstName}` : ''))
    .split('{club}').join(club.clubName)
    .split(INVITATION_LINK_MARK).join(club.url)
}
