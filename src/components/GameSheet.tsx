import { sheetPlayerRanking } from '@/lib/poolResults'
import type { PlayedPartie, PlayedSide } from '@/lib/ffttGameSheet'

// A played rencontre's sheet as its source prints it (#807, #848): each side's
// players, then who won against whom. Drawn under a rencontre of the poule
// (#865, PoolRounds); the match itself takes the sheet through its header's
// « Récupérer depuis… » (#869). The app draws the same
// (mobile/components/GameSheet.tsx).

/** One side of a match sheet. */
export function SheetSideList({ side, label }: { side: PlayedSide; label: string }) {
  return (
    <div className="rounded-lg border border-slate-200">
      <p className="flex items-baseline justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <span className="min-w-0 truncate text-sm font-semibold text-slate-800">{side.teamName}</span>
        <span className="shrink-0 text-xs text-slate-500">{label}{side.score !== null ? ` · ${side.score}` : ''}</span>
      </p>
      <ul className="divide-y divide-slate-100">
        {side.players.map((p, i) => {
          const ranking = sheetPlayerRanking(p)
          return (
            <li key={`${p.name}-${i}`} className="flex items-baseline justify-between gap-2 px-3 py-1.5 text-sm">
              <span className="min-w-0 truncate text-slate-800">{p.name}</span>
              <span className="shrink-0 tabular-nums text-slate-500">
                {ranking ? `${ranking} · ` : ''}
                <span title="Simples gagnés / joués">{p.wins}/{p.singles}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Who won against whom: each game of the sheet, home side first, the winner
 * ticked as well as bold — weight alone is easy to miss. The two names meet
 * in the middle, the tick outside, so a pairing reads at any width. Nothing
 * when the sheet prints no game.
 */
export function PartiesList({ parties }: { parties: PlayedPartie[] }) {
  if (parties.length === 0) return null
  return (
    <div className="mt-3">
      <h4 className="text-center text-xs font-semibold text-slate-500">Parties</h4>
      <ol aria-label="Parties" className="mx-auto mt-1 max-w-xl divide-y divide-slate-100 text-xs">
        {parties.map((p, i) => (
          <li key={i} className="grid grid-cols-2 gap-6 py-1.5">
            {(['home', 'away'] as const).map((side) => {
              const won = p.winner === side
              return (
                <span
                  key={side}
                  className={`flex min-w-0 items-baseline gap-1.5 ${side === 'home' ? 'flex-row-reverse text-right' : ''} ${won ? 'font-semibold text-slate-900' : 'text-slate-500'}`}
                >
                  <span className="min-w-0 break-words">{p[side].join(' / ') || '—'}</span>
                  {won && (
                    <>
                      <span className="sr-only"> (gagné)</span>
                      <span aria-hidden="true" className="shrink-0 text-emerald-700">✓</span>
                    </>
                  )}
                </span>
              )
            })}
          </li>
        ))}
      </ol>
    </div>
  )
}
