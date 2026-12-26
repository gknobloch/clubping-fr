import { playerImportSummary, type PlayerImportRow } from '@/lib/ffttPlayers'

/** What the ticks of a player import amount to, above its rows (#852). */
export function PlayerImportSummary({ rows, selected, federationName }: {
  rows: PlayerImportRow[]
  selected: Set<string>
  federationName?: string
}) {
  const lines = playerImportSummary(rows, selected, federationName)
  return (
    <section aria-label="Résumé de l’import" className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
      <ul className="space-y-1">
        {lines.map((l) => (
          <li key={l.key}>
            <span className={l.key === 'unchanged' || l.key === 'ignored' ? 'text-slate-500' : 'font-medium text-slate-800'}>{l.text}</span>
            {l.detail && <span className="block text-slate-600">{l.detail}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}
