import { describe, it, expect } from 'vitest'
import { render, screen } from '@/test/test-utils'
import { PrivacyPage } from './PrivacyPage'

// #356 — Google Play and the App Store both refuse a listing without a public
// policy URL. These tests pin the claims the stores' data-safety forms are
// answered against, so the page and the forms can't silently drift apart.
describe('PrivacyPage', () => {
  it('renders the policy heading', () => {
    render(<PrivacyPage />)
    expect(
      screen.getByRole('heading', { name: /Politique de confidentialité/i }),
    ).toBeInTheDocument()
  })

  it('declares every category of personal data the app actually collects', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    // Mirrors the User model in src/types and the avatar picker in the mobile app.
    for (const claim of [
      /nom, prénom/i,
      /date et lieu de naissance/i,
      /numéros de licence/i,
      /adresse e-mail/i,
      /téléphone/i,
      /Photo de profil/i,
    ]) {
      expect(page).toMatch(claim)
    }
  })

  // birthDate and birthPlace are optional on User, and are only there to settle
  // eligibility for age-banded competitions — the policy must not imply the app
  // requires them.
  it('marks birth date and place as optional and says what they are for', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/Date et lieu de naissance\s*:\s*facultatifs/i)
    expect(page).toMatch(/éligibilité à certaines compétitions/i)
  })

  // #406 — the app now stores when a member last opened it. That is a usage
  // record, not audience measurement, and the difference only holds if the page
  // says what is kept and who sees it.
  it('declares the last-connection date and limits it to the club administrators', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/date de dernière connexion/i)
    expect(page).toMatch(/ni les écrans consultés, ni les actions effectuées/i)
    expect(page).toMatch(/visible que des personnes administrant votre club/i)
  })

  // #887 — an error report, which the stores' forms call diagnostics.
  it('declares error reports, what they hold and for how long', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/Rapports d'erreur/i)
    expect(page).toMatch(/Il ne dit pas qui l'a rencontrée/i)
    expect(page).toMatch(/90 jours/)
  })

  // #870 — what /api/data sends, said in words: the club, and nobody else.
  it('says personal data is shared within the club and not with the others', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/membres de votre club ont accès à votre profil/i)
    expect(page).toMatch(/Ni vos coordonnées, ni votre\s+date et votre lieu de naissance ne leur sont/i)
  })

  it('declares the copy of the data kept on the device', () => {
    render(<PrivacyPage />)
    expect(document.body.textContent ?? '').toMatch(/copie\s+des données affichées/i)
  })

  it('states the absence of trackers, advertising and audience measurement', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/aucun outil de mesure d'audience/i)
    expect(page).toMatch(/aucune régie publicitaire/i)
    expect(page).toMatch(/aucun traceur tiers/i)
  })

  // Mirrors the LoginPage guard for #129: the OAuth plumbing exists but is
  // hidden until the client IDs are configured, so the policy must not claim a
  // sign-in route no member can actually take.
  it('does not describe Google or Apple sign-in while it is not offered', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).not.toMatch(/Google/i)
    expect(page).not.toMatch(/Apple/i)
  })

  it('covers the GDPR rights and names the supervisory authority', () => {
    render(<PrivacyPage />)
    const page = document.body.textContent ?? ''

    expect(page).toMatch(/RGPD/)
    expect(page).toMatch(/effacement/i)
    expect(page).toMatch(/portabilité/i)
    expect(page).toMatch(/CNIL/)
  })

  it('offers a contact address for exercising those rights', () => {
    render(<PrivacyPage />)
    const [mailto] = screen.getAllByRole('link', { name: /@/ })
    expect(mailto).toHaveAttribute('href', expect.stringContaining('mailto:'))
  })
})
