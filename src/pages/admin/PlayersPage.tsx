import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Player as PlayerType } from '@/types'
import { Avatar } from '@/components/Avatar'
import { PageHeader } from '@/components/PageHeader'
import { FileIcon, ImportIcon, PlusIcon } from '@/components/icons'
import { FFTT_FEDERATION_ID, clubFederationIds, clubIsIn, federationChoices } from '@/lib/federations'
import { isLicenseeOf, licencesOf } from '@/lib/licences'
import { FederationSwitch } from '@/components/FederationSwitch'
import { useFederationInUse, useOwnFederations } from '@/contexts/FederationContext'
import { ImportFederationPlayersModal } from '@/components/ImportFederationPlayersModal'
import { FullData } from '@/components/FullData'
import { ImportPlayersModal } from '@/components/ImportPlayersModal'
import { HeaderAction, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { addressOwner, addressTakenMessage } from '@/lib/addressOwner'
import { sortByName } from '@/lib/sortByName'
import { PLAYER_SEARCH_LABEL } from '@/lib/playerSearch'
import { formatLastSeen, hasVisited, lastSeenSentence } from '@/lib/lastSeen'
import { MEMBER_FOLLOW_UP_LABELS, matchesFollowUp, memberFollowUpFromParam } from '@/lib/accueilTodos'
import { ACTIVE_ONLY_LABEL, canSeeArchivedPlayers, visiblePlayers } from '@/lib/playerVisibility'
import {
  PLAYER_CATEGORIES, categoryDisplay, orderedCategories, type PlayerCategory,
} from '@/lib/playerCategories'
import { activeSeasonId } from '@/lib/season'
import { categoryFor } from '@/lib/seasonCategories'
import { clubLicences } from '@/lib/seasonLicences'
import { LicenceBadge } from '@/components/LicenceBadge'
import { ModalShell } from '@/components/ModalShell'
import { Toggle } from '@/components/Toggle'
import { GroupMatchToggle, MemberGroupFilter } from '@/components/MemberGroupFilter'
import { clubMemberGroups, memberGroupFilter, type GroupMatch } from '@/lib/memberGroups'
import { LicenceNumbers } from '@/components/LicenceNumbers'
import { linkedProfiles, mayEditPerson } from '@/lib/linkedProfiles'
import { coversFederation, coversMember, coversWholeMember } from '@/lib/adminScope'

const STATUS_LABELS: Record<PlayerType['status'], string> = {
  active: 'Actif',
  archived: 'Archivé',
}

const formLicences = (byFederation: Record<string, string>) => Object.entries(byFederation)
  .filter(([, number]) => number.trim())
  .map(([federationId, number]) => ({ federationId, number: number.trim() }))

export function PlayersPage() {
  const { user } = useAuth()
  const {
    players: allPlayers, users = [], clubs, federations = [], seasons, updatePlayer, createPlayer,
    playerSeasonCategories, setPlayerSeasonCategories, clearPlayerSeasonCategory,
    playerSeasonLicences, memberGroups,
  } = useAppData()

  // A category belongs to a season (#482). This screen edits the one being
  // played; a player's own page shows what they held in the others.
  const seasonId = activeSeasonId(seasons)
  const categoryOf = (playerId: string) =>
    categoryDisplay(categoryFor(playerSeasonCategories, seasonId, playerId))

  // Whether the federation listed a member's licence this season (#488). Judged
  // per club: one club having imported says nothing about another's.
  const licencesByClub = useMemo(() => {
    const byClub = new Map<string, PlayerType[]>()
    for (const p of allPlayers) byClub.set(p.clubId, [...(byClub.get(p.clubId) ?? []), p])
    return new Map(
      [...byClub].map(([club, members]) => [club, clubLicences(playerSeasonLicences, seasonId, members)]),
    )
  }, [allPlayers, playerSeasonLicences, seasonId])
  const unlicensed = (player: PlayerType) =>
    licencesByClub.get(player.clubId)?.statusOf(player.id) === 'missing'
  const [query, setQuery] = useState('')
  const [activeOnly, setActiveOnly] = useState(true)
  const [editing, setEditing] = useState<PlayerType | null>(null)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    licenseNumber: '',
    /** Licence numbers outside the FFTT, by federation (#644). */
    otherLicences: {} as Record<string, string>,
    category: '',
    email: '',
    phone: '',
    birthDate: '',
    birthPlace: '',
    status: 'active' as PlayerType['status'],
    clubId: '',
  })
  // One address, one person (#655, 4 bis): said under the field, before an
  // optimistic save the API would refuse out of sight. Only an address that
  // changes is judged — a pair from before the rule keeps theirs until the
  // general admin settles it.
  const emailChanged = form.email.trim().toLowerCase() !== (editing?.email ?? '').trim().toLowerCase()
  const emailOwner = emailChanged
    ? addressOwner(form.email, users, { personId: editing?.personId, id: editing?.id })
    : undefined

  // A licence box per federation of the member's club (#644). The FFTT's stays
  // offered to a member who already holds one, whatever the club: a number on
  // file is never hidden. Licences the club's federations do not show are kept
  // as they are, being in the map from the start (#602's rule for replacements).
  const formFederationIds = (() => {
    const club = clubs.find((c) => c.id === form.clubId)
    return club ? clubFederationIds(club) : [FFTT_FEDERATION_ID]
  })()
  // A licence of the club's other federation is shown, not theirs to change (#877).
  const covers = (federationId: string) => !!user && coversFederation(user, federationId)
  const showFfttLicence = (formFederationIds.includes(FFTT_FEDERATION_ID) && (!!editing || covers(FFTT_FEDERATION_ID)))
    || form.licenseNumber.trim() !== ''
  const otherLicenceIds = [...new Set([
    ...formFederationIds.filter((id) => id !== FFTT_FEDERATION_ID && (!!editing || covers(id))),
    ...Object.keys(form.otherLicences).filter((id) => form.otherLicences[id].trim()),
  ])]
  // Name and coordinates belong to the PERSON, shared by every club profile of
  // theirs (#655): on someone who also plays elsewhere, they are the person's
  // own to change, or a general admin's — the rule PATCH /players/:id applies.
  const personLocked = !!editing && !mayEditPerson(editing, user, allPlayers)
  const statusLocked = !!editing && !!user && !coversWholeMember(user, editing)
  // A member of the club its other federation alone knows (#877): theirs to
  // give the licence of the federation they run, which makes them theirs too.
  // Until then there is nothing else of them to change, nor to save.
  const joining = !!editing && !!user && !coversMember(user, editing)
  const missingLicence = joining && !coversMember(user, {
    licenseNumber: form.licenseNumber, licences: formLicences(form.otherLicences),
  })
  const categoryLocked = joining && !covers(FFTT_FEDERATION_ID)
  const otherClubNames = editing
    ? linkedProfiles(editing, allPlayers)
      .map((p) => clubs.find((c) => c.id === p.clubId)?.displayName ?? p.clubId).join(', ')
    : ''
  const shortNameOf = (id: string) =>
    federations.find((f) => f.id === id)?.shortName ?? id.toUpperCase()
  const isClubAdmin = user?.role === 'club_admin'
  const hasClubScope =
    (user?.role === 'club_admin' || user?.role === 'player') && !!user?.clubId
  const userClubId = user?.clubId
  const adminClubIds = useMemo(() => (userClubId ? [userClubId] : []), [userClubId])

  const players = useMemo(() => {
    const list = hasClubScope && adminClubIds.length
      ? allPlayers.filter((p) => p.clubId && adminClubIds.includes(p.clubId))
      : allPlayers
    return sortByName(list)
  }, [allPlayers, hasClubScope, adminClubIds])

  const scopedClub =
    hasClubScope && adminClubIds.length === 1
      ? clubs.find((c) => c.id === adminClubIds[0])
      : undefined

  // One federation's licensees, the one in use across the site (#852) — or
  // everybody: until one is chosen, on « Tous », and when a link brought the
  // member here for a group or a follow-up, whose count is of the whole club.
  const [searchParams, setSearchParams] = useSearchParams()
  const [chosenFederation, chooseFederation] = useFederationInUse()
  const [everyone, setEveryone] = useState(() => searchParams.has('groupes') || searchParams.has('suivi'))
  const federationOptions = federationChoices(federations, scopedClub, useOwnFederations(scopedClub))
  const federationShown = !everyone && federationOptions.length > 1
    && federationOptions.some((f) => f.id === chosenFederation) ? chosenFederation : undefined
  const selectFederation = (id: string) => {
    setEveryone(!id)
    if (id) chooseFederation(id)
  }

  const playersByStatus = useMemo(
    () => visiblePlayers(players, { role: user?.role, activeOnly })
      .filter((p) => !federationShown || isLicenseeOf(p, federationShown)),
    [players, user?.role, activeOnly, federationShown],
  )

  // The group filter (#602) lives in the URL, so a group on the club's page can
  // link straight to its members, and the back button returns to the same
  // filtered list rather than the whole club.
  const selectedGroupIds = useMemo(
    () => (searchParams.get('groupes') ?? '').split(',').filter(Boolean),
    [searchParams],
  )
  const groupMatch: GroupMatch = searchParams.get('mode') === 'tous' ? 'all' : 'any'
  const setGroupFilter = (ids: string[], mode: GroupMatch) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (ids.length) next.set('groupes', ids.join(','))
      else next.delete('groupes')
      if (mode === 'all') next.set('mode', 'tous')
      else next.delete('mode')
      return next
    }, { replace: true })

  // Whose groups the chips offer: the member's own club — and, for a general
  // admin, who sees every club here, the club of a group they arrived filtered
  // on from that club's page.
  const groupClubId = hasClubScope
    ? userClubId
    : memberGroups.find((g) => selectedGroupIds.includes(g.id))?.clubId
  const filterGroups = useMemo(
    () => clubMemberGroups(memberGroups, groupClubId),
    [memberGroups, groupClubId],
  )
  const inGroups = useMemo(
    () => memberGroupFilter(filterGroups, selectedGroupIds, groupMatch),
    [filterGroups, selectedGroupIds, groupMatch],
  )

  // The accueil's « À faire » rows (#817) land here narrowed to whom they
  // count: `?suivi=licence` or `?suivi=connexion`. The second reads
  // `lastSeenAt`, which only reaches those who administer the members (#406)
  // — for anyone else it would keep everybody, so it is not offered.
  const mayFollowSignIns = user?.role === 'club_admin' || user?.role === 'general_admin'
  const requestedFollowUp = memberFollowUpFromParam(searchParams.get('suivi'))
  const followUp = requestedFollowUp === 'connexion' && !mayFollowSignIns ? undefined : requestedFollowUp
  const clearFilters = () =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('groupes')
      next.delete('mode')
      next.delete('suivi')
      return next
    }, { replace: true })

  const filteredPlayers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return playersByStatus.filter(
      (p) =>
        inGroups(p.id) &&
        matchesFollowUp(followUp, p, unlicensed(p)) &&
        (!q ||
          p.lastName.toLowerCase().includes(q) ||
          p.firstName.toLowerCase().includes(q) ||
          p.email?.toLowerCase().includes(q)),
    )
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `unlicensed` reads `licencesByClub`
  }, [playersByStatus, query, inGroups, followUp, licencesByClub])

  const clubsForSelect =
    hasClubScope && adminClubIds.length
      ? clubs.filter((c) => adminClubIds.includes(c.id))
      : clubs

  const canEditPlayers = user?.role === 'general_admin' || isClubAdmin

  // The import writes into one club, so it needs the page to be scoped to one
  // — a general admin sees every club here and has no target to import into.
  // Back on this list since #604: it brings the roster in, and this is where
  // a club checks what it brought. Each federation's is offered on its own
  // licensees, and both on « Tous ».
  const canImport = canEditPlayers && !!user && coversFederation(user, FFTT_FEDERATION_ID) && !!scopedClub?.affiliationNumber
    && (!federationShown || federationShown === FFTT_FEDERATION_ID)
  // A federation without an API publishes its player lists as PDFs (#648):
  // one import per such federation the club is in — the AGR for Landser and Kembs.
  const listFederations = canEditPlayers && user && scopedClub
    ? federations.filter((f) => !f.isImported && coversFederation(user, f.id) && clubIsIn(scopedClub, f.id) && (!federationShown || f.id === federationShown))
    : []
  const [importingList, setImportingList] = useState<string | null>(null)

  // Adoption (#406). `lastSeenAt` only reaches people who administer these
  // members, so the column and the count are theirs alone — for anyone else the
  // field is uniformly absent and would read as "nobody has ever signed in".
  //
  // Counted over the visible roster but not the search box: the question is how
  // far the app has spread through the club, which a half-typed name should not
  // change. Archived members are out of it by default, which is the point —
  // they are not who the club is waiting on.
  const showLastSeen = canEditPlayers
  const visitedCount = useMemo(
    () => playersByStatus.filter((p) => hasVisited(p.lastSeenAt)).length,
    [playersByStatus],
  )

  const getClubName = (clubId: string) =>
    clubs.find((c) => c.id === clubId)?.displayName ?? clubId

  const openEdit = (player: PlayerType) => {
    setEditing(player)
    setCreating(false)
    setForm({
      firstName: player.firstName,
      lastName: player.lastName,
      licenseNumber: player.licenseNumber,
      otherLicences: Object.fromEntries((player.licences ?? []).map((l) => [l.federationId, l.number])),
      category: categoryFor(playerSeasonCategories, seasonId, player.id) ?? '',
      email: player.email ?? '',
      phone: player.phone ?? '',
      birthDate: player.birthDate ?? '',
      birthPlace: player.birthPlace ?? '',
      status: player.status,
      clubId: player.clubId,
    })
  }

  const openCreate = () => {
    setEditing(null)
    setCreating(true)
    setForm({
      firstName: '',
      lastName: '',
      licenseNumber: '',
      otherLicences: {},
      category: '',
      email: '',
      phone: '',
      birthDate: '',
      birthPlace: '',
      status: 'active',
      clubId: clubsForSelect[0]?.id ?? '',
    })
  }

  const closeModal = () => {
    setRefusal(null)
    setEditing(null)
    setCreating(false)
  }

  // The category is written against the season being played, not onto the
  // person (#482): clearing the field removes the row rather than storing an
  // empty one, since "we do not know" is not "no category".
  const saveCategory = (playerId: string) => {
    const value = form.category.trim()
    if (!seasonId || value === (categoryFor(playerSeasonCategories, seasonId, playerId) ?? '')) return
    if (value) setPlayerSeasonCategories([{ seasonId, playerId, category: value }])
    else clearPlayerSeasonCategory(seasonId, playerId)
  }

  // An address somebody of another club uses is the API's to refuse (#870):
  // the form stays open and says so.
  const handleSave = async () => {
    // Sent even when empty, unlike the other optional fields: the key has to
    // reach PATCH for the API to clear a stored address (#315). Left out when
    // it did not change, so that only an address waits for the API.
    const email = form.email.trim()
    setRefusal(null)
    if (editing) {
      setSaving(true)
      const refused = await updatePlayer(editing.id, {
        // Only what this admin may write: the person's fields stay out of the
        // patch when they belong to the person (#655).
        ...(personLocked ? {} : {
          firstName: form.firstName,
          lastName: form.lastName,
          ...(email !== (editing.email ?? '') ? { email } : {}),
          phone: form.phone || undefined,
          birthDate: form.birthDate || undefined,
          birthPlace: form.birthPlace || undefined,
        }),
        licenseNumber: form.licenseNumber,
        licences: formLicences(form.otherLicences),
        // Archiving takes them from every federation they play in (#877).
        ...(statusLocked ? {} : { status: form.status }),
      })
      setSaving(false)
      if (refused) {
        setRefusal(refused)
        return
      }
      saveCategory(editing.id)
      closeModal()
      return
    }
    if (creating && form.clubId && form.firstName && form.lastName) {
      setSaving(true)
      const result = await createPlayer({
        firstName: form.firstName,
        lastName: form.lastName,
        licenseNumber: form.licenseNumber,
        licences: formLicences(form.otherLicences),
        email,
        phone: form.phone,
        birthDate: form.birthDate || undefined,
        birthPlace: form.birthPlace || undefined,
        status: form.status,
        clubId: form.clubId,
      })
      setSaving(false)
      if (!result.ok) {
        setRefusal(result.message)
        return
      }
      saveCategory(result.player.id)
      closeModal()
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Joueurs"
        club={scopedClub}
        controls={federationOptions.length > 1 && (
          <FederationSwitch
            options={[{ id: '', shortName: 'Tous' }, ...federationOptions]}
            value={federationShown ?? ''}
            onChange={selectFederation}
          />
        )}
        actions={
          canEditPlayers && (
            <>
              {/* Same order as /equipes (#229): manual add is the fallback, the
                  FFTT import is the default path — so it is the primary button
                  and comes last. Below md: the import is not offered (dense
                  comparison screen, #381/#384), which leaves the manual add
                  alone: `adaptive` gives it the filled look back at that width
                  rather than leaving the page with no filled action. */}
              <HeaderAction
                variant={canImport || listFederations.length > 0 ? 'adaptive' : 'primary'}
                icon={<PlusIcon />}
                label="Ajouter un joueur"
                onClick={openCreate}
              />
              {canImport && (
                <HeaderAction
                  desktopOnly
                  icon={<ImportIcon />}
                  label="Importer depuis la FFTT"
                  onClick={() => setImporting(true)}
                />
              )}
              {listFederations.map((f) => (
                <HeaderAction
                  key={f.id}
                  desktopOnly
                  icon={<FileIcon />}
                  label={`Importer la liste ${f.shortName}`}
                  onClick={() => setImportingList(f.id)}
                />
              ))}
            </>
          )
        }
      />
      {/* The list's controls, in the order the app lays them out too (#602):
          search, the club's groups, the two switches, and how many that
          leaves. One order on every screen that lists the club, so a member
          moving between the web and the app finds each control where the
          other put it. */}
      <div className="space-y-3">
        <label htmlFor="players-search" className="sr-only">{PLAYER_SEARCH_LABEL}</label>
        <input
          id="players-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={PLAYER_SEARCH_LABEL}
          className="w-full md:max-w-sm min-h-[44px] md:min-h-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder-slate-400 shadow-sm focus:border-accent-400 focus:outline-none focus:ring-1 focus:ring-accent-400"
        />
        <MemberGroupFilter
          groups={filterGroups}
          selected={selectedGroupIds}
          mode={groupMatch}
          onChange={setGroupFilter}
        />
        <div className="flex flex-wrap items-center gap-x-6">
          <GroupMatchToggle
            groups={filterGroups}
            selected={selectedGroupIds}
            mode={groupMatch}
            onChange={setGroupFilter}
          />
          {/* Offered to the people who administer the club and to nobody else
              (#438): for a member the roster IS the active players, so a
              control that only ever says the same thing is a control that
              shouldn't be there. */}
          {canSeeArchivedPlayers(user?.role) && (
            <Toggle checked={activeOnly} onChange={setActiveOnly} label={ACTIVE_ONLY_LABEL} />
          )}
        </div>
        {/* Always said, not only once narrowed: the count is how a member
            reads what the controls above have done, and a line that comes and
            goes moves the list under the thumb. */}
        {/* « Effacer » by the count rather than among the chips: it is about
            what the list shows, and on the chip row it took a line of its own
            as soon as a long group name filled the one before (#602). */}
        <div className="flex items-center gap-3">
          <p className="text-sm text-slate-500" data-testid="players-count">
            {filteredPlayers.length} joueur{filteredPlayers.length > 1 ? 's' : ''}
            {followUp && (
              <span data-testid="players-follow-up" className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {MEMBER_FOLLOW_UP_LABELS[followUp]}
              </span>
            )}
          </p>
          {(followUp || filterGroups.some((g) => selectedGroupIds.includes(g.id))) && (
            <button
              type="button"
              onClick={clearFilters}
              className={`text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
            >
              Effacer
            </button>
          )}
        </div>
      </div>
      {/* Singular at zero as well as at one, which is the French rule and not an
          edge case here: the day the app is shared with the club, nobody has
          opened it yet and this line is the first thing it says. */}
      {showLastSeen && playersByStatus.length > 0 && (
        <p className="text-sm text-slate-500">
          {visitedCount} joueur{visitedCount > 1 ? 's' : ''} sur {playersByStatus.length}{' '}
          {visitedCount > 1 ? 'ont' : 'a'} déjà ouvert l'application.
        </p>
      )}
      {/* The table is 724px wide — «Email» alone is 280px — so below md: it is
          swapped for a card list rather than forced into a sideways scroll
          (#305). Contact details become tap-to-call / tap-to-mail links there,
          which is what they are actually for on a phone. */}
      <ul className="space-y-3 md:hidden">
        {filteredPlayers.map((player) => (
          <li
            key={player.id}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-center gap-3">
              <Link
                to={`/joueurs/${player.id}`}
                className={`flex min-w-0 flex-1 items-center gap-3 text-slate-900 ${TEXT_TARGET_CLASS}`}
              >
                <Avatar
                  playerId={player.id}
                  avatarUpdatedAt={player.avatarUpdatedAt}
                  firstName={player.firstName}
                  lastName={player.lastName}
                  size={40}
                />
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-medium">
                    <span className="truncate">{player.firstName} {player.lastName}</span>
                    {unlicensed(player) && <LicenceBadge />}
                  </p>
                  {/* The visit rides on the detail line rather than a badge of
                      its own (#406). A badge sat between the name and the
                      actions and truncated the name to «Chloé Be…» on a phone,
                      which costs the list the one thing it is for; and it could
                      only say «Jamais connecté», leaving the members who HAVE
                      opened the app with no date anywhere on mobile. */}
                  {/* Wraps rather than truncates: `truncate` clips whatever
                      comes last, and the visit is last. A club admin sees one
                      line (licence · visite); a general admin, who also gets the
                      club name, gets a second line instead of losing the end of
                      the first. Caught by the "rien de rogné" check in
                      e2e/mobile-touch-targets-detail.spec.ts. */}
                  <p className="text-xs text-slate-500">
                    <LicenceNumbers member={player} />
                    {categoryOf(player.id) && ` · ${categoryOf(player.id)}`}
                    {!hasClubScope && ` · ${getClubName(player.clubId)}`}
                    {showLastSeen && (
                      <span className={hasVisited(player.lastSeenAt) ? undefined : 'text-amber-700'}>
                        {' · '}
                        {lastSeenSentence(player.lastSeenAt)}
                      </span>
                    )}
                  </p>
                </div>
              </Link>
              {player.status !== 'active' && (
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {STATUS_LABELS[player.status]}
                </span>
              )}
              {/* E-mail and phone used to sit on a second row here (#379). The
                  list is for finding someone, and they were the loudest thing
                  on the card — two accent-coloured links pulling the eye off
                  the name. They stay on the player's own page, where calling
                  and writing belong. The desktop table still has both columns. */}
              {canEditPlayers && (
                <button
                  type="button"
                  onClick={() => openEdit(player)}
                  className={`shrink-0 text-sm font-medium text-accent-600 ${TEXT_TARGET_CLASS}`}
                >
                  Modifier
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden rounded-xl border border-slate-200 bg-white overflow-x-auto md:block">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Nom
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                N° licence
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Catégorie
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Email
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Téléphone
              </th>
              {!hasClubScope && (
                <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                  Club
                </th>
              )}
              {showLastSeen && (
                <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                  Dernière visite
                </th>
              )}
              <th scope="col" className="px-4 py-3 text-right text-sm font-medium text-slate-700">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {filteredPlayers.map((player) => (
              <tr key={player.id} className="hover:bg-slate-50/50">
                <td className="px-4 py-3 text-sm font-medium">
                  <Link
                    to={`/joueurs/${player.id}`}
                    className="flex items-center gap-3 text-slate-900 hover:text-accent-600"
                  >
                    <Avatar
                      playerId={player.id}
                      avatarUpdatedAt={player.avatarUpdatedAt}
                      firstName={player.firstName}
                      lastName={player.lastName}
                      size={32}
                    />
                    <span className="hover:underline">
                      {player.firstName} {player.lastName}
                    </span>
                    {unlicensed(player) && <LicenceBadge />}
                    {player.status !== 'active' && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {STATUS_LABELS[player.status]}
                      </span>
                    )}
                  </Link>
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  <LicenceNumbers member={player} />
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {categoryOf(player.id) || '—'}
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">{player.email}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{player.phone || '—'}</td>
                {!hasClubScope && (
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {getClubName(player.clubId)}
                  </td>
                )}
                {showLastSeen && (
                  <td
                    className={`px-4 py-3 text-sm ${
                      hasVisited(player.lastSeenAt) ? 'text-slate-600' : 'text-amber-700'
                    }`}
                  >
                    {formatLastSeen(player.lastSeenAt)}
                  </td>
                )}
                <td className="px-4 py-3 text-right">
                  {canEditPlayers && (
                    <button
                      type="button"
                      onClick={() => openEdit(player)}
                      className="text-sm font-medium text-accent-600 hover:text-accent-800"
                    >
                      Modifier
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>


      {importingList && scopedClub && (
        <FullData onClose={() => setImportingList(null)}>
          <ImportFederationPlayersModal
            clubId={scopedClub.id}
            federationId={importingList}
            onClose={() => setImportingList(null)}
          />
        </FullData>
      )}
      {importing && scopedClub && (
        <FullData onClose={() => setImporting(false)}>
          <ImportPlayersModal clubId={scopedClub.id} onClose={() => setImporting(false)} />
        </FullData>
      )}

      {(editing || creating) && (
        <ModalShell
          onClose={closeModal}
          labelledBy="player-modal-title"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg my-8">
            <h2 id="player-modal-title" className="font-display text-lg font-semibold text-slate-800">
              {creating ? 'Ajouter un joueur' : 'Modifier le joueur'}
            </h2>
            <div className="mt-4 space-y-4 max-h-[60vh] overflow-y-auto pr-1">
              {joining && editing && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  Licencié {licencesOf(editing).map((l) => shortNameOf(l.federationId)).join(', ')} du club : saisissez sa
                  licence {formFederationIds.filter(covers).map(shortNameOf).join(' ou ')} pour l’ajouter
                  à vos licenciés.
                </p>
              )}
              {personLocked && !joining && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
                  Joue aussi à {otherClubNames} : son nom et ses coordonnées se modifient
                  par le joueur lui-même, depuis « Mon compte », ou par l’administrateur général.
                </p>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="player-firstName" className="block text-sm font-medium text-slate-700">Prénom</label>
                  <input
                    id="player-firstName"
                    type="text"
                    value={form.firstName}
                    onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
                    readOnly={personLocked}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
                <div>
                  <label htmlFor="player-lastName" className="block text-sm font-medium text-slate-700">Nom</label>
                  <input
                    id="player-lastName"
                    type="text"
                    value={form.lastName}
                    onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
                    readOnly={personLocked}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
              </div>
              {showFfttLicence && (
                <div>
                  <label htmlFor="player-licenseNumber" className="block text-sm font-medium text-slate-700">
                    N° licence{federations.length > 1 && ' FFTT'}
                  </label>
                  <input
                    id="player-licenseNumber"
                    type="text"
                    value={form.licenseNumber}
                    readOnly={!covers(FFTT_FEDERATION_ID)}
                    onChange={(e) => setForm((f) => ({ ...f, licenseNumber: e.target.value }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
              )}
              {otherLicenceIds.map((federationId) => (
                <div key={federationId}>
                  <label htmlFor={`player-licence-${federationId}`} className="block text-sm font-medium text-slate-700">
                    N° licence {shortNameOf(federationId)}
                  </label>
                  <input
                    id={`player-licence-${federationId}`}
                    type="text"
                    inputMode="numeric"
                    value={form.otherLicences[federationId] ?? ''}
                    readOnly={!covers(federationId)}
                    onChange={(e) => setForm((f) => ({
                      ...f, otherLicences: { ...f.otherLicences, [federationId]: e.target.value },
                    }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
              ))}
              <div>
                <label htmlFor="player-category" className="block text-sm font-medium text-slate-700">
                  Catégorie
                </label>
                <select
                  id="player-category"
                  value={form.category}
                  disabled={categoryLocked}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                >
                  {/* The import fills this in from the licence; the picker is
                      for a licensee created by hand, and for the rare code FFTT
                      sends that we do not recognise (#482). */}
                  <option value="">Inconnue</option>
                  {orderedCategories().map(({ code, label }) => (
                    <option key={code} value={code}>{label}</option>
                  ))}
                  {form.category && !PLAYER_CATEGORIES.includes(form.category as PlayerCategory) && (
                    <option value={form.category}>{form.category} (code FFTT)</option>
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="player-email" className="block text-sm font-medium text-slate-700">Email (optionnel)</label>
                <input
                  id="player-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => { setRefusal(null); setForm((f) => ({ ...f, email: e.target.value })) }}
                  readOnly={personLocked}
                  aria-invalid={!!emailOwner}
                  aria-describedby={emailOwner ? 'player-email-taken' : undefined}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                />
                {emailOwner && (
                  <p id="player-email-taken" role="alert" className="mt-1 text-sm text-red-600">
                    {addressTakenMessage(emailOwner)}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="player-phone" className="block text-sm font-medium text-slate-700">Téléphone</label>
                <input
                  id="player-phone"
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  readOnly={personLocked}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="player-birthDate" className="block text-sm font-medium text-slate-700">
                    Date de naissance (optionnel)
                  </label>
                  <input
                    id="player-birthDate"
                    type="text"
                    value={form.birthDate}
                    onChange={(e) => setForm((f) => ({ ...f, birthDate: e.target.value }))}
                    placeholder="JJ/MM/AAAA"
                    readOnly={personLocked}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
                <div>
                  <label htmlFor="player-birthPlace" className="block text-sm font-medium text-slate-700">
                    Lieu de naissance (optionnel)
                  </label>
                  <input
                    id="player-birthPlace"
                    type="text"
                    value={form.birthPlace}
                    onChange={(e) => setForm((f) => ({ ...f, birthPlace: e.target.value }))}
                    readOnly={personLocked}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20 read-only:bg-slate-50 read-only:text-slate-600"
                  />
                </div>
              </div>
              {(creating || editing) && (
                <div>
                  <label htmlFor="player-status" className="block text-sm font-medium text-slate-700">Statut</label>
                  <select
                    id="player-status"
                    value={form.status}
                    disabled={statusLocked}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as PlayerType['status'] }))
                    }
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    {(Object.entries(STATUS_LABELS) as [PlayerType['status'], string][]).map(
                      ([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      )
                    )}
                  </select>
                </div>
              )}
              {creating && clubsForSelect.length > 0 && (
                <div>
                  <label htmlFor="player-clubId" className="block text-sm font-medium text-slate-700">Club</label>
                  <select
                    id="player-clubId"
                    value={form.clubId}
                    onChange={(e) => setForm((f) => ({ ...f, clubId: e.target.value }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    {clubsForSelect.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {refusal && <p role="alert" className="mt-4 text-sm text-red-600">{refusal}</p>}
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                className={NEUTRAL_BUTTON_CLASS}
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={
                  !form.firstName ||
                  !form.lastName ||
                  missingLicence ||
                  (creating && !form.clubId) ||
                  !!emailOwner ||
                  saving
                }
                className={PRIMARY_BUTTON_CLASS}
              >
                Enregistrer
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  )
}
