import { ScoreLine } from '@/components/GameResult'
import { gameScore } from '@/lib/gameScore'
import type { Game } from '@/types'

/**
 * A match's score in the Journées matrix header (#793, #801): the outcome's
 * icon from `teamId`'s side, then the score. Read only: the header cell opens
 * the match window, where the result is entered. Nothing until there is a score.
 */
export function GameScoreLine({ game, teamId }: { game: Game; teamId: string }) {
  const score = gameScore(game)
  if (!score) return null
  const side = game.homeTeamId === teamId ? 'home' : 'away'
  return (
    <span className="mt-1 flex justify-center text-xs font-normal">
      <ScoreLine score={score} side={side} />
    </span>
  )
}
