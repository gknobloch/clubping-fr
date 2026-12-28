import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { CheckIcon } from '@/components/icons'
import { useFederationInUse } from '@/contexts/FederationContext'
import { ImportPoolResultsModal } from '@/components/ImportPoolResultsModal'
import { PageHeader } from '@/components/PageHeader'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { firstSteps, shareAppText, viewerFirstSteps } from '@/lib/firstSteps'
import { firstStepResults, type FirstStepResults } from '@/lib/firstStepResults'
import { RESULTS_SOURCE_NAME } from '@/lib/poolResults'
import { todayIso } from '@/lib/weeks'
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
  const [, setFederationInUse] = useFederationInUse()
  const [copied, setCopied] = useState(false)
  const [importing, setImporting] = useState<FirstStepResults['sources'][number] | null>(null)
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
  const results = user && firstStepResults(user, todayIso(), data)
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
        {steps.flatMap((step, i) => [
          step.id === 'share' && results && <ResultsStep key="results" results={results} onImport={setImporting} />,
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
                {step.half && <p className="mt-1 text-sm font-medium text-amber-700">{step.half}</p>}
                {step.missing?.map((line) => (
                  <p key={line} className="mt-1 text-sm font-medium text-amber-700">{line}</p>
                ))}
                {step.reminder && (
                  <p className="mt-1 text-sm text-slate-600">{step.reminder} Vous pouvez le faire plus tard, sur Équipes.</p>
                )}

                {step.path && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-4">
                    <Link
                      to={step.path}
                      // What is left is on the other federation's side of that screen (#852).
                      onClick={() => step.federationId && setFederationInUse(step.federationId)}
                      className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                    >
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
          </li>,
        ])}
      </ol>
      {importing && (
        <ImportPoolResultsModal
          source={importing.source} groupIds={importing.groupIds}
          context={`${club.displayName} — toutes les équipes`} onClose={() => setImporting(null)}
        />
      )}

      <button type="button" onClick={finish} className={left === 0 ? PRIMARY_BUTTON_CLASS : NEUTRAL_BUTTON_CLASS}>
        {left === 0 ? 'Terminer' : 'Ne plus afficher ces étapes'}
      </button>
    </div>
  )
}

/**
 * The results already there, once a match has been played: optional, so it has
 * no number and is not counted in what is left — a club can play without them.
 */
function ResultsStep({ results, onImport }: {
  results: FirstStepResults
  onImport: (source: FirstStepResults['sources'][number]) => void
}) {
  const done = results.missing === 0
  return (
    <li data-testid="first-step-results" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex gap-3">
        <span
          aria-hidden="true"
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
            done ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {done ? <CheckIcon /> : '+'}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display font-semibold text-slate-800">
            Importer les résultats
            {done ? <span className="sr-only"> — fait</span> : <span className="font-sans text-sm font-normal text-slate-500"> · facultatif</span>}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {done
              ? 'Les matchs déjà joués ont leur score et leur composition.'
              : `Les scores et les compositions des matchs déjà joués, pour toutes vos équipes. ${
                results.missing === 1 ? 'Un match n’a' : `${results.missing} matchs n’ont`} pas encore les deux. Vous pourrez aussi le faire plus tard, sur Journées.`}
          </p>
          {!done && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4">
              {results.sources.map((s) => (
                <button
                  key={s.source} type="button" onClick={() => onImport(s)}
                  className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
                >
                  Importer les résultats {RESULTS_SOURCE_NAME[s.source]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </li>
  )
}

const OPEN_LABELS: Partial<Record<string, string>> = {
  club: 'Ouvrir la fiche du club',
  members: 'Ouvrir les joueurs',
  teams: 'Ouvrir les équipes',
  calendar: 'Ouvrir les journées',
}
