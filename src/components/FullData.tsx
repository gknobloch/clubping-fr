import type { ReactNode } from 'react'
import { useFullData } from '@/contexts/partialData'
import { ModalShell } from '@/components/ModalShell'
import { SecondaryButton } from '@/components/Button'

/**
 * A dialog that searches every club — an import matching names, licences and
 * halls — opened once every club's data is here (#889). A general admin, and
 * a session without a server, hold it already and see no wait.
 */
export function FullData({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { ready, failed, retry } = useFullData()
  if (ready) return children
  return (
    <ModalShell onClose={onClose} label="Chargement des clubs">
      <div className="max-w-md rounded-xl bg-white p-6 shadow-xl">
        <p role="status" className="text-sm text-slate-600">
          {failed ? 'Les données des autres clubs n’ont pas pu être chargées.' : 'Chargement des données des autres clubs…'}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <SecondaryButton onClick={onClose}>Annuler</SecondaryButton>
          {failed && <SecondaryButton onClick={retry}>Réessayer</SecondaryButton>}
        </div>
      </div>
    </ModalShell>
  )
}
