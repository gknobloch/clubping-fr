/**
 * The one address the app gives out (#356, #434), and where error reports and
 * « Signaler un problème » arrive (#887). Here rather than with the legal pages
 * because the API and the mobile app read it too.
 */
export const CONTACT_EMAIL = 'clubping@leskno.fr'

/**
 * « Signaler un problème » (#887): an e-mail with what we always have to ask —
 * which build, on what. Nothing about the member: their address is on the mail,
 * and they see every word before sending it.
 */
export function problemMailto(about: { version?: string; device?: string }): string {
  const body = [
    'Décrivez ce qui s’est passé, et sur quel écran :',
    '',
    '',
    '',
    '—',
    `Version : ${about.version || 'inconnue'}`,
    ...(about.device ? [`Appareil : ${about.device}`] : []),
  ].join('\r\n')
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Un problème dans Club Ping')}&body=${encodeURIComponent(body)}`
}
