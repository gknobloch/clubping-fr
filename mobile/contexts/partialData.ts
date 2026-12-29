import { useEffect, useRef } from 'react'
import { useAppData } from '@/contexts/DataContext'

/** Every club's data, while `needed` (#889) — the web's hook of the same name. */
export function useFullData(needed = true): { ready: boolean; failed: boolean; retry: () => void } {
  const { isPartial, stale, refresh, wantFullData } = useAppData()
  // Again when it turns partial: a load already under way may land after this asked.
  useEffect(() => (needed ? wantFullData?.() : undefined), [needed, isPartial, wantFullData])
  // Once open, a screen stays open: a review is not rebuilt under the finger.
  const opened = useRef(false)
  opened.current = needed && (opened.current || !isPartial)
  return { ready: opened.current, failed: !opened.current && stale, retry: refresh }
}

/**
 * Whether a match that is not here is still being looked for: one from outside
 * the reader's part — another club's shared link — is fetched on its own (#889).
 */
export function useMatchLookup(gameId: string | undefined, found: boolean): boolean {
  const { isPartial, lookUpMatch, matchLookedUp } = useAppData()
  const looking = !found && !!isPartial && !!gameId && matchLookedUp !== gameId
  useEffect(() => {
    if (looking) lookUpMatch(gameId!)
  }, [looking, gameId, lookUpMatch])
  return looking
}
