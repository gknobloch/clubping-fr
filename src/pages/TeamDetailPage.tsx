import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAppData } from '@/contexts/DataContext'
import { ICON_TARGET_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { teamPhaseEntries } from '@/lib/teamPhases'
import { gameDate, gameSchedule, isProvisionalSlot, isSlotConfirmed } from '@/lib/matchdays'
import { getTeamName } from '@/lib/teamName'
import { ClubLogo } from '@/components/ClubLogo'
import { GameQuickView } from '@/components/GameQuickView'
import { IdentityCard } from '@/components/IdentityCard'
import { MatchDate } from '@/components/MatchDate'
import { HomeIcon, AwayIcon, InfoIcon, PhaseSwitchButton } from '@/components/icons'
import { PhaseAvailabilitySection } from '@/components/PhaseAvailabilitySection'
import { PoolRounds } from '@/components/PoolRounds'
import { PoolStandings } from '@/components/PoolStandings'
import {
  EMPTY_PHASE_GRID,
  lentKeyTeam,
  phaseAvailabilityColumns,
  phaseAvailabilityGrid,
  playersRequired,
} from '@/lib/phaseAvailability'
import { unlicensedIds } from '@/lib/seasonLicences'
import { activeSeasonId } from '@/lib/season'
import { poolTitle } from '@/lib/poolLabel'

// Player/captain-facing team detail: identity + a phase switcher paging the
// phases this team (club + number) has played, each showing the phase
// planning (#623) and the games. Mirrors the mobile team detail +
// phase-games screens.
export function TeamDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const {
    teams, players, clubs, phases, divisions, groups, matchDays, games, gameSelections,
    gameAvailabilities, seasons, playerSeasonLicences, competitions,
  } = useAppData()
  const [phaseId, setPhaseId] = useState<string | undefined>(undefined)
  const [quickGame, setQuickGame] = useState<{ gameId: string; teamId: string } | null>(null)

  const baseTeam = teams.find((t) => t.id === id)
  const today = new Date().toISOString().slice(0, 10)

  // Phases this team played, chronological for the switcher.
  const ordered = useMemo(
    () =>
      baseTeam
        ? teamPhaseEntries(baseTeam, teams, phases, matchDays, games, { divisions }).sort((a, b) =>
            a.label.localeCompare(b.label),
          )
        : [],
    [baseTeam, teams, phases, matchDays, games, divisions],
  )

  // Default: the linked team's own phase, else the active one, else the most
  // recent — the app's rule (team/phase-games). « The most recent » alone
  // opened a phase retour prepared ahead (#649), whose undated games count as
  // played: Landser 2's page showed phase 2, empty, while phase 1 was on (#831).
  const fallbackPhaseId =
    ordered.find((e) => e.phaseId === baseTeam?.phaseId)?.phaseId ??
    ordered.find((e) => e.isActive)?.phaseId ??
    ordered[ordered.length - 1]?.phaseId
  const current = ordered.find((e) => e.phaseId === (phaseId ?? fallbackPhaseId)) ?? ordered[0]
  const idx = ordered.findIndex((e) => e.phaseId === current?.phaseId)

  const team = teams.find((t) => t.id === current?.teamId) ?? baseTeam
  const division = divisions.find((d) => d.id === team?.divisionId)
  const club = clubs.find((c) => c.id === team?.clubId)
  // The poule of the phase on screen: each phase has its own (#718).
  const group = groups.find((g) => g.id === team?.groupId)
  const games_ = useMemo(() => current?.games ?? [], [current])
  const totalGames = games_.length

  // The whole phase, a ratio per player (#623).
  const phaseGrid = useMemo(
    () =>
      team
        ? phaseAvailabilityGrid(team, games_, players, gameAvailabilities, gameSelections, {
            teams,
            games,
            matchDays,
            divisions,
          })
        : EMPTY_PHASE_GRID,
    [team, games_, players, gameAvailabilities, gameSelections, teams, games, matchDays, divisions],
  )
  const phaseColumns = useMemo(() => phaseAvailabilityColumns(games_), [games_])
  // Members the federation has not listed a licence for this season (#488):
  // the fact rides with the name, here as on the matrix.
  const unlicensed = useMemo(
    () =>
      unlicensedIds(
        playerSeasonLicences,
        activeSeasonId(seasons),
        players.filter((p) => p.clubId === team?.clubId),
      ),
    [playerSeasonLicences, seasons, players, team?.clubId],
  )

  if (!baseTeam || !team) {
    return (
      <div className="space-y-4">
        <Link to="/equipes" className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
          ← Équipes
        </Link>
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
          Équipe introuvable.
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <Link to="/equipes" className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
        ← Équipes
      </Link>

      {/* Identity */}
      <IdentityCard
        leading={
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-lg font-bold text-white"
            style={{ backgroundColor: team.color ?? '#e23b3b' }}
          >
            {team.number}
          </span>
        }
        title={getTeamName(team, clubs)}
        trailing={club && <ClubLogo clubId={club.id} logoUpdatedAt={club.logoUpdatedAt} sizeClass="h-11 w-11 sm:h-14 sm:w-14" />}
      >
        {division && <p className="text-slate-500">{division.displayName}</p>}
      </IdentityCard>

      {/* Phase switcher */}
      {current && (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-2 py-2 shadow-sm">
          <PhaseSwitchButton
            dir="prev"
            disabled={idx <= 0}
            onClick={() => idx > 0 && setPhaseId(ordered[idx - 1].phaseId)}
          />
          <span className="font-display text-sm font-semibold text-slate-800">{current.label}</span>
          <PhaseSwitchButton
            dir="next"
            disabled={idx >= ordered.length - 1}
            onClick={() => idx < ordered.length - 1 && setPhaseId(ordered[idx + 1].phaseId)}
          />
        </div>
      )}

      <PhaseAvailabilitySection
        grid={phaseGrid}
        columns={phaseColumns}
        required={playersRequired(team, groups, divisions)}
        unlicensed={unlicensed}
        onGame={(gameId) => setQuickGame({ gameId, teamId: team.id })}
        teamLabel={(t) => getTeamName(t, clubs)}
        keyTeam={lentKeyTeam(phaseGrid)}
      />

      {/* What the federation's calendar says about the poule (#647): where a
          club plays when not at home, where the sheets go, the deadline for
          postponements. It was on every match page (#718), saying the same
          thing on each: it is about the poule, so it lives with the team. */}
      {group?.note && (
        <section
          aria-label="À savoir sur la poule"
          className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm"
        >
          <h2 className="pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            {poolTitle(group, { divisions, competitions })}
          </h2>
          <ul className="space-y-0.5 text-sm text-slate-600">
            {group.note.split('\n').map((line) => <li key={line}>{line}</li>)}
          </ul>
        </section>
      )}

      {/* The poule's standings (#806), computed from the scores we hold. */}
      {group && <PoolStandings key={group.id} groupId={group.id} highlightTeamId={team.id} clubId={team.clubId} />}

      {/* Every rencontre of the poule, and who played (#865). */}
      {group && <PoolRounds key={`rounds-${group.id}`} groupId={group.id} clubId={team.clubId} />}

      {/* No «Joueurs» list under the planning (#630): its rows were the
          grid's rows, its count the grid's «Sél.», its renforts the grid's
          Renforts row. */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <h2 className="px-5 pt-4 pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Matchs
        </h2>
        {totalGames === 0 ? (
          <p className="px-5 pb-4 text-sm text-slate-400">Aucun match.</p>
        ) : (
          <ul className="px-5 pb-2">
            {games_.map((g) => {
              const md = g.matchDay
              const isHome = g.homeTeamId === team.id
              const opp = teams.find((t) => t.id === (isHome ? g.awayTeamId : g.homeTeamId))
              const date = md ? gameDate(g, md) : null
              const isPast = date ? date < today : false
              const dateLabel = date
                ? new Date(date + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
                : ''
              // Always the HOME club's time (#287): the game's own when it
              // has one, else the receiving team's default. Empty for a
              // fixture at an opponent whose playing day we don't know —
              // the viewing team's time says nothing about an away game.
              const time = md ? gameSchedule(g, md, isHome ? team : opp).time : ''
              // The FFTT's nominal date until the receiving club's playing
              // day is known (#429) — shown, but marked.
              const confirmed = md ? isSlotConfirmed(g, md, isHome ? team : opp) : true
              return (
                <li key={g.id} className="flex items-center justify-between gap-3 border-t border-slate-100 py-2.5">
                  <div className="flex h-7 min-w-0 items-center gap-2">
                    {md && (
                      <span className={`w-6 text-xs font-bold ${isPast ? 'text-slate-500' : 'text-accent-600'}`}>
                        J{md.number}
                      </span>
                    )}
                    <span className="text-slate-500" title={isHome ? 'Domicile' : 'Extérieur'}>
                      {isHome ? <HomeIcon /> : <AwayIcon />}
                    </span>
                    <span className="truncate text-sm text-slate-800">
                      {opp ? getTeamName(opp, clubs) : '—'}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {/* One line where the row has the width for it, two on a
                        phone: "19 sept. 16h00" is 110px, and set beside a
                        truncating opponent name it eats the name instead. */}
                    <span className="text-right text-sm text-slate-500">
                      <MatchDate label={dateLabel} confirmed={confirmed} provisional={isProvisionalSlot(g)} />
                      {time && (
                        <span className="block text-xs text-slate-400 md:ml-1 md:inline md:text-sm md:text-slate-500">
                          {time}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuickGame({ gameId: g.id, teamId: team.id })}
                      className={`text-slate-300 hover:text-accent-600 ${ICON_TARGET_CLASS}`}
                      title="Détails du match"
                      aria-label="Détails du match"
                    >
                      <InfoIcon />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {quickGame && (
        <GameQuickView
          gameId={quickGame.gameId}
          teamId={quickGame.teamId}
          onClose={() => setQuickGame(null)}
        />
      )}
    </div>
  )
}
