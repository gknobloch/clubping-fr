import { useCallback } from 'react'
import { useAppData } from '@/contexts/DataContext'
import type { PlayerImportRow, PlayerImportWrites } from '@/lib/ffttPlayers'

/**
 * Write the licensees an import takes from another club (#731, #852), and say
 * which the API refused. Awaited, unlike the rest of an import: it may refuse
 * one — a profile already there —, and the points must not land on a profile
 * that was never written.
 */
export function useImportedProfiles() {
  const { addProfileInClub } = useAppData()
  return useCallback(async (writes: PlayerImportWrites, rows: readonly PlayerImportRow[]) => {
    const results = await Promise.all(writes.profiles.map(async ({ sourceId, ...profile }) => ({
      id: profile.id, sourceId, result: await addProfileInClub(sourceId, profile),
    })))
    const refused = results.flatMap(({ id, sourceId, result }) => (result.ok ? [] : [{
      id, line: `${rows.find((r) => r.join?.sourceId === sourceId)?.join?.name ?? sourceId} : ${result.message}`,
    }]))
    return { refusedIds: new Set(refused.map((r) => r.id)), failed: refused.map((r) => r.line) }
  }, [addProfileInClub])
}
