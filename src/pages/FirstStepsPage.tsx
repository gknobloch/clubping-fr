import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { CheckIcon } from '@/components/icons'
import { PageHeader } from '@/components/PageHeader'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { firstSteps, shareAppText, viewerFirstSteps } from '@/lib/firstSteps'
import { APP_STORE_BADGE_URL, APP_STORE_URL, PLAY_STORE_BADGE_URL, PLAY_STORE_URL } from '@/lib/storeLinks'

/**
 * What an invited club has left to do before it can play with the app (#852).
 * The rule is src/lib/firstSteps.ts; most of it is read off the data, so a step
 * ticks itself once it has been done where it is done.
 */
export function FirstStepsPage() {
  const { user } = useAuth()
  const data = useAppData()
  const { fillMissingClubVenues, markFirstStep } = data
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const input = viewerFirstSteps(user, data)
  const club = input?.club

  // The FFTT publishes the hall of a club, and only a browser may read it
  // (#613). The route fills a blank and nothing else, so asking twice is free.
  const clubId = club?.id
  useEffect(() => {
    if (!club) return
    void fillMissingClubVenues([club])
    // Once per club, not each time its row changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clubId])

  if (!input || !club) {
    return (
      <div className="space-y-4">
        <PageHeader title="Premiers pas" />
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Rien à préparer ici.{' '}
          <Link to="/club" className="font-medium text-accent-600 hover:text-accent-800">Voir le club</Link>
        </div>
      </div>
    )
  }

  const steps = firstSteps(input)
  const left = steps.filter((s) => !s.done).length
  const text = shareAppText(club.displayName, {
    web: window.location.origin, appStore: APP_STORE_URL, playStore: PLAY_STORE_URL,
  })
  const share = async (send: () => Promise<void> | void) => {
    try {
      await send()
      markFirstStep(club.id, 'shared')
    } catch {
      /* the share sheet was closed: nothing was sent */
    }
  }
  const finish = () => {
    markFirstStep(club.id, 'done')
    navigate('/club')
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Premiers pas" club={club} />
      <p className="text-sm text-slate-600">
        {left === 0
          ? `Tout est prêt : ${club.displayName} peut jouer avec Club Ping.`
          : `${steps.length === 4 ? 'Quatre' : 'Cinq'} étapes pour que le club puisse jouer avec Club Ping. Elles se cochent quand elles sont faites. Les imports se font sur un ordinateur.`}
      </p>

      <ol className="space-y-3">
        {steps.map((step, i) => (
          <li key={step.id} data-testid={`first-step-${step.id}`} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex gap-3">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                  step.done ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {step.done ? <CheckIcon /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-display font-semibold text-slate-800">
                  {step.title}
                  {step.done && <span className="sr-only"> — fait</span>}
                </h2>
                <p className="mt-1 text-sm text-slate-600">{step.detail}</p>

                {step.path && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4">
                    <Link to={step.path} className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
                      {OPEN_LABELS[step.id] ?? 'Ouvrir'}
                    </Link>
                    {step.id === 'club' && !step.done && (
                      <button
                        type="button"
                        onClick={() => markFirstStep(club.id, 'checked')}
                        className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                      >
                        La fiche est à jour
                      </button>
                    )}
                  </div>
                )}

                {step.id === 'share' && (
                  <div className="mt-3 space-y-3">
                    <p className="whitespace-pre-line break-words rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{text}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"
                        onClick={() => void share(() => undefined)} className={PRIMARY_BUTTON_CLASS}
                      >
                        Envoyer sur WhatsApp
                      </a>
                      <button
                        type="button" className={NEUTRAL_BUTTON_CLASS}
                        onClick={() => void share(async () => {
                          await navigator.clipboard.writeText(text)
                          setCopied(true)
                        })}
                      >
                        {copied ? 'Message copié' : 'Copier le message'}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <a href={APP_STORE_URL} target="_blank" rel="noreferrer">
                        <img src={APP_STORE_BADGE_URL} alt="Télécharger dans l’App Store" className="h-10" />
                      </a>
                      <a href={PLAY_STORE_URL} target="_blank" rel="noreferrer">
                        <img src={PLAY_STORE_BADGE_URL} alt="Disponible sur Google Play" className="h-14" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>

      <button type="button" onClick={finish} className={left === 0 ? PRIMARY_BUTTON_CLASS : NEUTRAL_BUTTON_CLASS}>
        {left === 0 ? 'Terminer' : 'Ne plus afficher ces étapes'}
      </button>
    </div>
  )
}

const OPEN_LABELS: Partial<Record<string, string>> = {
  club: 'Ouvrir la fiche du club',
  members: 'Ouvrir les joueurs',
  teams: 'Ouvrir les équipes',
  calendar: 'Ouvrir les journées',
}
