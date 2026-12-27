import { useMemo, useState } from 'react'
import type { Competition } from '@/types'
import { useAppData } from '@/contexts/DataContext'
import { useFederationInUse } from '@/contexts/FederationContext'
import { ModalShell } from '@/components/ModalShell'
import { PageHeader } from '@/components/PageHeader'
import { HeaderAction, NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { RowActions, ACTIONS_HEADER, ACTIONS_CELL } from '@/components/RowActions'
import { ImportIcon, PlusIcon } from '@/components/icons'
import { ImportCompetitionsModal } from '@/components/ImportCompetitionsModal'
import { useConfirm } from '@/components/useConfirm'
import { categoriesSummary, orderedCategories, type PlayerCategory } from '@/lib/playerCategories'
import { FFTT_FEDERATION_ID, federationChoices, federationOfCompetition, federationOptionLabel } from '@/lib/federations'
import { FederationSwitch } from '@/components/FederationSwitch'

const INPUT_CLASS =
  'mt-1 w-full min-h-[44px] md:min-h-0 rounded-lg border border-slate-300 px-3 py-2 text-slate-900 focus:border-accent-500 focus:outline-none focus:ring-2 focus:ring-accent-500/20'

const emptyForm = {
  displayName: '',
  federationId: FFTT_FEDERATION_ID,
  categories: [] as PlayerCategory[],
}

/**
 * The global mapping, configured once (#482).
 *
 * A general admin says which competitions exist and which categories each one
 * admits. Clubs narrow that to one of their groups from their own screen
 * (#604); nothing here is per-club.
 */
export function CompetitionsPage() {
  const {
    competitions, divisions, federations, addCompetition, updateCompetition, deleteCompetition,
  } = useAppData()
  const [confirm, confirmDialog] = useConfirm()

  const [showArchived, setShowArchived] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editing, setEditing] = useState<Competition | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState(emptyForm)

  // One federation at a time, as on Divisions (#645): the switch says which.
  const federationOptions = federationChoices(federations ?? [])
  const [chosenFederation, setChosenFederation] = useFederationInUse()
  const pageFederation = chosenFederation && federationOptions.some((f) => f.id === chosenFederation)
    ? chosenFederation
    : federationOptions[0]?.id ?? FFTT_FEDERATION_ID
  const ofFederation = useMemo(
    () => competitions.filter((c) => federationOfCompetition(c) === pageFederation),
    [competitions, pageFederation],
  )
  const archivedCount = ofFederation.filter((c) => c.isArchived).length
  const shown = useMemo(
    () => ofFederation
      .filter((c) => showArchived || !c.isArchived)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName)),
    [ofFederation, showArchived],
  )

  // How many divisions each competition holds — the number that says whether
  // deleting one is a tidy-up or a decision.
  const divisionCount = (competitionId: string) =>
    divisions.filter((d) => d.competitionId === competitionId && !d.isArchived).length

  // A competition changes federation only while nothing is filed under it,
  // archived divisions included — the API refuses otherwise (#643).
  const holdsDivisions = (competitionId: string) =>
    divisions.some((d) => d.competitionId === competitionId)

  const openCreate = () => {
    setEditing(null)
    setCreating(true)
    setForm({ ...emptyForm, federationId: pageFederation })
  }

  const openEdit = (competition: Competition) => {
    setCreating(false)
    setEditing(competition)
    setForm({
      displayName: competition.displayName,
      federationId: federationOfCompetition(competition),
      categories: competition.categories,
    })
  }

  const closeModal = () => {
    setEditing(null)
    setCreating(false)
  }

  const toggleCategory = (code: PlayerCategory) =>
    setForm((f) => ({
      ...f,
      categories: f.categories.includes(code)
        ? f.categories.filter((c) => c !== code)
        : [...f.categories, code],
    }))

  const handleSave = () => {
    const displayName = form.displayName.trim()
    if (!displayName) return
    // Keep the canonical order whatever order the boxes were ticked in.
    const categories = orderedCategories()
      .map((c) => c.code)
      .filter((c) => form.categories.includes(c))
    const { federationId } = form
    if (editing) {
      updateCompetition(editing.id, {
        displayName, categories,
        ...(federationId !== federationOfCompetition(editing) ? { federationId } : {}),
      })
    } else {
      addCompetition({
        displayName, categories, federationId,
        sortOrder: Math.max(0, ...competitions.map((c) => c.sortOrder)) + 1,
        isArchived: false,
      })
    }
    closeModal()
  }

  const handleDelete = async (competition: Competition) => {
    const attached = divisionCount(competition.id)
    if (await confirm({
      title: `Supprimer la compétition « ${competition.displayName} » ?`,
      message: attached > 0
        ? `${attached} division${attached > 1 ? 's' : ''} y ${attached > 1 ? 'sont rattachées' : 'est rattachée'} : elle${attached > 1 ? 's' : ''} ne ${attached > 1 ? 'seront' : 'sera'} plus rattachée${attached > 1 ? 's' : ''} à aucune compétition, et n'y perdra rien d'autre. Les groupes que les clubs y ont posés sont retirés.`
        : "Les groupes que les clubs y ont posés sont retirés. Cette action est irréversible.",
      confirmLabel: 'Supprimer',
    })) {
      deleteCompetition(competition.id)
    }
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <PageHeader
        title="Compétitions"
        actions={
          <>
            {/* Manual add is the fallback; the FFTT import is the default path,
                same rule as /divisions (#219, #482). */}
            <HeaderAction
              variant={pageFederation === FFTT_FEDERATION_ID ? 'secondary' : 'primary'}
              icon={<PlusIcon />}
              label="Ajouter une compétition"
              onClick={openCreate}
            />
            {/* The FFTT's championships come from its API; another federation's are added by hand. */}
            {pageFederation === FFTT_FEDERATION_ID && (
              <HeaderAction icon={<ImportIcon />} label="Importer depuis la FFTT" onClick={() => setImportOpen(true)} />
            )}
          </>
        }
        controls={<FederationSwitch options={federationOptions} value={pageFederation} onChange={setChosenFederation} />}
      />
      {importOpen && <ImportCompetitionsModal onClose={() => setImportOpen(false)} />}

      <p className="text-sm text-slate-600">
        Une compétition regroupe des divisions et dit quelles catégories de joueurs
        y sont admises. Chaque club peut ensuite la réserver à l'un de ses groupes —
        jamais l'ouvrir au-delà de ces catégories.
      </p>

      {archivedCount > 0 && (
        <label className="flex min-h-[44px] items-center gap-2 md:min-h-0">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
          />
          <span className="text-sm text-slate-600">
            Afficher les compétitions archivées ({archivedCount})
          </span>
        </label>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Compétition
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Catégories admises
              </th>
              <th scope="col" className="px-4 py-3 text-left text-sm font-medium text-slate-700">
                Divisions
              </th>
              <th scope="col" className={`px-4 py-3 text-right text-sm font-medium text-slate-700 ${ACTIONS_HEADER}`}>
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 bg-white">
            {shown.map((competition) => (
              <tr key={competition.id} className={`hover:bg-slate-50/50 ${competition.isArchived ? 'opacity-50' : ''}`}>
                <td className="px-4 py-3 text-sm font-medium text-slate-900">
                  {competition.displayName}
                  {competition.isArchived && (
                    <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">
                      Archivée
                    </span>
                  )}
                  {/* Under a renamed competition, what the FFTT calls it. Two
                      rows for the same championship are otherwise impossible to
                      tell apart, which is exactly the confusion that surfaced
                      migration 0048's backfill bug (#482). */}
                  {competition.ffttContestName
                    && competition.ffttContestName !== competition.displayName && (
                    <span className="block text-xs font-normal text-slate-400">
                      FFTT : {competition.ffttContestName}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {categoriesSummary(competition.categories)}
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {divisionCount(competition.id)}
                </td>
                <td className={`px-4 py-3 text-right ${ACTIONS_CELL}`}>
                  <RowActions
                    label={`Actions — ${competition.displayName}`}
                    actions={[
                      !competition.isArchived && { label: 'Modifier', onClick: () => openEdit(competition) },
                      !competition.isArchived && {
                        label: 'Archiver',
                        tone: 'danger',
                        onClick: () => updateCompetition(competition.id, { isArchived: true }),
                      },
                      competition.isArchived && {
                        label: 'Réactiver',
                        onClick: () => updateCompetition(competition.id, { isArchived: false }),
                      },
                      competition.isArchived && {
                        label: 'Supprimer',
                        tone: 'danger',
                        onClick: () => handleDelete(competition),
                      },
                    ]}
                  />
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                  Aucune compétition. Importez-les depuis la FFTT pour commencer —
                  tant qu'il n'y en a pas, aucune division n'est restreinte et tous
                  les licenciés restent proposés partout.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {(editing || creating) && (
        <ModalShell onClose={closeModal} labelledBy="edit-competition-title">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
            <h2 id="edit-competition-title" className="font-display text-lg font-semibold text-slate-800">
              {creating ? 'Ajouter une compétition' : 'Modifier la compétition'}
            </h2>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="competition-name" className="block text-sm font-medium text-slate-700">
                  Nom
                </label>
                <input
                  id="competition-name"
                  type="text"
                  value={form.displayName}
                  onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
                  placeholder="Championnat jeunes"
                  className={INPUT_CLASS}
                />
              </div>

              {federations.length > 1 && (
                <div>
                  <label htmlFor="competition-federation" className="block text-sm font-medium text-slate-700">
                    Fédération
                  </label>
                  <select
                    id="competition-federation"
                    value={form.federationId}
                    onChange={(e) => setForm((f) => ({ ...f, federationId: e.target.value }))}
                    disabled={!!editing && holdsDivisions(editing.id)}
                    className={`${INPUT_CLASS} disabled:bg-slate-50 disabled:text-slate-600`}
                  >
                    {federations.map((f) => (
                      <option key={f.id} value={f.id}>{federationOptionLabel(f)}</option>
                    ))}
                  </select>
                  {editing && holdsDivisions(editing.id) && (
                    <p className="mt-1 text-xs text-slate-500">
                      Des divisions y sont rattachées : la fédération ne se change plus.
                    </p>
                  )}
                </div>
              )}

              <fieldset>
                <legend className="text-sm font-medium text-slate-700">
                  Catégories admises
                </legend>
                <p className="mt-1 text-xs text-slate-500">
                  Aucune case cochée = toutes les catégories.
                </p>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
                  {orderedCategories().map(({ code, label }) => (
                    <label key={code} className="flex min-h-[36px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.categories.includes(code)}
                        onChange={() => toggleCategory(code)}
                        className="h-5 w-5 rounded border-slate-300 md:h-4 md:w-4"
                      />
                      <span className="text-sm text-slate-700">{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {/* No « Réservée à ces catégories » any more (#604): a club can only
                  narrow a competition to one of its groups, never widen it past
                  these categories, so there is nothing left to lock. */}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={closeModal} className={NEUTRAL_BUTTON_CLASS}>
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={form.displayName.trim() === ''}
                className={`${PRIMARY_BUTTON_CLASS} disabled:opacity-40`}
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
