import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAppData } from '@/contexts/DataContext'
import { SecondaryButton, TEXT_TARGET_CLASS } from '@/components/Button'
import { Avatar } from '@/components/Avatar'
import { ClubLogo } from '@/components/ClubLogo'
import { IdentityCard } from '@/components/IdentityCard'
import { PlayerPhaseHistory, InfoRow } from '@/components/PlayerPhaseHistory'
import { ModalShell } from '@/components/ModalShell'
import { useAuth } from '@/contexts/AuthContext'
import { categoryDisplay } from '@/lib/playerCategories'
import { activeSeasonId } from '@/lib/season'
import { categoryFor } from '@/lib/seasonCategories'
import { clubLicences } from '@/lib/seasonLicences'
import { LicenceBadge } from '@/components/LicenceBadge'
import { ChecklistDialog } from '@/components/ChecklistDialog'
import { clubMemberGroups, groupsOfMember, mayManageMemberGroups } from '@/lib/memberGroups'
import { licenceLabel, licencesOf } from '@/lib/licences'
import { clubsToAddTo, linkedProfiles, mayEditPerson } from '@/lib/linkedProfiles'
import { AddToClubDialog } from '@/components/AddToClubDialog'
import { PersonDelegates } from '@/components/PersonDelegates'
import { SharedAddresses } from '@/components/SharedAddresses'
import { Namesakes } from '@/components/Namesakes'
import { MergePersonDialog } from '@/components/MergePersonDialog'
import { useConfirm } from '@/components/useConfirm'
import { LicenceNumbers } from '@/components/LicenceNumbers'

export function PlayerDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const { user } = useAuth()
  const {
    players, clubs, federations = [], playerSeasonCategories, playerSeasonLicences, seasons,
    memberGroups, setGroupsOfMember, deleteUnusedProfile,
  } = useAppData()
  const navigate = useNavigate()
  const [confirm, confirmDialog] = useConfirm()
  const [mergingPerson, setMergingPerson] = useState(false)
  const [duplicateError, setDuplicateError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(false)
  const [editingGroups, setEditingGroups] = useState(false)
  const [addingToClub, setAddingToClub] = useState(false)
  // Settling a shared address names a delegate: the list below reloads.
  const [delegatesVersion, setDelegatesVersion] = useState(0)

  const player = players.find((p) => p.id === id)
  const club = clubs.find((c) => c.id === player?.clubId)

  // A category belongs to a season (#482); the one shown is the season being
  // played.
  const seasonId = activeSeasonId(seasons)
  const category = categoryFor(playerSeasonCategories, seasonId, player?.id)
  // Did the federation list their licence this season? (#488) Judged against
  // their own club, since one club's import says nothing about another's — and
  // by it: another club does not read what other licence they hold (#870).
  const unlicensed = player && (user?.role === 'general_admin' || player.clubId === user?.clubId)
    && clubLicences(
      playerSeasonLicences,
      seasonId,
      players.filter((p) => p.clubId === player.clubId),
    ).statusOf(player.id) === 'missing'
  // The club's groups (#602), and the ones this member is in. The payload only
  // carries the viewer's own club's, so a member of another club reads none.
  const clubGroups = clubMemberGroups(memberGroups, player?.clubId)
  const memberOf = groupsOfMember(clubGroups, player?.id)
  const canFileGroups = mayManageMemberGroups(user, player?.clubId)
  // Their profiles in other clubs, linked by the address (#640), and the clubs
  // this viewer may add them to (#644).
  const otherProfiles = player ? linkedProfiles(player, players) : []
  const addableClubs = player ? clubsToAddTo(player, user, clubs, players) : []

  if (!player) {
    return (
      <div className="space-y-4">
        <Link to="/joueurs" className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
          ← Joueurs
        </Link>
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
          Joueur introuvable.
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <Link to="/joueurs" className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}>
        ← Joueurs
      </Link>

      {/* Identity */}
      <IdentityCard
        leading={
          <button
            type="button"
            onClick={() => player.avatarUpdatedAt && setZoom(true)}
            className={player.avatarUpdatedAt ? 'cursor-zoom-in' : 'cursor-default'}
            aria-label="Agrandir l'avatar"
          >
            <Avatar
              playerId={player.id}
              avatarUpdatedAt={player.avatarUpdatedAt}
              firstName={player.firstName}
              lastName={player.lastName}
              size={64}
            />
          </button>
        }
        title={(
          <span className="flex flex-wrap items-center gap-2">
            {player.firstName} {player.lastName}
            {unlicensed && <LicenceBadge />}
          </span>
        )}
        trailing={club && <ClubLogo clubId={club.id} logoUpdatedAt={club.logoUpdatedAt} size={64} />}
      >
        {club && <p className="text-slate-500">{club.displayName}</p>}
      </IdentityCard>

      {/* Informations (player-level — not phase-relative) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Informations
        </h2>
        <dl className="divide-y divide-slate-100">
          {/* One row per federation (#644): Gilles holds an FFTT and an AGR licence. */}
          {licencesOf(player).map((l) => (
            <InfoRow key={l.federationId} label={licenceLabel(l.federationId, federations)} value={l.number} />
          ))}
          <InfoRow
            label="Catégorie"
            value={categoryDisplay(category) || 'Inconnue'}
          />
          {player.email && <InfoRow label="Email" value={player.email} />}
          {player.phone && <InfoRow label="Téléphone" value={player.phone} />}
        </dl>
      </section>

      {/* Groups (#602) — only once the club has any: before that there is
          nothing to be in, and nothing to file anybody into. */}
      {clubGroups.length > 0 && (
        <section
          aria-labelledby="player-groups-title"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="player-groups-title" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Groupes
            </h2>
            {canFileGroups && (
              <button
                type="button"
                onClick={() => setEditingGroups(true)}
                className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
              >
                Modifier
              </button>
            )}
          </div>
          {memberOf.length === 0 ? (
            <p className="text-sm text-slate-400">Dans aucun groupe.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {memberOf.map((g) => (
                <li key={g.id}>
                  <Link
                    to={`/joueurs?groupes=${encodeURIComponent(g.id)}`}
                    className="inline-flex min-h-11 items-center rounded-full bg-slate-100 px-3 text-sm font-medium text-slate-700 hover:bg-slate-200 md:min-h-0 md:py-1"
                  >
                    {g.displayName}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Other clubs (#644): Gilles plays the FFTT at Rixheim and the AGR at
          Landser — one profile in each, linked by the address. */}
      {(otherProfiles.length > 0 || addableClubs.length > 0) && (
        <section
          aria-labelledby="player-clubs-title"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 id="player-clubs-title" className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Autres clubs
            </h2>
            {addableClubs.length > 0 && (
              <button
                type="button"
                onClick={() => setAddingToClub(true)}
                className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
              >
                Ajouter à un autre club
              </button>
            )}
          </div>
          {otherProfiles.length === 0 ? (
            <p className="text-sm text-slate-400">Licencié dans ce seul club.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {otherProfiles.map((p) => (
                <li key={p.id}>
                  <Link
                    to={`/joueurs/${encodeURIComponent(p.id)}`}
                    className="flex min-h-11 items-center justify-between gap-2 text-sm text-slate-800 hover:text-accent-700 md:min-h-0 md:py-1.5"
                  >
                    <span className="font-medium">{clubs.find((c) => c.id === p.clubId)?.displayName ?? p.clubId}</span>
                    <span className="text-slate-500"><LicenceNumbers member={p} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Delegations (#655) — for someone who cannot ask for themselves (a
          child with no address, 4 bis): the general admin, and the admin of
          every club the person plays in — the rule that guards their name and
          address. The person manages their own from « Mon compte ». */}
      {player.personId && player.id !== user?.id && mayEditPerson(player, user, players) && (
        <section
          aria-labelledby="player-delegates-title"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <h2 id="player-delegates-title" className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Délégations
          </h2>
          <div className="space-y-4">
            {user?.role === 'general_admin' && (
              <SharedAddresses personId={player.personId} onSettled={() => setDelegatesVersion((v) => v + 1)} />
            )}
            {/* The same name in another club, nothing to tie them (#731). */}
            {user?.role === 'general_admin' && <Namesakes personId={player.personId} />}
            <PersonDelegates key={delegatesVersion} personId={player.personId} mode="admin" idPrefix="player" />
          </div>
        </section>
      )}

      {/* Two cards for one licensee (#733): the FFTT's Rambeau and the AGR's
          Rambeaux, or a profile made by mistake. The general admin's. */}
      {user?.role === 'general_admin' && player.personId && (
        <section
          aria-labelledby="player-duplicates-title"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          {confirmDialog}
          <h2 id="player-duplicates-title" className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Fiche en double
          </h2>
          <p className="text-sm text-slate-600">
            Le même licencié sous deux noms, d’une fédération à l’autre ? Réunissez les deux personnes. Un
            profil créé par erreur, jamais utilisé, se supprime.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <SecondaryButton onClick={() => setMergingPerson(true)}>Réunir avec une autre personne…</SecondaryButton>
            {!player.lastSeenAt && (
              <SecondaryButton
                onClick={async () => {
                  const ok = await confirm({
                    title: 'Supprimer ce profil ?',
                    message: `Le profil de ${player.firstName} ${player.lastName} à ${club?.displayName ?? 'ce club'} est supprimé. ` +
                      'Seul un profil qui n’a jamais servi peut l’être.',
                    confirmLabel: 'Supprimer',
                  })
                  if (!ok) return
                  setDuplicateError(null)
                  const r = await deleteUnusedProfile(player.id)
                  if (r.ok) navigate('/joueurs')
                  else setDuplicateError(r.message)
                }}
              >
                Supprimer ce profil
              </SecondaryButton>
            )}
          </div>
          {duplicateError && (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{duplicateError}</p>
          )}
        </section>
      )}

      {mergingPerson && <MergePersonDialog player={player} onClose={() => setMergingPerson(false)} />}

      {addingToClub && (
        <AddToClubDialog player={player} clubs={addableClubs} onClose={() => setAddingToClub(false)} />
      )}

      <PlayerPhaseHistory playerId={player.id} />

      {editingGroups && (
        <ChecklistDialog
          idPrefix="player-groups-editor"
          // Named like the captain's « Sélection — Rixheim PPA 5 »: who is
          // being filed, then the count.
          title={`Groupes — ${player.firstName} ${player.lastName}`}
          options={clubGroups.map((g) => ({ id: g.id, label: g.displayName }))}
          selected={memberOf.map((g) => g.id)}
          emptyLabel="Ce club n'a aucun groupe."
          onSave={(ids) => setGroupsOfMember(player.clubId, player.id, ids)}
          onClose={() => setEditingGroups(false)}
        />
      )}

      {/* Avatar lightbox */}
      {zoom && player.avatarUpdatedAt && (
        <ModalShell
          onClose={() => setZoom(false)}
          closeOnBackdrop
          label="Avatar"
          presentation="center" z={40} backdrop="dark"
        >
          <button
            type="button"
            onClick={() => setZoom(false)}
            aria-label="Fermer"
            className="cursor-zoom-out"
          >
            <Avatar
              playerId={player.id}
              avatarUpdatedAt={player.avatarUpdatedAt}
              firstName={player.firstName}
              lastName={player.lastName}
              size={280}
            />
          </button>
        </ModalShell>
      )}
    </div>
  )
}
