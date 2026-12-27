import { useEffect, useMemo, useState } from 'react'
import { AGR_67_SECTORS, DEPARTMENTAL_SECTOR, divisionTitle } from '@/lib/agrSites'
import { scoreTotalFor } from '@/lib/gameScore'
import type { Division, Organization } from '@/types'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse } from '@/contexts/FederationContext'
import { ModalShell } from '@/components/ModalShell'
import { ImportDivisionsModal } from '@/components/ImportDivisionsModal'
import { PageHeader } from '@/components/PageHeader'
import { HeaderAction, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { RowActions, ACTIONS_HEADER, ACTIONS_CELL } from '@/components/RowActions'
import { ImportIcon, PlusIcon } from '@/components/icons'
import { PhasePager } from '@/components/PhasePager'
import { canMoveDivisionDown, canMoveDivisionUp, parentCandidates } from '@/lib/ffttDivisions'
import { ffttPhaseIdForName } from '@/lib/ffttPhases'
import { groupOrganizationsByType } from '@/lib/ffttOrganizations'
import { divisionIdsOfOrganization, filtersLocally, localOrganizationOptions } from '@/lib/organizationFilter'
import { useConfirm } from '@/components/useConfirm'
import { categoriesSummary, orderedCategories, orderedCategoryPicks, type PlayerCategory } from '@/lib/playerCategories'
import { competitionsForCalendar } from '@/lib/calendarChampionship'
import { AGR_67_ORGANIZATION_ID, FFTT_FEDERATION_ID, federationOfCompetition, federationOfPhase } from '@/lib/federations'
import { phaseScope } from '@/lib/phaseScope'
import { FederationSwitch } from '@/components/FederationSwitch'

/** A sector is the Bas-Rhin's alone: under another organisation, the form's is nothing. */
const sectorOf = (form: { organizationId: string; sector: string }) => (form.organizationId === AGR_67_ORGANIZATION_ID ? form.sector : '')

export function DivisionsPage() {
  const {
    divisions: allDivisions,
    phases,
    
    federations = [],
    organizations = [],
    competitions,
    updateDivision,
    addDivision,
    moveDivisionUp,
    moveDivisionDown,
    archiveDivision,
    deleteDivision,
    fetchOrganizations,
    fetchDivisionsPreview,
  } = useAppData()
  const [confirm, confirmDialog] = useConfirm()

  // The federation, then its phases (#645) — its active one by default,
  // chronological order (#235). Divisions belong to a phase, so the list is
  // the federation's by the same stroke.
  const [chosenFederation, setChosenFederation] = useFederationInUse()
  const scope = phaseScope({ federations, phases, chosen: chosenFederation })
  const isFftt = scope.federationId === FFTT_FEDERATION_ID
  const orderedPhases = scope.phases
  const [filterPhaseId, setFilterPhaseId] = useState<string | undefined>(undefined)
  const filterPhase = orderedPhases.find((p) => p.id === filterPhaseId) ?? scope.defaultPhase
  const phaseIndex = orderedPhases.findIndex((p) => p.id === filterPhase?.id)
  const changeFederation = (federationId: string) => {
    setChosenFederation(federationId)
    setFilterPhaseId(undefined)
    setOrganizationId('')
  }

  // Organization — optional filter narrowing the division list to one FFTT
  // championship, same mechanism as /groupes (#237). Best-effort: it never
  // blocks browsing when the FFTT lookup is slow or fails, it just stops
  // narrowing.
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
    () => allDivisions.filter((d) => d.phaseId === filterPhase?.id),
    [allDivisions, filterPhase?.id],
  )
  const local = filtersLocally(phaseDivisions, scope.federationId)
  const localOptions = useMemo(
    () => localOrganizationOptions(organizations, phaseDivisions, scope.federationId),
    [organizations, phaseDivisions, scope.federationId],
  )

  useEffect(() => {
    const ffttPhaseId = filterPhase ? ffttPhaseIdForName(filterPhase.name) : null
    if (local) {
      setOrgDivisionIds(organizationId ? divisionIdsOfOrganization(phaseDivisions, organizationId) : null)
      return
    }
    if (!isFftt || !organizationId || !filterPhase || !ffttPhaseId) {
      setOrgDivisionIds(null)
      return
    }
    let cancelled = false
    fetchDivisionsPreview(organizationId, filterPhase.seasonId, Number(ffttPhaseId)).then((result) => {
      if (cancelled) return
      setOrgDivisionIds(
        result && result !== 'no_contest'
          ? new Set(result.divisions.filter((d) => d.exists).map((d) => d.id))
          : new Set(),
      )
    })
    return () => { cancelled = true }
  }, [isFftt, local, organizationId, filterPhase, phaseDivisions, fetchDivisionsPreview])

  const orgGroups = useMemo(
    () => groupOrganizationsByType(local ? localOptions : orgs),
    [local, localOptions, orgs],
  )

  const activeCompetitions = useMemo(
    () => competitions.filter((c) => !c.isArchived).sort((a, b) => a.sortOrder - b.sortOrder),
    [competitions],
  )
  // A division is in one phase and one competition, and both are one
  // federation's (#645): the form offers the competitions of its phase's
  // federation only — an AGR championship filed in the FFTT's phase is a
  // division no AGR page lists. One already chosen stays offered, so editing
  // never swaps it silently. The API holds the same rule.
  const federationOfPhaseId = (phaseId: string) => {
    const p = phases.find((x) => x.id === phaseId)
    return p ? federationOfPhase(p) : scope.federationId
  }
  const competitionsFor = (phaseId: string, current: string) => activeCompetitions.filter(
    (c) => federationOfCompetition(c) === federationOfPhaseId(phaseId) || c.id === current,
  )
  const competitionName = (id: string | undefined) =>
    competitions.find((c) => c.id === id)?.displayName ?? '—'
  const competitionCategories = (id: string) => {
    const found = competitions.find((c) => c.id === id)
    return found ? categoriesSummary(found.categories).toLocaleLowerCase('fr-FR') : ''
  }

  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<Division | null>(null)
  const [creating, setCreating] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [form, setForm] = useState({
    phaseId: '', displayName: '', parentId: '', playersPerGame: 4, competitionId: '',
    /** Off = inherit the competition's categories; on = this division decides. */
    restrictCategories: false,
    categories: [] as PlayerCategory[],
    /** What phase 2 is, for a federation without an API (#649); '' = not known. */
    secondPhase: '' as '' | 'return_leg' | 'new_groups',
    /** Who runs it, for a federation without an API (#692); '' = not said. */
    organizationId: '',
    /** The Bas-Rhin's sector (#858); '' = the whole département, or not said. */
    sector: '',
    /** The parties of a match, where the players do not say it (#858); 0 = they do. */
    scoreTotal: 0,
  })

  const activeDivisions = useMemo(() => allDivisions.filter((d) => !d.isArchived), [allDivisions])
  // Counted where the list is: the phase on screen, in the federation on screen
  // (#645) — not every archived division of every federation.
  const archivedDivisions = useMemo(
    () => allDivisions.filter((d) => d.isArchived && (!filterPhase || d.phaseId === filterPhase.id)),
    [allDivisions, filterPhase],
  )
  const visibleDivisions = showArchived ? allDivisions : activeDivisions
  const divisions = (filterPhase
    ? visibleDivisions.filter((d) => d.phaseId === filterPhase.id)
    : visibleDivisions
  ).filter((d) => !orgDivisionIds || orgDivisionIds.has(d.id))

  const divisionsByPhase = divisions
    .slice()
    .sort((a, b) => a.rank - b.rank)

  // #236: a division with a parent is locked relative to it (see
  // canMoveDivisionUp/Down) — it can never rank above its own parent, nor can
  // the parent rank below it.
  const getCanMoveUp = (div: Division) => {
    if (div.isArchived) return false
    const inPhase = activeDivisions.filter((d) => d.phaseId === div.phaseId).sort((a, b) => a.rank - b.rank)
    return canMoveDivisionUp(div, inPhase)
  }
  const getCanMoveDown = (div: Division) => {
    if (div.isArchived) return false
    const inPhase = activeDivisions.filter((d) => d.phaseId === div.phaseId).sort((a, b) => a.rank - b.rank)
    return canMoveDivisionDown(div, inPhase)
  }

  const openEdit = (div: Division) => {
    setEditing(div)
    setCreating(false)
    setForm({
      phaseId: div.phaseId,
      displayName: div.displayName,
      parentId: div.parentId ?? '',
      playersPerGame: div.playersPerGame,
      competitionId: div.competitionId ?? '',
      restrictCategories: div.categories !== undefined,
      categories: div.categories ?? [],
      secondPhase: div.secondPhase ?? '',
      organizationId: div.organizationId ?? '',
      sector: div.sector ?? '',
      scoreTotal: div.scoreTotal ?? 0,
    })
  }

  const openCreate = () => {
    setEditing(null)
    setCreating(true)
    const phaseId = filterPhase?.id || orderedPhases[0]?.id || ''
    // The organisation being filtered on, else the federation's only one.
    const presetOrganizationId = organizationId || (localOptions.length === 1 ? localOptions[0].id : '')
    setForm({
      phaseId,
      displayName: '',
      parentId: '',
      playersPerGame: 4,
      // Outside the FFTT a division needs its competition — none would file
      // it under the FFTT (#643) —, so the federation's first is preset.
      competitionId: federationOfPhaseId(phaseId) === FFTT_FEDERATION_ID
        ? '' : competitionsForCalendar({ organizationId: presetOrganizationId }, competitionsFor(phaseId, ''), localOptions, allDivisions)[0]?.id ?? '',
      restrictCategories: false,
      categories: [],
      secondPhase: '',
      organizationId: presetOrganizationId,
      sector: '',
      scoreTotal: 0,
    })
  }

  // « Championnat du Haut-Rhin » on a division of the Bas-Rhin (#852).
  const misplaced = !isFftt && !!form.organizationId && !!form.competitionId && !competitionsForCalendar(
    { organizationId: form.organizationId }, competitions.filter((c) => c.id === form.competitionId), localOptions, [],
  ).length

  // Creating: any division of the phase, the new one going right after it.
  // Editing: only those ranked above (#694) — a parent never ranks below its
  // child, and none of its descendants can become its parent.
  const parentOptions = (() => {
    const inPhase = activeDivisions.filter((d) => d.phaseId === form.phaseId).sort((a, b) => a.rank - b.rank)
    return editing ? parentCandidates(editing, inPhase) : inPhase
  })()

  const closeModal = () => {
    setEditing(null)
    setCreating(false)
  }

  const handleSave = () => {
    if (editing) {
      updateDivision(editing.id, {
        displayName: form.displayName,
        playersPerGame: form.playersPerGame,
        // Sent as '' rather than undefined when detaching: JSON.stringify drops
        // an undefined value, so the PATCH would carry no field at all and the
        // column would keep its old id. '' is what the API turns into NULL, and
        // every reader treats it as "no competition" (#482).
        competitionId: form.competitionId,
        // null is "inherit"; an array — even empty, meaning every category — is
        // the division speaking for itself (#482).
        categories: form.restrictCategories ? orderedCategoryPicks(form.categories) : undefined,
        // '' rather than undefined for the same reason as competitionId: the
        // API reads it as « not known » (#649).
        ...(!isFftt ? { secondPhase: (form.secondPhase || '') as Division['secondPhase'] } : {}),
        // '' clears it, as for the competition (#692).
        ...(!isFftt ? { organizationId: form.organizationId, sector: sectorOf(form), scoreTotal: form.scoreTotal } : {}),
        // Only when changed (#694): an FFTT parent not imported yet is not
        // among the options, and must not be cleared by an unrelated edit.
        ...(form.parentId !== (editing.parentId ?? '') ? { parentId: form.parentId } : {}),
      })
      closeModal()
    } else if (creating && form.phaseId) {
      // Rank derives from the chosen parent (#236): dropped right after it,
      // pushing every division already ranked there (or below) down by one.
      // No parent = appended at the end, as before.
      const inPhase = activeDivisions.filter((d) => d.phaseId === form.phaseId).sort((a, b) => a.rank - b.rank)
      const parent = inPhase.find((d) => d.id === form.parentId)
      const rank = parent ? parent.rank + 1 : Math.max(0, ...inPhase.map((d) => d.rank)) + 1
      for (const d of inPhase) {
        if (d.rank >= rank) updateDivision(d.id, { rank: d.rank + 1 })
      }
      addDivision({
        phaseId: form.phaseId,
        displayName: form.displayName,
        rank,
        playersPerGame: form.playersPerGame,
        isArchived: false,
        ...(parent ? { parentId: parent.id } : {}),
        ...(form.competitionId ? { competitionId: form.competitionId } : {}),
        ...(form.restrictCategories ? { categories: orderedCategoryPicks(form.categories) } : {}),
        ...(!isFftt && form.organizationId ? { organizationId: form.organizationId } : {}),
        ...(!isFftt && sectorOf(form) ? { sector: sectorOf(form) } : {}),
        ...(!isFftt && form.scoreTotal ? { scoreTotal: form.scoreTotal } : {}),
      })
      closeModal()
    }
  }

  const handleArchive = async (div: Division) => {
    if (await confirm({ title: `Archiver la division "${div.displayName}" ?`, message: `Elle ne sera plus visible dans la liste active.`, confirmLabel: 'Archiver' })) {
      archiveDivision(div.id)
    }
  }

  const handleDelete = async (div: Division) => {
    if (await confirm({ title: `Supprimer définitivement la division "${div.displayName}" ?`, message: `Les groupes, équipes, journées, matchs, disponibilités et compositions associés seront également supprimés. Cette action est irréversible.`, confirmLabel: 'Supprimer' })) {
      deleteDivision(div.id)
    }
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <PageHeader
        title="Divisions"
        actions={
          <>
            {/* Manual add is the fallback; FFTT import is the default path (#219). */}
            <HeaderAction variant="secondary" icon={<PlusIcon />} label="Ajouter une division" onClick={openCreate} />
            {isFftt && (
              <HeaderAction icon={<ImportIcon />} label="Importer depuis la FFTT" onClick={() => setImportOpen(true)} />
            )}
          </>
        }
        // Federation (#645), then the phase (#235) — the toolbar of Équipes
        // and Groupes, not a card of its own (#700).
        controls={
          <>
            <FederationSwitch options={scope.options} value={scope.federationId} onChange={changeFederation} />
            {filterPhase && (
              <PhasePager
                label={`Saison ${filterPhase.displayName}`}
                onPrev={phaseIndex > 0 ? () => setFilterPhaseId(orderedPhases[phaseIndex - 1].id) : undefined}
                onNext={phaseIndex < orderedPhases.length - 1 ? () => setFilterPhaseId(orderedPhases[phaseIndex + 1].id) : undefined}
              />
            )}
          </>
        }
      />
      {importOpen && (
        <ImportDivisionsModal
          onClose={() => setImportOpen(false)}
          defaultOrganizationId={organizationId}
          onImported={setOrganizationId}
        />
      )}
      {/* Each federation's organisations narrow its own divisions (#692). */}
      {orgGroups.length > 0 && (
        <div>
          <label htmlFor="divisions-org" className="block text-sm font-medium text-slate-700">
            Organisation <span className="font-normal text-slate-400">(filtre optionnel)</span>
          </label>
          <select
            id="divisions-org"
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
      {archivedDivisions.length > 0 && (
        <label className="flex min-h-[44px] items-center gap-2 md:min-h-0">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
          />
          <span className="text-sm text-slate-600">
            Afficher les divisions archivées ({archivedDivisions.length})
          </span>
        </label>
      )}
      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Division
              </th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-slate-700 w-24">
                Ordre
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Compétition
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Joueurs / match
              </th>
              <th scope="col" className={`px-4 py-3 text-right text-sm font-medium text-slate-700 ${ACTIONS_HEADER}`}>
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {divisionsByPhase.map((div) => (
              <tr key={div.id} className={`hover:bg-slate-50/50 ${div.isArchived ? 'opacity-50' : ''}`}>
                <td className="px-4 py-3 text-sm font-medium text-slate-900">
                  {divisionTitle(div)}
                  {div.isArchived && (
                    <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">
                      Archivée
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {/* Reorder is a pair of adjacent targets, so the gap matters
                      as much as the size does below md: (#307). */}
                  <div className="flex items-center justify-center gap-2 md:gap-0.5">
                    <button
                      type="button"
                      onClick={() => moveDivisionUp(div.id)}
                      disabled={!getCanMoveUp(div)}
                      title="Monter"
                      className="flex h-11 w-11 items-center justify-center rounded text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:pointer-events-none md:h-8 md:w-8"
                      aria-label="Monter"
                    >
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => moveDivisionDown(div.id)}
                      disabled={!getCanMoveDown(div)}
                      title="Descendre"
                      className="flex h-11 w-11 items-center justify-center rounded text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:pointer-events-none md:h-8 md:w-8"
                      aria-label="Descendre"
                    >
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                  </div>
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {competitionName(div.competitionId)}
                  {div.categories && (
                    <span className="block text-xs text-slate-400">
                      {categoriesSummary(div.categories)}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">{div.playersPerGame}</td>
                <td className={`px-4 py-3 text-right ${ACTIONS_CELL}`}>
                  <RowActions
                    label={`Actions — ${div.displayName}`}
                    actions={[
                      !div.isArchived && { label: 'Modifier', onClick: () => openEdit(div) },
                      !div.isArchived && {
                        label: 'Archiver',
                        tone: 'danger',
                        onClick: () => handleArchive(div),
                      },
                      div.isArchived && {
                        label: 'Supprimer',
                        tone: 'danger',
                        onClick: () => handleDelete(div),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(editing || creating) && (
        <ModalShell
          onClose={closeModal}
          labelledBy="edit-division-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-lg">
            <h2 id="edit-division-title" className="font-display text-lg font-semibold text-slate-800">
              {creating ? 'Ajouter une division' : 'Modifier la division'}
            </h2>
            <div className="mt-4 space-y-4">
              {creating && (
                <div>
                  <label htmlFor="edit-phaseId" className="block text-sm font-medium text-slate-700">
                    Phase
                  </label>
                  <select
                    id="edit-phaseId"
                    value={form.phaseId}
                    onChange={(e) => setForm((f) => ({ ...f, phaseId: e.target.value, parentId: '' }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    {/* The phases of the federation on screen (#645). */}
                    {orderedPhases.map((p) => (
                      <option key={p.id} value={p.id}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="edit-displayName" className="block text-sm font-medium text-slate-700">
                  Nom de la division
                </label>
                <input
                  id="edit-displayName"
                  type="text"
                  value={form.displayName}
                  onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              <div>
                <label htmlFor="edit-parentId" className="block text-sm font-medium text-slate-700">
                  Division parente
                </label>
                <select
                  id="edit-parentId"
                  value={form.parentId}
                  onChange={(e) => setForm((f) => ({ ...f, parentId: e.target.value }))}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                >
                  <option value="">Aucune (division de tête)</option>
                  {parentOptions.map((d) => (
                    <option key={d.id} value={d.id}>{divisionTitle(d)}</option>
                  ))}
                  {/* A parent that is not listed — deleted, archived, or an
                      FFTT division not imported yet — stays what it is. */}
                  {form.parentId && !parentOptions.some((d) => d.id === form.parentId) && (
                    <option value={form.parentId}>Division introuvable</option>
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="edit-competitionId" className="block text-sm font-medium text-slate-700">
                  Compétition
                </label>
                <select
                  id="edit-competitionId"
                  value={form.competitionId}
                  onChange={(e) => setForm((f) => ({ ...f, competitionId: e.target.value }))}
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                >
                  {/* No competition means the FFTT (#643): only an FFTT phase offers it. */}
                  {(federationOfPhaseId(form.phaseId) === FFTT_FEDERATION_ID || !form.competitionId) && (
                    <option value="">Aucune (aucune restriction de catégorie)</option>
                  )}
                  {competitionsFor(form.phaseId, form.competitionId).map((c) => (
                    <option key={c.id} value={c.id}>{c.displayName}</option>
                  ))}
                </select>
              </div>
              {/* Only inside a competition: a division belonging to none has
                  nothing to narrow, and nowhere for a club's derogations to
                  hang (#482). */}
              {form.competitionId && (
                <div className="rounded-lg border border-slate-200 p-3">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={form.restrictCategories}
                      onChange={(e) => setForm((f) => ({ ...f, restrictCategories: e.target.checked }))}
                      className="mt-0.5 h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
                    />
                    <span className="text-sm text-slate-700">
                      Restreindre les catégories pour cette division
                      <span className="block text-xs text-slate-500">
                        Sans cela, elle admet les catégories de la compétition
                        {competitionCategories(form.competitionId) && (
                          <> ({competitionCategories(form.competitionId)})</>
                        )}.
                      </span>
                    </span>
                  </label>
                  {form.restrictCategories && (
                    <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
                      {orderedCategories().map(({ code, label }) => (
                        <label key={code} className="flex min-h-[36px] items-center gap-2">
                          <input
                            type="checkbox"
                            checked={form.categories.includes(code)}
                            onChange={() => setForm((f) => ({
                              ...f,
                              categories: f.categories.includes(code)
                                ? f.categories.filter((x) => x !== code)
                                : [...f.categories, code],
                            }))}
                            className="h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
                          />
                          <span className="text-sm text-slate-700">{label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div>
                <label htmlFor="edit-playersPerGame" className="block text-sm font-medium text-slate-700">
                  Joueurs par match
                </label>
                <input
                  id="edit-playersPerGame"
                  type="number"
                  min={1}
                  value={form.playersPerGame}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, playersPerGame: Number(e.target.value) || 1 }))
                  }
                  className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              {!isFftt && localOptions.length > 0 && (
                <div>
                  <label htmlFor="edit-organizationId" className="block text-sm font-medium text-slate-700">
                    Organisation
                  </label>
                  <select
                    id="edit-organizationId"
                    value={form.organizationId}
                    onChange={(e) => setForm((f) => ({ ...f, organizationId: e.target.value }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    <option value="">Non précisée</option>
                    {localOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                  {misplaced && (
                    <p role="alert" className="mt-1 text-xs text-amber-800">
                      « {competitionName(form.competitionId)} » est le championnat d’une autre organisation : changez l’une ou l’autre.
                    </p>
                  )}
                </div>
              )}
              {form.organizationId === AGR_67_ORGANIZATION_ID && !isFftt && (
                <div>
                  <label htmlFor="edit-sector" className="block text-sm font-medium text-slate-700">Secteur</label>
                  <select
                    id="edit-sector"
                    value={form.sector}
                    onChange={(e) => setForm((f) => ({ ...f, sector: e.target.value }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    <option value="">Non précisé</option>
                    <option value={DEPARTMENTAL_SECTOR}>Départemental</option>
                    {Object.entries(AGR_67_SECTORS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </div>
              )}
              {!isFftt && (
                <div>
                  <label htmlFor="edit-scoreTotal" className="block text-sm font-medium text-slate-700">Parties par rencontre</label>
                  <select
                    id="edit-scoreTotal"
                    value={form.scoreTotal}
                    onChange={(e) => setForm((f) => ({ ...f, scoreTotal: Number(e.target.value) }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    <option value={0}>
                      {scoreTotalFor(form.playersPerGame) ? `${scoreTotalFor(form.playersPerGame)}, selon le nombre de joueurs` : 'Non précisé'}
                    </option>
                    {[10, 14, 18, 20].filter((n) => n !== scoreTotalFor(form.playersPerGame) || n === form.scoreTotal)
                      .map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              )}
              {editing && !isFftt && (
                <div>
                  <label htmlFor="edit-secondPhase" className="block text-sm font-medium text-slate-700">
                    Phase 2
                  </label>
                  <select
                    id="edit-secondPhase"
                    value={form.secondPhase}
                    onChange={(e) => setForm((f) => ({ ...f, secondPhase: e.target.value as typeof f.secondPhase }))}
                    className="mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20"
                  >
                    <option value="">Pas encore connue</option>
                    <option value="return_leg">Phase retour : mêmes poules, réception inversée</option>
                    <option value="new_groups">Nouvelles poules</option>
                  </select>
                </div>
              )}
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
