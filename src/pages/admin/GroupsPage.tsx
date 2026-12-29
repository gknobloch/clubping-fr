import { useEffect, useMemo, useState } from 'react'
import { divisionTitle } from '@/lib/agrSites'
import type { Group, Organization } from '@/types'
import { useAuth } from '@/contexts/AuthContext'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse, useOwnFederations, usePhaseInUse } from '@/contexts/FederationContext'
import { ModalShell } from '@/components/ModalShell'
import { ImportGroupsModal } from '@/components/ImportGroupsModal'
import { ImportGamesModal } from '@/components/ImportGamesModal'
import { ImportScheduleDocumentModal } from '@/components/ImportScheduleDocumentModal'
import { FullData } from '@/components/FullData'
import { ImportFederationCalendarModal } from '@/components/ImportFederationCalendarModal'
import { PageHeader } from '@/components/PageHeader'
import { HeaderAction, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { RowActions, ACTIONS_HEADER, ACTIONS_CELL } from '@/components/RowActions'
import { FileIcon, ImportIcon, PlusIcon } from '@/components/icons'
import { PhasePager } from '@/components/PhasePager'
import { FederationSelect } from '@/components/FederationSelect'
import { FederationSwitch } from '@/components/FederationSwitch'
import { ffttPhaseIdForName } from '@/lib/ffttPhases'
import { groupOrganizationsByType } from '@/lib/ffttOrganizations'
import { divisionIdsOfOrganization, filtersLocally, localOrganizationOptions } from '@/lib/organizationFilter'
import { useConfirm } from '@/components/useConfirm'
import { FFTT_FEDERATION_ID, divisionsOfFederation, federationChoices, federationOfDivision } from '@/lib/federations'
import { phaseScope } from '@/lib/phaseScope'
import { coversFederation } from '@/lib/adminScope'
import { isLetteredDivision, poolName, poolTitle } from '@/lib/poolLabel'
import { poolLetterOf } from '@/lib/agrScheduleDocument'

export function GroupsPage() {
  const { user } = useAuth()
  const {
    groups: allGroups, divisions, phases, teams, clubs, competitions = [], federations = [], organizations = [],
    updateGroup, addGroup, archiveGroup, deleteGroup, resetGroupGames,
    fetchOrganizations, fetchDivisionsPreview,
  } = useAppData()
  const [confirm, confirmDialog] = useConfirm()

  // Federation — first, because everything below it is one federation's: a
  // general admin picks among all of them, a club admin among their club's
  // (#660). Without it the division picker mixed "GE 3" with "Excellence".
  const viewerClub = user?.role === 'general_admin' ? undefined : clubs.find((c) => c.id === user?.clubId)
  const own = useOwnFederations(viewerClub)
  const federationOptions = useMemo(() => federationChoices(federations, viewerClub, own), [federations, viewerClub, own])
  const [chosenFederationId, setChosenFederationId] = useFederationInUse()
  const federationId = chosenFederationId && federationOptions.some((f) => f.id === chosenFederationId)
    ? chosenFederationId
    : federationOptions[0]?.id ?? FFTT_FEDERATION_ID
  const isFftt = federationId === FFTT_FEDERATION_ID
  // An administrator of the club's other federation only reads here (#877).
  const isAdmin = !!user && coversFederation(user, federationId)

  // Phase switcher — that federation's phases (#645), its active one by
  // default, chronological order (#237).
  const scope = phaseScope({ federations, phases, club: viewerClub, own, chosen: federationId })
  const orderedPhases = scope.phases
  const [phase, setPhaseId] = usePhaseInUse(scope)
  const phaseIndex = orderedPhases.findIndex((p) => p.id === phase?.id)

  // Organization — optional filter narrowing the division picker to one FFTT
  // championship (#237). Best-effort: it never blocks browsing when the FFTT
  // lookup is slow or fails, it just stops narrowing.
  const [orgs, setOrgs] = useState<Organization[] | null>(null)
  const [organizationId, setOrganizationId] = useState('')
  const [orgDivisionIds, setOrgDivisionIds] = useState<Set<string> | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchOrganizations().then((list) => { if (!cancelled && list) setOrgs(list) })
    return () => { cancelled = true }
  }, [fetchOrganizations])

  // From our own data wherever divisions know their organisation (#692); the
  // FFTT is asked only for a phase whose divisions predate it.
  const phaseDivisions = useMemo(
    () => divisionsOfFederation(divisions, competitions, federationId).filter((d) => d.phaseId === phase?.id),
    [divisions, competitions, federationId, phase?.id],
  )
  const local = filtersLocally(phaseDivisions, federationId)
  const localOptions = useMemo(
    () => localOrganizationOptions(organizations, phaseDivisions, federationId),
    [organizations, phaseDivisions, federationId],
  )

  useEffect(() => {
    const ffttPhaseId = phase ? ffttPhaseIdForName(phase.name) : null
    if (local) {
      setOrgDivisionIds(organizationId ? divisionIdsOfOrganization(phaseDivisions, organizationId) : null)
      return
    }
    if (!isFftt || !organizationId || !phase || !ffttPhaseId) {
      setOrgDivisionIds(null)
      return
    }
    let cancelled = false
    fetchDivisionsPreview(organizationId, phase.seasonId, Number(ffttPhaseId)).then((result) => {
      if (cancelled) return
      setOrgDivisionIds(
        result && result !== 'no_contest'
          ? new Set(result.divisions.filter((d) => d.exists).map((d) => d.id))
          : new Set(),
      )
    })
    return () => { cancelled = true }
  }, [isFftt, local, organizationId, phase, phaseDivisions, fetchDivisionsPreview])

  const orgGroups = useMemo(
    () => groupOrganizationsByType(local ? localOptions : orgs),
    [local, localOptions, orgs],
  )

  // Division — the actual scope of the page; reset whenever the phase or the
  // organization filter changes so a stale, now-hidden division can't linger.
  const [divisionId, setDivisionId] = useState('')
  useEffect(() => { setDivisionId('') }, [phase?.id, organizationId, federationId])

  const divisionsInPhase = useMemo(
    () =>
      divisionsOfFederation(divisions, competitions, federationId)
        .filter((d) => d.phaseId === phase?.id && !d.isArchived)
        .filter((d) => !orgDivisionIds || orgDivisionIds.has(d.id))
        .sort((a, b) => a.rank - b.rank),
    [divisions, competitions, federationId, phase?.id, orgDivisionIds],
  )
  const division = divisionsInPhase.find((d) => d.id === divisionId)

  const [editing, setEditing] = useState<Group | null>(null)
  const [creating, setCreating] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importGamesFor, setImportGamesFor] = useState<Group | null>(null)
  const [importDocOpen, setImportDocOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [importDocForGroup, setImportDocForGroup] = useState<Group | null>(null)
  const [form, setForm] = useState({ federationId: '', divisionId: '', number: 1 })
  const [showArchived, setShowArchived] = useState(false)

  const activeGroups = useMemo(() => allGroups.filter((g) => !g.isArchived), [allGroups])
  // Counted where the list is: the division on screen (#645).
  const archivedGroups = useMemo(
    () => allGroups.filter((g) => g.isArchived && g.divisionId === division?.id),
    [allGroups, division?.id],
  )
  const visibleGroups = showArchived ? allGroups : activeGroups
  const groups = division
    ? visibleGroups.filter((g) => g.divisionId === division.id).sort((a, b) => a.number - b.number)
    : []

  const getTeamLabel = (teamId: string) => {
    const team = teams.find((t) => t.id === teamId)
    if (!team) return teamId
    const club = clubs.find((c) => c.id === team.clubId)
    return `${club?.displayName ?? team.clubId} ${team.number}`
  }

  /**
   * What the dialog's division picker offers: one federation's divisions, of
   * one phase — the page's when creating, the group's own when editing. It
   * listed every division of every phase and federation, so "GE 3" appeared
   * once per season beside the AGR's (#660).
   */
  // A federation's phase is its own (#645): the page's when the dialog is on
  // the page's federation, that federation's default otherwise.
  const phaseOfFederation = (fedId: string) => (fedId === federationId
    ? phase?.id
    : phaseScope({ federations, phases, chosen: fedId }).defaultPhase?.id)
  const dialogPhaseId = editing
    ? divisions.find((d) => d.id === editing.divisionId)?.phaseId
    : phaseOfFederation(form.federationId)
  const dialogDivisions = useMemo(
    () =>
      divisionsOfFederation(divisions, competitions, form.federationId)
        .filter((d) => d.phaseId === dialogPhaseId && (!d.isArchived || d.id === form.divisionId))
        .sort((a, b) => a.rank - b.rank),
    [divisions, competitions, form.federationId, form.divisionId, dialogPhaseId],
  )
  // « Poule A » at the AGR, « Groupe 3 » at the FFTT (#696): the number is
  // stored either way.
  const nameOf = (g: Pick<Group, 'number' | 'divisionId'>) => poolName(g, { divisions, competitions })
  const titleOf = (g: Pick<Group, 'number' | 'divisionId'>) => poolTitle(g, { divisions, competitions })
  const lettered = !!division && isLetteredDivision(division, competitions)
  const dialogLettered = form.federationId !== FFTT_FEDERATION_ID
  const nextGroupNumber = (divId: string) => allGroups.filter((g) => g.divisionId === divId).length + 1

  const openEdit = (group: Group) => {
    setEditing(group)
    setCreating(false)
    const groupDivision = divisions.find((d) => d.id === group.divisionId)
    setForm({
      federationId: groupDivision ? federationOfDivision(groupDivision, competitions) : federationId,
      divisionId: group.divisionId,
      number: group.number,
    })
  }

  const openCreate = () => {
    setEditing(null)
    setCreating(true)
    const divId = division?.id ?? divisionsInPhase[0]?.id ?? ''
    setForm({ federationId, divisionId: divId, number: nextGroupNumber(divId) })
  }

  /** A federation picked in the dialog starts over on its first division. */
  const pickDialogFederation = (fedId: string) => {
    const first = divisionsOfFederation(divisions, competitions, fedId)
      .filter((d) => d.phaseId === phaseOfFederation(fedId) && !d.isArchived)
      .sort((a, b) => a.rank - b.rank)[0]
    setForm({ federationId: fedId, divisionId: first?.id ?? '', number: nextGroupNumber(first?.id ?? '') })
  }

  const closeModal = () => {
    setEditing(null)
    setCreating(false)
  }

  const handleSave = () => {
    if (editing) {
      updateGroup(editing.id, { divisionId: form.divisionId, number: form.number })
      closeModal()
    } else if (creating && form.divisionId) {
      addGroup({
        divisionId: form.divisionId,
        number: form.number,
        teamIds: [],
        isArchived: false,
      })
      closeModal()
    }
  }

  const handleArchive = async (group: Group) => {
    if (await confirm({ title: `Archiver le groupe "${division?.displayName ?? ''} - ${titleOf(group)}" ?`, message: `Il ne sera plus visible dans la liste active.`, confirmLabel: 'Archiver' })) {
      archiveGroup(group.id)
    }
  }

  const handleDelete = async (group: Group) => {
    if (await confirm({ title: `Supprimer définitivement le groupe "${division?.displayName ?? ''} - ${titleOf(group)}" ?`, message: `Les équipes, journées, matchs, disponibilités et compositions associés seront également supprimés. Cette action est irréversible.`, confirmLabel: 'Supprimer' })) {
      deleteGroup(group.id)
    }
  }

  const handleResetGames = async (group: Group) => {
    if (await confirm({ title: `Réinitialiser les matchs du groupe "${division?.displayName ?? ''} - ${titleOf(group)}" ?`, message: `Toutes les journées, tous les matchs et les disponibilités/compositions associées seront supprimés — les équipes du groupe seront conservées. Cette action est irréversible.`, confirmLabel: 'Réinitialiser' })) {
      resetGroupGames(group.id)
    }
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <PageHeader
        title="Groupes"
        actions={
          <>
            <HeaderAction variant="secondary" icon={<PlusIcon />} label="Ajouter un groupe" onClick={openCreate} />
            {isAdmin && (
              <HeaderAction
                variant="secondary"
                icon={<FileIcon />}
                label="Importer depuis un fichier"
                // The FFTT's PDF export, or a poule calendar of a federation
                // without an API — the AGR's (#647).
                onClick={() => (federations.find((f) => f.id === federationId)?.isImported === false
                  ? setCalendarOpen(true)
                  : setImportDocOpen(true))}
              />
            )}
            {isAdmin && division && isFftt && (
              <HeaderAction icon={<ImportIcon />} label="Importer les groupes FFTT" onClick={() => setImportOpen(true)} />
            )}
          </>
        }
        controls={
          <>
          {/* The federation first, as on Divisions (#645): a switch, not a dropdown. */}
          <FederationSwitch
            options={federationOptions}
            value={federationId}
            onChange={(id) => { setChosenFederationId(id); setOrganizationId('') }}
          />
          {phase && (
            <PhasePager
              label={`Saison ${phase.displayName}`}
              onPrev={phaseIndex > 0 ? () => setPhaseId(orderedPhases[phaseIndex - 1].id) : undefined}
              onNext={phaseIndex < orderedPhases.length - 1 ? () => setPhaseId(orderedPhases[phaseIndex + 1].id) : undefined}
            />
          )}
          </>
        }
      />


      {/* Organization (optional filter, FFTT only) + Division pickers */}
      <div className="flex flex-wrap items-end gap-3">
        {/* Each federation's organisations narrow its own divisions (#692). */}
        {orgGroups.length > 0 && (
        <div>
          <label htmlFor="groups-org" className="block text-sm font-medium text-slate-700">
            Organisation <span className="font-normal text-slate-400">(filtre optionnel)</span>
          </label>
          <select
            id="groups-org"
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
            className="mt-1 min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
          >
            <option value="">Toutes</option>
            {orgGroups.map((g) => (
              <optgroup key={g.type} label={g.label}>
                {g.organizations.map((o) => (
                  <option key={o.id} value={o.id}>{o.name} ({o.identifier})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        )}
        <div>
          <label htmlFor="groups-division" className="block text-sm font-medium text-slate-700">
            Division
          </label>
          <select
            id="groups-division"
            value={divisionId}
            onChange={(e) => setDivisionId(e.target.value)}
            className="mt-1 min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
          >
            <option value="">Choisir une division…</option>
            {divisionsInPhase.map((d) => (
              <option key={d.id} value={d.id}>{divisionTitle(d)}</option>
            ))}
          </select>
        </div>
      </div>

      {archivedGroups.length > 0 && (
        <label className="flex min-h-[44px] items-center gap-2 md:min-h-0">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
          />
          <span className="text-sm text-slate-600">
            Afficher les groupes archivés ({archivedGroups.length})
          </span>
        </label>
      )}

      {!division ? (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          Sélectionnez une division pour afficher ses groupes.
        </p>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50">
              <tr>
                <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                  {lettered ? 'Poule' : 'N° groupe'}
                </th>
                <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                  Équipes
                </th>
                <th scope="col" className={`px-4 py-3 text-right text-sm font-medium text-slate-700 ${ACTIONS_HEADER}`}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {groups.map((group) => (
                <tr key={group.id} className={`hover:bg-slate-50/50 ${group.isArchived ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-3 text-sm font-medium text-slate-900">
                    {nameOf(group)}
                    {group.isArchived && (
                      <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">
                        Archivé
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {group.teamIds.map(getTeamLabel).join(', ') || '—'}
                  </td>
                  <td className={`px-4 py-3 text-right ${ACTIONS_CELL}`}>
                    <RowActions
                      label={`Actions — ${titleOf(group).toLowerCase()}`}
                      actions={[
                        !group.isArchived && { label: 'Modifier', onClick: () => openEdit(group) },
                        !group.isArchived && isAdmin && {
                          label: 'Importer les matchs',
                          onClick: () => setImportGamesFor(group),
                        },
                        !group.isArchived && isAdmin && {
                          label: 'Depuis un fichier',
                          onClick: () => setImportDocForGroup(group),
                        },
                        !group.isArchived && isAdmin && {
                          label: 'Réinitialiser les matchs',
                          tone: 'danger',
                          onClick: () => handleResetGames(group),
                        },
                        !group.isArchived && {
                          label: 'Archiver',
                          tone: 'danger',
                          onClick: () => handleArchive(group),
                        },
                        group.isArchived && {
                          label: 'Supprimer',
                          tone: 'danger',
                          onClick: () => handleDelete(group),
                        },
                      ]}
                    />
                  </td>
                </tr>
              ))}
              {groups.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-center text-sm text-slate-500">
                    Aucun groupe pour cette division.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {importOpen && division && (
        <ImportGroupsModal
          onClose={() => setImportOpen(false)}
          divisionId={division.id}
          divisionName={divisionTitle(division)}
        />
      )}

      {importGamesFor && (
        <ImportGamesModal
          onClose={() => setImportGamesFor(null)}
          groupIds={[importGamesFor.id]}
          context={`${division?.displayName ?? ''} · ${titleOf(importGamesFor)} — calendrier de cette poule`}
        />
      )}

      {importDocOpen && (
        <FullData onClose={() => setImportDocOpen(false)}>
          <ImportScheduleDocumentModal onClose={() => setImportDocOpen(false)} />
        </FullData>
      )}

      {importDocForGroup && (
        <FullData onClose={() => setImportDocForGroup(null)}>
          <ImportScheduleDocumentModal
            onClose={() => setImportDocForGroup(null)}
            lockedGroupId={importDocForGroup.id}
          />
        </FullData>
      )}

      {calendarOpen && (
        <FullData onClose={() => setCalendarOpen(false)}>
          <ImportFederationCalendarModal
            federationId={federationId}
            viewerClubId={user?.role === 'general_admin' ? undefined : user?.clubId}
            onClose={() => setCalendarOpen(false)}
          />
        </FullData>
      )}

      {(editing || creating) && (
        <ModalShell
          onClose={closeModal}
          labelledBy="group-modal-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-lg">
            <h2 id="group-modal-title" className="font-display text-lg font-semibold text-slate-800">
              {creating ? 'Ajouter un groupe' : 'Modifier le groupe'}
            </h2>
            <div className="mt-4 space-y-4">
              {creating && (
                <FederationSelect
                  id="group-federationId"
                  options={federationOptions}
                  value={form.federationId}
                  onChange={pickDialogFederation}
                  wide
                />
              )}
              <div>
                <label htmlFor="group-divisionId" className="block text-sm font-medium text-slate-700">
                  Division
                </label>
                <select
                  id="group-divisionId"
                  value={form.divisionId}
                  onChange={(e) => {
                    const divId = e.target.value
                    setForm((f) => ({ ...f, divisionId: divId, number: creating ? nextGroupNumber(divId) : f.number }))
                  }}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                >
                  {dialogDivisions.length === 0 && <option value="">Aucune division</option>}
                  {dialogDivisions.map((d) => (
                    <option key={d.id} value={d.id}>{divisionTitle(d)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="group-number" className="block text-sm font-medium text-slate-700">
                  {dialogLettered ? 'Poule' : 'N° groupe'}
                </label>
                {dialogLettered ? (
                  // A letter is picked, its number stored (#696).
                  <select
                    id="group-number"
                    value={form.number}
                    onChange={(e) => setForm((f) => ({ ...f, number: Number(e.target.value) }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    {Array.from({ length: Math.max(26, form.number) }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{poolLetterOf(n)}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="group-number"
                    type="number"
                    min={1}
                    value={form.number}
                    onChange={(e) => setForm((f) => ({ ...f, number: Number(e.target.value) || 1 }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  />
                )}
              </div>
            </div>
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
