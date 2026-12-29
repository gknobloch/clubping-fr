import { Component, type ErrorInfo, type ReactNode } from 'react'
import { NEUTRAL_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TEXT_TARGET_CLASS } from '@/components/Button'
import { problemMailto } from '@/lib/contact'
import { reportError, SITE_VERSION } from '@/lib/reportError'

interface Props {
  children: ReactNode
  /** Going elsewhere tries again: the page's address, for the one inside the menu. */
  resetKey?: string
}

/**
 * A screen that cannot be drawn says so, and we hear of it (#887). Without it,
 * React takes the whole page down and leaves it blank.
 *
 * Twice in the tree: around the page, which keeps the menu, and around
 * everything, for what is not a page. A class, because React has no hook for it.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    void reportError(error, { source: 'screen', componentStack: info.componentStack })
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false })
  }

  render() {
    return this.state.failed ? <ErrorScreen /> : this.props.children
  }
}

/** Plain links, no router: it may be what broke. */
function ErrorScreen() {
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
      <h1 className="text-xl font-bold text-slate-900">Quelque chose s’est mal passé</h1>
      <p className="mt-2 text-sm text-slate-600">
        Cet écran n’a pas pu s’afficher. Rechargez la page. Si cela recommence, dites-le-nous.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button type="button" className={PRIMARY_BUTTON_CLASS} onClick={() => window.location.reload()}>
          Recharger
        </button>
        <a href="/" className={NEUTRAL_BUTTON_CLASS}>Revenir à l’accueil</a>
      </div>
      <a
        href={problemMailto({ version: SITE_VERSION, device: navigator.userAgent })}
        className={`mt-4 text-sm font-medium text-accent-600 hover:text-accent-800 ${TEXT_TARGET_CLASS}`}
      >
        Signaler un problème
      </a>
    </div>
  )
}
