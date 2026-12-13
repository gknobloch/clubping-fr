import { useMemo, useState } from 'react'
import { SelectionPanel, SelectionRow, SelectionSectionLabel } from '@/components/SelectionPanel'
import { AVAILABILITY_COLORS, AVAILABILITY_LABELS } from '@/components/availabilityControls'
import { sortByName } from '@/lib/sortByName'
import {
  PLAYER_SEARCH_LABEL,
  PLAYER_SEARCH_THRESHOLD,
  filterPlayersBySearch,
} from '@/lib/playerSearch'
import { selectablePlayers } from '@/lib/playerVisibility'
import { LicenceBadge } from '@/components/LicenceBadge'
import { agrTitularityWarning, type AgrPickNote } from '@/lib/brulage'
import {
  CONFIRM_PRESENCE_LABEL, declinedPickQuestion, declinedPicks, declinedPicksWarning,
} from '@/lib/declinedPicks'
import { useConfirm } from '@/components/useConfirm'
import { NEUTRAL_BUTTON_CLASS } from '@/components/Button'
import type { AvailabilityStatus, Player } from '@/types'

/**
 * Line-up picker, mirroring the native app's CaptainSelectionSheet: this team's
 * roster under "Cette équipe", then the club players still eligible under
 * "Autres joueurs" (#382).
 *
 * It replaced a per-player team dropdown on each roster row, which asked the
 * captain to think one player at a time about a decision they make as a group
 * — "who are my four?" — and offered no way at all to reach beyond the roster
 * from a phone (#380).
 *
 * Choices are held locally and applied on Enregistrer, so a half-made line-up
 * is never written and Annuler really cancels.
 */
export function SelectionSheet({
  teamLabel,
  playersPerGame,
  roster,
  others,
  initialSelection,
  availabilityOf,
  /** playerId → team number already fielding them this round. */
  committedElsewhere,
  /** Those the federation has not listed a licence for this season (#488). */
  unlicensed,
  pickNote,
  mayConfirmPresence,
  onConfirmPresence,
  onSave,
  onClose,
}: {
  teamLabel: string
  playersPerGame: number
  roster: Player[]
  others: Player[]
  initialSelection: string[]
  availabilityOf: (playerId: string) => AvailabilityStatus | undefined
  committedElsewhere: Map<string, number>
  unlicensed?: ReadonlySet<string>
  /** At the AGR, what fielding a player above their team counts toward (#683). */
  pickNote?: (playerId: string) => AgrPickNote | null
  /**
   * Whether the viewer may turn this player's « Non » into « Oui » (#816) —
   * `mayAnswerFor`, which stops short of a general administrator (#462).
   * Absent, nobody is asked and the warning has no button.
   */
  mayConfirmPresence?: (playerId: string) => boolean
  /** The picked players whose presence was confirmed: written before the line-up. */
  onConfirmPresence?: (playerIds: string[]) => void
  onSave: (playerIds: string[]) => void
  onClose: () => void
}) {
  const [selection, setSelection] = useState<string[]>(initialSelection)
  const [limitHit, setLimitHit] = useState(false)
  const [query, setQuery] = useState('')
  // « Présence confirmée », held like the line-up itself: written on
  // Enregistrer, dropped on Annuler (#816).
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(() => new Set())
  const [confirm, confirmDialog] = useConfirm()

  const statusOf = (playerId: string): AvailabilityStatus | undefined =>
    confirmed.has(playerId) && selection.includes(playerId) ? 'available' : availabilityOf(playerId)
  const confirmPresence = (playerId: string) =>
    setConfirmed((prev) => new Set(prev).add(playerId))

  const full = selection.length >= playersPerGame

  // Named, not counted: a captain needs to know *who* to check on, and the
  // sheet is where the mistake would be made (#488).
  const pickedUnlicensed = useMemo(() => {
    if (!unlicensed?.size) return []
    return [...roster, ...others]
      .filter((p) => selection.includes(p.id) && unlicensed.has(p.id))
      .map((p) => `${p.firstName} ${p.lastName}`)
  }, [selection, roster, others, unlicensed])

  // The fourth match above one's team moves the titularity (art. 29): allowed,
  // and said by name before Enregistrer rather than discovered at the table.
  const titularityWarning = useMemo(() => {
    if (!pickNote) return null
    return agrTitularityWarning([...roster, ...others]
      .filter((p) => selection.includes(p.id))
      .flatMap((p) => {
        const team = pickNote(p.id)?.becomesTitularOf
        return team ? [{ name: `${p.firstName} ${p.lastName}`, team }] : []
      }))
  }, [pickNote, selection, roster, others])

  // Someone who answered « Non » is still picked — they may have confirmed some
  // other way — but whoever composes is asked first (#816). Either answer
  // keeps the pick; the question only decides the availability.
  const declined = useMemo(
    () => declinedPicks(
      [...roster, ...others].filter((p) => selection.includes(p.id)),
      (id) => (confirmed.has(id) ? 'available' : availabilityOf(id)),
    ),
    [roster, others, selection, confirmed, availabilityOf],
  )

  const toggle = async (playerId: string) => {
    setLimitHit(false)
    const adding = !selection.includes(playerId) && selection.length < playersPerGame
    if (adding && availabilityOf(playerId) === 'unavailable' && !confirmed.has(playerId)
      && mayConfirmPresence?.(playerId)) {
      const player = [...roster, ...others].find((p) => p.id === playerId)
      const name = player ? `${player.firstName} ${player.lastName}` : 'Ce joueur'
      if (await confirm({ ...declinedPickQuestion(name), tone: 'accent' })) confirmPresence(playerId)
    }
    setSelection((prev) => {
      if (prev.includes(playerId)) return prev.filter((id) => id !== playerId)
      // The web has no native alert to fall back on, and #375 established we do
      // not want one: the limit is said in the sheet instead.
      if (prev.length >= playersPerGame) {
        setLimitHit(true)
        return prev
      }
      return [...prev, playerId]
    })
  }

  // The callers already keep archived players out of `others`; the roster is
  // the team's own list, where one may have been archived since (#454). Kept
  // when already picked, so a stale name can still be removed.
  const sortedRoster = useMemo(
    () => sortByName(selectablePlayers(roster, initialSelection)),
    [roster, initialSelection],
  )
  const sortedOthers = useMemo(() => sortByName(others), [others])

  // Past a dozen names this stops being a list you read (#454). Counted over
  // the whole sheet rather than one section: it is the scrolling that hurts.
  const searchable = sortedRoster.length + sortedOthers.length > PLAYER_SEARCH_THRESHOLD
  const shownRoster = searchable ? filterPlayersBySearch(sortedRoster, query) : sortedRoster
  const shownOthers = searchable ? filterPlayersBySearch(sortedOthers, query) : sortedOthers
  const noMatch = searchable && query.trim() !== '' && shownRoster.length + shownOthers.length === 0

  const row = (player: Player) => {
    const picked = selection.includes(player.id)
    const lockedTeam = picked ? undefined : committedElsewhere.get(player.id)
    const locked = lockedTeam !== undefined
    const status = statusOf(player.id)
    const note = locked ? null : pickNote?.(player.id)
    return (
      <SelectionRow
        key={player.id}
        picked={picked}
        disabled={locked}
        dimmed={locked}
        onToggle={() => void toggle(player.id)}
        label={`${player.firstName} ${player.lastName}`}
        badge={(unlicensed?.has(player.id) || note) && (
          <>
            {unlicensed?.has(player.id) && <LicenceBadge />}
            {note && (
              <span className={`shrink-0 text-xs ${note.becomesTitularOf ? 'font-semibold text-amber-800' : 'text-slate-500'}`}>
                {note.label}
              </span>
            )}
          </>
        )}
        trailing={
          locked ? (
            <span className="shrink-0 text-xs text-slate-500">Équipe {lockedTeam}</span>
          ) : status ? (
            <span
              className="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold"
              style={{ backgroundColor: `${AVAILABILITY_COLORS[status]}22`, color: AVAILABILITY_COLORS[status] }}
            >
              {AVAILABILITY_LABELS[status]}
            </span>
          ) : (
            <span className="shrink-0 text-xs text-slate-400">—</span>
          )
        }
      />
    )
  }

  return (
    <SelectionPanel
      titleId="selection-title"
      title={<>Sélection — {teamLabel} ({selection.length}/{playersPerGame})</>}
      header={
        <>
          {pickedUnlicensed.length > 0 && (
            <p role="alert" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {pickedUnlicensed.length === 1
                ? `${pickedUnlicensed[0]} n’a pas de licence validée pour cette saison à la FFTT.`
                : `${pickedUnlicensed.length} joueurs alignés n’ont pas de licence validée pour cette saison à la FFTT : ${pickedUnlicensed.join(', ')}.`}
              {' '}Vérifiez avant la rencontre.
            </p>
          )}
          {declined.length > 0 && (
            <div role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p>{declinedPicksWarning(declined.map((p) => `${p.firstName} ${p.lastName}`))}</p>
              {declined.some((p) => mayConfirmPresence?.(p.id)) && (
                <ul className="mt-1.5 flex flex-col gap-1.5">
                  {declined.filter((p) => mayConfirmPresence?.(p.id)).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{p.firstName} {p.lastName}</span>
                      <button
                        type="button"
                        onClick={() => confirmPresence(p.id)}
                        className={`${NEUTRAL_BUTTON_CLASS} shrink-0`}
                      >
                        {CONFIRM_PRESENCE_LABEL}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {titularityWarning && (
            <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {titularityWarning}
            </p>
          )}
          {limitHit && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Maximum {playersPerGame} joueurs par match. Retirez un joueur avant d’en ajouter un
              autre.
            </p>
          )}
        </>
      }
      search={searchable
        ? { id: 'selection-search', label: PLAYER_SEARCH_LABEL, value: query, onChange: setQuery }
        : undefined}
      onCancel={onClose}
      onSave={() => {
        const nowYes = selection.filter((id) => confirmed.has(id))
        if (nowYes.length > 0) onConfirmPresence?.(nowYes)
        onSave(selection)
        onClose()
      }}
      footer={full && (
        <p className="px-4 pb-4 text-center text-xs text-slate-500">Composition complète.</p>
      )}
    >
      {/* Without a query the header shows even on an empty roster, as it always
          has; while filtering an empty section is just noise. */}
      {(shownRoster.length > 0 || query.trim() === '') && (
        <>
          <SelectionSectionLabel first>Cette équipe</SelectionSectionLabel>
          <ul>{shownRoster.map(row)}</ul>
        </>
      )}

      {shownOthers.length > 0 && (
        <>
          <SelectionSectionLabel>Autres joueurs</SelectionSectionLabel>
          <ul>{shownOthers.map(row)}</ul>
        </>
      )}

      {noMatch && (
        <p className="px-4 py-8 text-center text-sm text-slate-500">
          Aucun joueur ne correspond à « {query.trim()} ».
        </p>
      )}
      {confirmDialog}
    </SelectionPanel>
  )
}
