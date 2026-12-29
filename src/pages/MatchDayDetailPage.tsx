import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { useMatchLookup } from '@/contexts/partialData'
import { useViewedPhase } from '@/contexts/FederationContext'
import { TEXT_TARGET_CLASS } from '@/components/Button'
import { ChevronRightIcon, LockIcon } from '@/components/icons'
import { LINEUP_LOCKED_NOTE, isLineupLocked } from '@/lib/importedResults'
import { useMatchDayEditing } from '@/lib/useMatchDayEditing'
import { gameDate, gameTime, isProvisionalSlot, isSlotConfirmed, playersCommittedElsewhere } from '@/lib/matchdays'
import { sortByName } from '@/lib/sortByName'
import { pointsFor } from '@/lib/phasePoints'
import { competitionGroupOf, competitionOfDivision, eligiblePlayers } from '@/lib/competitionEligibility'
import { activeSeasonId } from '@/lib/season'
import { unlicensedIds } from '@/lib/seasonLicences'
import { withSeasonCategory } from '@/lib/seasonCategories'
import { ShareGameButton } from '@/components/ShareGameButton'
import { GameResult } from '@/components/GameResult'
import { MatchVenueLink } from '@/components/MatchVenueLink'
import { getMatchVenue } from '@/lib/venue'
import { MatchDate } from '@/components/MatchDate'
import { SelectionSheet } from '@/components/SelectionSheet'
import { MatchSheetView, type MatchSheetPlayer } from '@/components/MatchSheetView'
import { LicenceBadge } from '@/components/LicenceBadge'
import { AvailabilityButtons, AvailabilityPills } from '@/components/Availability'
import type { Player } from '@/types'
import { federationOfTeam, licenceOf } from '@/lib/licences'
import { agrPickNote } from '@/lib/brulage'
import { affiliationNumberIn } from '@/lib/federations'
import { declinedPicks, declinedPicksWarning } from '@/lib/declinedPicks'
import { gameViewTeamId } from '@/lib/gameShare'

/**
 * One team's view of one game: the roster laid out vertically with its
 * availability and line-up controls.
 *
 * The matrix on /journees is the right tool on a wide screen, but it is 964px
 * of columns — it cannot be made to fit a phone (#306). This is the mobile
 * answer, and it mirrors the native app's match screen so the two platforms
 * teach the same model. It renders at any width so a shared link works
 * anywhere; only the way in is mobile-only.
 */
export function MatchDayDetailPage() {
  const { gameId } = useParams<{ gameId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTeamId = searchParams.get('equipe')

  const { user } = useAuth()
  const {
    teams, players, clubs, matchDays, games, divisions, gameSelections, playerPhasePoints,
    competitions, competitionGroups, memberGroups, setGameSelection,
    playerSeasonCategories, playerSeasonLicences, seasons, phases, isPartial, reloadFailed,
  } = useAppData()

  const game = games.find((g) => g.id === gameId)
  const looking = useMatchLookup(gameId, !!game)
  // A link without `?equipe=`, or naming neither side, still opens the match
  // (#819): on the viewer's side, else their club's, else the home team's.
  const teamId = game
    ? gameViewTeamId({ game, teams, gameSelections, viewer: user, requested: requestedTeamId })
    : null
  const team = teams.find((t) => t.id === teamId)
  useViewedPhase(team?.phaseId)
  const matchDay = game ? matchDays.find((md) => md.id === game.matchDayId) : undefined

  const {
    getAvailability,
    canEditAvailability,
    isOverride,
    canEditGameSelection,
    isEligibleForTeam,
    myClubTeamsInPhase,
    getTeamLabel,
    setGameAvailability,
    clearGameAvailability,
  } = useMatchDayEditing(team?.phaseId ?? null)

  // Say which side is shown, in place: sharing and reloading then name it.
  useEffect(() => {
    if (teamId && teamId !== requestedTeamId) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.set('equipe', teamId)
        return next
      }, { replace: true })
    }
  }, [teamId, requestedTeamId, setSearchParams])

  const [composing, setComposing] = useState(false)
  const [showingSheet, setShowingSheet] = useState(false)

  const roster = useMemo(() => {
    if (!team) return [] as Player[]
    const byId = new Map(players.map((p) => [p.id, p]))
    return sortByName(
      (team.playerIds ?? []).map((pid) => byId.get(pid)).filter((p): p is Player => p != null)
    )
  }, [team, players])

  if (looking) return <p className="p-6 text-center text-sm text-slate-500">Chargement du match…</p>
  if (!game || !team || !matchDay) {
    return (
      <div className="flex flex-col gap-4">
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          {!game && isPartial && reloadFailed
            ? 'Ce match n’a pas pu être chargé. Vérifiez votre connexion et réessayez.'
            : 'Match introuvable.'}
        </p>
        <Link to="/journees" className={`text-sm font-medium text-accent-600 hover:text-accent-700 ${TEXT_TARGET_CLASS}`}>
          ← Retour aux journées
        </Link>
      </div>
    )
  }

  const isHome = game.homeTeamId === team.id
  const opponentId = isHome ? game.awayTeamId : game.homeTeamId
  const playersPerGame = divisions.find((d) => d.id === team.divisionId)?.playersPerGame ?? 4

  const lineup = gameSelections.find((s) => s.gameId === game.id && s.teamId === team.id)
  const selectedIds = lineup?.playerIds ?? []

  // Players picked for this team without being on its roster. They only appear
  // in the "Autres joueurs" matrix, which is desktop-only, so without this they
  // would silently vanish from the line-up on a phone (#306).
  const rosterIds = new Set(roster.map((p) => p.id))
  const borrowed = sortByName(players.filter((p) => selectedIds.includes(p.id) && !rosterIds.has(p.id)))
  const availableCount = roster.filter((p) => getAvailability(game.id, p.id) === 'available').length

  // Club players outside the roster who are still eligible for this team this
  // round (brûlage), and admitted by the competition its division belongs to
  // (#482). Ineligible ones are left out here rather than shown disabled: this
  // sheet is the line-up itself, not a browse of the club.
  // The category comes off the season, not off the licensee (#482), so it has
  // to be resolved before the rule can read it — otherwise everyone here is
  // "sans catégorie" and a competition that names its categories admits nobody.
  const teamCompetition = competitionOfDivision(team.divisionId, divisions, competitions)
  const eligibleOthers = eligiblePlayers(
    withSeasonCategory(
      players.filter(
        (p) =>
          p.clubId === team.clubId &&
          p.status === 'active' &&
          !rosterIds.has(p.id) &&
          isEligibleForTeam(p.id, team.id, matchDay.id),
      ),
      playerSeasonCategories,
      activeSeasonId(seasons),
    ),
    teamCompetition,
    // …and by the club's group for it, if it set one (#604).
    teamCompetition && competitionGroupOf(team.clubId, teamCompetition.id, competitionGroups, memberGroups),
  )

  // Whose licence the federation has not listed this season (#488). Not a
  // filter: an unvalidated licence is usually a renewal in flight, so the sheet
  // says so beside the name rather than removing them from it.
  // Not memoised: this sits past the component's early returns, where a hook
  // may not go, and it is one pass over the club.
  // Said under an FFTT team only: the listing is the FFTT's.
  const unlicensed = unlicensedIds(
    playerSeasonLicences,
    activeSeasonId(seasons),
    players.filter((p) => p.clubId === team.clubId),
    federationOfTeam(team, divisions, competitions),
  )

  const pickedUnlicensed = players
    .filter((p) => selectedIds.includes(p.id) && unlicensed.has(p.id))
    .map((p) => `${p.firstName} ${p.lastName}`)

  // Already fielded by another of the club's teams this round — pickable
  // nowhere else, so the sheet locks them and says where they are.
  const committedElsewhere = playersCommittedElsewhere(
    team.id,
    matchDay.number,
    myClubTeamsInPhase,
    games,
    matchDays,
    gameSelections,
    // The AGR's art. 30 (#651).
    { divisions, competitions },
  )

  // Points belong to the phase, not to the fielding team (#384), so a renfort
  // brings their own — no sweep across the club's other teams to find them.
  const pointsForPlayer = (playerId: string) =>
    pointsFor(playerPhasePoints, team.phaseId, playerId)

  const lineUp: MatchSheetPlayer[] = selectedIds
    .map((id) => players.find((p) => p.id === id))
    .filter((p): p is Player => p != null)
    .map((p) => ({
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      // The licence of the federation this match is played in (#644).
      license: licenceOf(p, federationOfTeam(team, divisions, competitions)) || undefined,
      points: pointsForPlayer(p.id) || undefined,
    }))

  const date = gameDate(game, matchDay)
  const homeTeam = teams.find((t) => t.id === game.homeTeamId)
  // The receiving club's time (#287), never this team's when it travels.
  const time = gameTime(game, matchDay, homeTeam)
  const dateLabel = new Date(date + 'T12:00:00').toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  // Corrected by hand until the published sheet is imported (#866).
  const lineupLocked = isLineupLocked(gameSelections, game.id, team.id)
  const runsTeam = canEditGameSelection(team.id)
  const canEditSel = runsTeam && !lineupLocked
  const compoOk = selectedIds.length === playersPerGame
  // Picked, yet answered « Non » (#816): still allowed — they may have
  // confirmed some other way — but never a green « Compo 4/4 » in silence.
  const declined = declinedPicks(
    players.filter((p) => selectedIds.includes(p.id)),
    (playerId) => getAvailability(game.id, playerId),
  )
  // Whoever may answer for them, except themselves: a player who said no and
  // now plays just answers « Oui » on their own row.
  const mayConfirmPresence = (playerId: string) =>
    playerId !== user?.id && canEditAvailability(playerId, team.id)
  const confirmPresence = (playerIds: string[]) => {
    for (const playerId of playerIds) {
      setGameAvailability(game.id, playerId, 'available', isOverride(playerId, team.id))
    }
  }
  const availOk = availableCount >= playersPerGame

  return (
    <div className="flex flex-col gap-4">
      <Link
        to="/journees"
        className="inline-flex h-11 items-center text-sm font-medium text-accent-600 hover:text-accent-700 md:h-auto"
      >
        ← Retour aux journées
      </Link>

      {/* Summary */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          Journée {matchDay.number}
        </p>
        <h1 className="mt-1 flex items-center gap-2 font-display text-xl font-semibold text-slate-800">
          {team.color && (
            <span
              className="inline-block h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: team.color }}
              aria-hidden
            />
          )}
          {getTeamLabel(team.id)}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {isHome ? 'Reçoit' : 'Se déplace à'} {getTeamLabel(opponentId)}
        </p>
        {/* The result (#793, #801), right under the fixture: after the match
            it is the first thing anyone opening this screen wants. */}
        <div className="mt-2 empty:hidden">
          <GameResult game={game} teamId={team.id} date={date} large />
        </div>
        {/* When and where in one column beside the calendar icon, as in the
            app's match header: stacked under the icon's 44px row instead, the
            venue pushed «Composer l'équipe» off a phone screen (#611). */}
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="text-sm text-slate-500">
              <MatchDate
                label={dateLabel}
                confirmed={isSlotConfirmed(game, matchDay, homeTeam)}
                provisional={isProvisionalSlot(game)}
              />
              {time ? ` · ${time}` : ''}
            </p>
            <MatchVenueLink venue={getMatchVenue(homeTeam, clubs)} />
          </div>
          <ShareGameButton game={game} matchDay={matchDay} team={team} />
        </div>

        <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
          <span
            className={`rounded-full px-2.5 py-1 ${availOk ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}
          >
            {availableCount} dispo
          </span>
          <span
            className={`rounded-full px-2.5 py-1 ${!compoOk ? 'bg-red-100 text-red-800' : declined.length > 0 ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}
          >
            Compo {selectedIds.length}/{playersPerGame}
            {/* #816 — on the compo's own chip, not as a banner: the licence
                banner (#488) already spends the one line a phone can give
                before « Composer l'équipe » leaves the screen, and a chip of
                its own wrapped. Who it is reads on their row below, beside the
                OUI that confirms. */}
            {declined.length > 0 && (
              <span
                role="alert"
                aria-label={declinedPicksWarning(declined.map((p) => `${p.firstName} ${p.lastName}`))}
              >
                {' · '}⚠ {declined.length} « Non »
              </span>
            )}
          </span>
        </div>
      </div>

      {/* The line-up as it stands, not only as it is being made (#488): nobody
          reopens the sheet to check, and this is the screen a captain lands on
          the morning of the match. */}
      {pickedUnlicensed.length > 0 && (
        // One line, deliberately: a taller banner pushes «Composer l'équipe»
        // off a phone screen, and the controls are what this page is for. The
        // names are here, the full sentence is in the sheet.
        <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
          ⚠ {pickedUnlicensed.join(', ')} — licence non validée cette saison.
        </p>
      )}

      {/* Availability — the whole roster, one row each, with the same
          OUI/PE/NON control the Accueil card and the game modal use. Composing
          is a separate step below rather than a second column here: picking a
          line-up is one decision about a group, not a series of per-player
          ones (#382). */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Disponibilités
        </h2>
        {roster.length === 0 ? (
          <p className="px-4 py-4 text-sm text-slate-500">Aucun joueur dans l'effectif.</p>
        ) : (
          <ul>
            {[...roster, ...borrowed].map((player) => {
              const status = getAvailability(game.id, player.id)
              const canEditAv = canEditAvailability(player.id, team.id)
              const isMe = player.id === user?.id
              const isBorrowed = !rosterIds.has(player.id)
              const isPicked = selectedIds.includes(player.id)
              return (
                <li
                  key={player.id}
                  className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 last:border-b-0"
                >
                  <span className="flex min-w-0 flex-col">
                    {/* min-w-0 on the row too, or the name cannot truncate
                        inside it and a second badge pushes the roster sideways
                        on a phone — caught by e2e/journees-mobile.spec.ts. */}
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`truncate text-sm ${isMe ? 'font-semibold text-accent-600' : 'text-slate-800'} ${player.id === team.captainId ? 'font-bold' : ''}`}
                      >
                        {player.firstName} {player.lastName}
                      </span>
                      {isBorrowed && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          Renfort
                        </span>
                      )}
                      {unlicensed.has(player.id) && <LicenceBadge />}
                    </span>
                    {isPicked && (status === 'unavailable' ? (
                      <span className="text-[11px] font-medium text-amber-700">⚠ Sélectionné</span>
                    ) : (
                      <span className="text-[11px] font-medium text-green-700">Sélectionné</span>
                    ))}
                  </span>
                  {canEditAv ? (
                    <AvailabilityButtons
                      size="sm"
                      status={status}
                      onSet={(v) => setGameAvailability(game.id, player.id, v, isOverride(player.id, team.id))}
                      onClear={() => clearGameAvailability(game.id, player.id)}
                    />
                  ) : (
                    <AvailabilityPills size="sm" status={status} />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Shortcuts, in the native app's order. "Feuille de match" is app-only
          for now and is deliberately absent rather than stubbed. */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {runsTeam && lineupLocked && (
          // Locked rather than gone, as in the app (#868): the lock says why.
          <div
            className="flex min-h-11 items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 text-slate-500"
            title={LINEUP_LOCKED_NOTE}
          >
            <span className="font-medium">Composer l'équipe<span className="sr-only"> — {LINEUP_LOCKED_NOTE}</span></span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-sm font-semibold">{selectedIds.length}/{playersPerGame}</span>
              <LockIcon className="h-4 w-4" />
            </span>
          </div>
        )}
        {canEditSel && (
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50"
          >
            <span className="font-medium text-slate-800">Composer l'équipe</span>
            <span className="flex shrink-0 items-center gap-2">
              <span className={`text-sm font-semibold ${compoOk && declined.length === 0 ? 'text-green-700' : 'text-amber-600'}`}>
                {selectedIds.length}/{playersPerGame}
              </span>
              <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowingSheet(true)}
          className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 text-left hover:bg-slate-50"
        >
          <span className="font-medium text-slate-800">Feuille de match</span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
        </button>
        <Link
          to={`/equipes/${team.id}`}
          className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"
        >
          <span className="font-medium text-slate-800">Tous les matchs de l'équipe</span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-slate-400" />
        </Link>
      </div>

      {showingSheet && (
        <MatchSheetView
          matchup={isHome ? `${getTeamLabel(team.id)} – ${getTeamLabel(opponentId)}` : `${getTeamLabel(opponentId)} – ${getTeamLabel(team.id)}`}
          clubName={clubs.find((c) => c.id === team.clubId)?.displayName ?? ''}
          affiliationNumber={affiliationNumberIn(clubs.find((c) => c.id === team.clubId), federationOfTeam(team, divisions, competitions))}
          players={lineUp}
          side={lineup?.sheetSide ?? (isHome ? 'home' : 'away')}
          locked={lineupLocked}
          onChange={canEditSel ? (ids, side) => setGameSelection(game.id, team.id, ids, false, side) : undefined}
          federationId={federationOfTeam(team, divisions, competitions)}
          onClose={() => setShowingSheet(false)}
        />
      )}

      {composing && canEditSel && (
        <SelectionSheet
          teamLabel={getTeamLabel(team.id)}
          playersPerGame={playersPerGame}
          roster={roster}
          others={eligibleOthers}
          initialSelection={selectedIds}
          availabilityOf={(playerId) => getAvailability(game.id, playerId)}
          committedElsewhere={committedElsewhere}
          unlicensed={unlicensed}
          pickNote={(playerId) => agrPickNote(
            playerId, team, myClubTeamsInPhase, matchDays, games, gameSelections, matchDay.id,
            { teams, phases, divisions, competitions },
          )}
          mayConfirmPresence={mayConfirmPresence}
          onConfirmPresence={confirmPresence}
          onSave={(playerIds) => setGameSelection(game.id, team.id, playerIds)}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  )
}
