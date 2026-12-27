import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAppData } from '@/contexts/DataContext'
import { useViewedPhase } from '@/contexts/FederationContext'
import { TEXT_TARGET_CLASS } from '@/components/Button'
import { teamPhaseEntries } from '@/lib/teamPhases'
import { getTeamName } from '@/lib/teamName'
import { FederationTag } from '@/components/FederationTag'
import { ClubLogo } from '@/components/ClubLogo'
import { GameQuickView } from '@/components/GameQuickView'
import { IdentityCard } from '@/components/IdentityCard'
import { PhaseSwitchButton } from '@/components/icons'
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
import { federationOfPhase } from '@/lib/federations'
import { federationOfTeam } from '@/lib/licences'
import { unlicensedIds } from '@/lib/seasonLicences'
import { activeSeasonId } from '@/lib/season'
import { poolTitle } from '@/lib/poolLabel'

// Player/captain-facing team detail: identity + a phase switcher paging the
// phases this team (club + number) has played, each showing the phase
// planning (#623), then the poule: standings and rencontres. Mirrors the
// mobile team detail + phase-games screens.
export function TeamDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const {
    teams, players, clubs, phases, divisions, groups, matchDays, games, gameSelections,
    gameAvailabilities, seasons, playerSeasonLicences, competitions,
  } = useAppData()
  const [phaseId, setPhaseId] = useState<string | undefined>(undefined)
  const [quickGame, setQuickGame] = useState<{ gameId: string; teamId: string } | null>(null)

  const baseTeam = teams.find((t) => t.id === id)
  useViewedPhase(baseTeam?.phaseId)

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
  const phase = phases.find((p) => p.id === team?.phaseId)
  // The poule of the phase on screen: each phase has its own (#718).
  const group = groups.find((g) => g.id === team?.groupId)
  const games_ = useMemo(() => current?.games ?? [], [current])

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
        // The listing is the FFTT's: it says nothing under an AGR team.
        federationOfTeam(team, divisions, competitions),
      ),
    [playerSeasonLicences, seasons, players, team, divisions, competitions],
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
        {/* A club of two federations has a team 1 in each (#852). */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-500">
          {phase && <FederationTag federationId={federationOfPhase(phase)} />}
          {division && <p>{division.displayName}</p>}
        </div>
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

      {/* Every rencontre of the poule, dated, and who played (#865). Neither a
          «Joueurs» list (#630) nor a «Matchs» one: the planning's rows are the
          squad, its journées open the matches, and the poule dates them. */}
      {group && <PoolRounds key={`rounds-${group.id}`} groupId={group.id} clubId={team.clubId} />}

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
