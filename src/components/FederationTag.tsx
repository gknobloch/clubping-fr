import { useAppData } from '@/contexts/DataContext'
import { federationTag } from '@/lib/federations'

/** « FFTT », « AGR » beside a name that does not say whose it is. Nothing while there is a single federation. */
export function FederationTag({ federationId }: { federationId: string }) {
  const { federations = [] } = useAppData()
  const tag = federationTag(federationId, federations)
  if (!tag) return null
  return (
    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600" data-testid="federation-tag">
      {tag}
    </span>
  )
}
