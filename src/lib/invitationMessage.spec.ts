import { describe, expect, it } from 'vitest'
import { defaultInvitationMessage, fillInvitationMessage, invitationMessageProblem } from './invitationMessage'

const text = (month = 12) => defaultInvitationMessage({ name: 'Jade Morel', towns: ['Valmont', 'Beauval'], month })
const club = { clubName: 'Lac TT', firstName: 'Léa', url: 'https://x.fr/invitation/t' }

describe('the invitation’s message (#852)', () => {
  it('is signed, says where its author plays, and carries the club’s link', () => {
    const m = fillInvitationMessage(text(), club)
    expect(m).toMatch(/^Bonjour Léa,\n/)
    expect(m).toContain('Je suis Jade Morel et je joue à Valmont et à Beauval.')
    expect(m).toContain('Pour rejoindre Club Ping avec Lac TT, ouvrez ce lien :\nhttps://x.fr/invitation/t')
    expect(m).toMatch(/Jade Morel$/)
    expect(m).not.toMatch(/[{}]/)
  })
  it('greets without a name when none is known', () => {
    expect(fillInvitationMessage(text(), { ...club, firstName: '' })).toMatch(/^Bonjour,\n/)
  })
  it('announces a phase only when one is about to start', () => {
    expect(text(12)).toContain('La phase 2 commence bientôt')
    expect(text(9)).toContain('La saison commence bientôt')
    expect(text(3)).not.toContain('commence bientôt')
  })
  it('cannot leave without its link, nor without its author', () => {
    expect(invitationMessageProblem(text())).toBeNull()
    expect(invitationMessageProblem('Bonjour')).toContain('{lien}')
    expect(invitationMessageProblem(defaultInvitationMessage({ name: '', towns: [], month: 1 }))).toContain('votre nom')
  })
})
