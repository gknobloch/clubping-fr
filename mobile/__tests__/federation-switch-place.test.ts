import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

// ---------------------------------------------------------------------------
// « FFTT | AGR » at the same place on every tab
//
// Each screen had its own margin around the switch (12 or 16) and its own gap
// under it (8, 10, 12 or 16), so it jumped when the member changed tab. jest
// has no layout engine to see that, hence a reading of the sources.
// ---------------------------------------------------------------------------

const APP = path.join(__dirname, '..', 'app')

function screens(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry)
    return statSync(full).isDirectory() ? screens(full) : entry.endsWith('.tsx') ? [full] : []
  })
}

it('takes its place from the shared constants wherever it is shown', () => {
  const shown = screens(APP).filter((f) => readFileSync(f, 'utf8').includes('<FederationSwitch'))
  expect(shown.length).toBeGreaterThanOrEqual(5)
  const offenders = shown.filter((f) => {
    const styles = readFileSync(f, 'utf8').split('StyleSheet.create(').at(-1)!
    return !/padding: SCREEN_PADDING/.test(styles) || !/(gap|marginBottom): HEADER_GAP/.test(styles)
  })
  expect(offenders.map((f) => path.relative(APP, f))).toEqual([])
})
