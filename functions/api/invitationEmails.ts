import type { OutgoingEmail } from './email'

/**
 * What an invited club and the general admins are told (#852).
 *
 * The invitation itself is not here: it leaves from the general admin's own
 * mailbox, under their name, which is what gets it read. These are the three
 * messages that answer it, and the code that proves the address.
 */

const SIGN_OFF = '\n\n—\nClub Ping'

export function invitationCodeEmail(to: string, clubName: string, code: string): OutgoingEmail {
  return {
    to,
    subject: `Votre code pour ${clubName} : ${code}`,
    text: [
      `Bonjour,`,
      ``,
      `Votre code pour rejoindre Club Ping avec ${clubName} est : ${code}`,
      ``,
      `Il expire dans 10 minutes. Si vous n’avez rien demandé, ignorez ce message.`,
    ].join('\n') + SIGN_OFF,
  }
}

export function welcomeEmail(
  to: string,
  d: { firstName: string; clubName: string; steps: readonly string[]; origin: string },
): OutgoingEmail {
  return {
    to,
    subject: `${d.clubName} est sur Club Ping`,
    text: [
      `Bonjour ${d.firstName},`,
      ``,
      `Vous administrez maintenant ${d.clubName} sur Club Ping. Pour que le club`,
      `puisse jouer avec, il reste quelques étapes :`,
      ``,
      ...d.steps.map((s, i) => `${i + 1}. ${s}`),
      ``,
      `Elles vous attendent ici, et se cochent au fur et à mesure :`,
      `${d.origin}/premiers-pas`,
      ``,
      `Pour vous reconnecter : ${d.origin}/login, avec cette adresse. Aucun mot`,
      `de passe, un code vous est envoyé à chaque connexion.`,
      ``,
      `Une question ? Répondez au message d’invitation.`,
    ].join('\n') + SIGN_OFF,
  }
}

export function invitationAcceptedEmail(
  to: string,
  d: { name: string; email: string; clubName: string; clubUrl: string },
): OutgoingEmail {
  return {
    to,
    subject: `${d.name} a rejoint Club Ping pour ${d.clubName}`,
    text: [
      `${d.name} a rejoint Club Ping pour ${d.clubName}, et l’administre.`,
      ``,
      `Adresse : ${d.email}`,
      d.clubUrl,
    ].join('\n') + SIGN_OFF,
  }
}

export function invitationDeclinedEmail(
  to: string,
  d: { clubName: string; email: string; reason: string; listUrl: string },
): OutgoingEmail {
  return {
    to,
    subject: `${d.clubName} ne souhaite pas être contacté`,
    text: [
      `${d.clubName} ne souhaite pas être contacté.`,
      ``,
      ...(d.email ? [`Réponse de : ${d.email}`] : []),
      `Motif : ${d.reason || 'aucun motif donné'}`,
      ``,
      `Le club est marqué « ne plus contacter » :`,
      d.listUrl,
    ].join('\n') + SIGN_OFF,
  }
}
