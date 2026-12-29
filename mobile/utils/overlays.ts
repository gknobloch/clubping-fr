import { useEffect, useState } from 'react'

/**
 * Whether some `Modal` is up — or still sliding away (#884).
 *
 * iOS presents one at a time from the root: a second one asked for while the
 * first is up, or leaving, is dropped without a word. A sheet the member opens
 * never meets that, since the screen under the first cannot be touched. One
 * that opens by itself does: « Non enregistré » is raised by the very tap on
 * « Enregistrer » that closes the line-up's sheet.
 *
 * So every `Modal` says it is there (`useOverlay`), and a sheet nobody tapped
 * for waits (`useOverlayFree`). `__tests__/modal-orientations.test.ts` reads
 * the sources for the first half.
 */
const LEAVING_MS = 500

let up = 0
const listeners = new Set<() => void>()
const changed = (by: number) => {
  up += by
  listeners.forEach((l) => l())
}

export function useOverlay(visible = true): void {
  useEffect(() => {
    if (!visible) return
    changed(1)
    return () => {
      setTimeout(() => changed(-1), LEAVING_MS)
    }
  }, [visible])
}

/** Read at the moment of opening: a sheet of the same render has said so by then. */
export const overlayFree = () => up === 0

export function useOverlayFree(): boolean {
  const [free, setFree] = useState(overlayFree)
  useEffect(() => {
    const read = () => setFree(overlayFree())
    read()
    listeners.add(read)
    return () => { listeners.delete(read) }
  }, [])
  return free
}
