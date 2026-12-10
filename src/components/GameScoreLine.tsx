import { OutcomeBadge } from '@/components/GameResult'
import { formatScore, gameScore, outcomeFor } from '@/lib/gameScore'
import type { Game } from '@/types'

/**
 * A match's score in the Journées matrix header (#793), with its V / N / D
 * from `teamId`'s side. Read only: the header cell opens the match window,
 * where the result is entered. Nothing until there is a score.
 */
export function GameScoreLine({ game, teamId }: { game: Game; teamId: string }) {
  const score = gameScore(game)
  if (!score) return null
  const side = game.homeTeamId === teamId ? 'home' : 'away'
  return (
    <span className="mt-1 flex items-center justify-center gap-1.5 text-xs font-normal">
      <span className="font-semibold text-slate-800">
        <span className="sr-only">Résultat </span>
        {formatScore(score)}
      </span>
      <OutcomeBadge outcome={outcomeFor(score, side)} size="sm" />
    </span>
  )
}
