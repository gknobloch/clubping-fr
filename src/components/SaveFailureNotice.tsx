import { useState } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '@/components/Button'
import { useAppData } from '@/contexts/DataContext'
import { retryFailedSaves, useFailedSaves } from '@/lib/apiWrite'
import { saveFailureReasons, saveFailureTitle } from '@/lib/saveFailures'

/**
 * « Non enregistré » (#884): changes on screen that the server does not hold.
 *
 * It has no « Fermer »: unlike the app, the page still shows the change, so
 * closing this would leave it reading as saved. « Recharger » shows what is
 * really held, and only then does the notice go. Above every dialog, which is
 * where most of these are made.
 */
export function SaveFailureNotice() {
  const failures = useFailedSaves()
  const { reloadData } = useAppData()
  const [busy, setBusy] = useState(false)
  if (failures.length === 0 && !busy) return null

  async function retry() {
    setBusy(true)
    try {
      // What the server made of them, a refused one's neighbours included.
      if (await retryFailedSaves()) reloadData(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div
        role="alert"
        className="pointer-events-auto w-full max-w-md rounded-xl border border-red-200 bg-white p-4 shadow-xl"
      >
        <p className="font-semibold text-slate-800">{busy ? 'Enregistrement…' : saveFailureTitle(failures)}</p>
        {!busy && (
          <p className="mt-1 text-sm text-slate-600">
            {saveFailureReasons(failures)} Rechargez pour voir ce qui est enregistré.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {(busy || failures.some((f) => f.retryable)) && (
            <button type="button" className={PRIMARY_BUTTON_CLASS} onClick={retry} disabled={busy}>
              Réessayer
            </button>
          )}
          <button type="button" className={NEUTRAL_BUTTON_CLASS} onClick={() => reloadData(true)} disabled={busy}>
            Recharger
          </button>
        </div>
      </div>
    </div>
  )
}
