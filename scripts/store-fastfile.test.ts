import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// ---------------------------------------------------------------------------
// The iOS build is attached to its version, for real (#901)
//
// deliver takes a `build_number` and ignores it unless it submits for review:
// the lane announced « build 32 » over a version that had none. Nothing in CI
// runs fastlane, so this reads the Fastfile.
// ---------------------------------------------------------------------------

const fastfile = readFileSync(path.join(__dirname, '../mobile/fastlane/Fastfile'), 'utf8')
const lane = (name: string) => {
  const body = fastfile.match(new RegExp(`^lane :${name} do\\n([\\s\\S]*?)^end$`, 'm'))?.[1]
  if (!body) throw new Error(`lane ${name} introuvable`)
  return body.replace(/^\s*#.*$/gm, '')
}

describe('the store lanes', () => {
  it('attach the build once TestFlight has it, which is when Apple has processed it', () => {
    const steps = lane('notes').split('\n').map((l) => l.trim()).filter(Boolean)
    expect(steps).toEqual([
      'preflight', 'generate_notes', 'ios_notes', 'testflight_notes', 'attach_build', 'android_notes',
    ])
  })

  it('do not leave it to deliver, nor let deliver claim it', () => {
    expect(lane('ios_notes')).not.toMatch(/build_number|buildNumber/)
  })

  it('read the version back before saying the build is attached', () => {
    const body = lane('attach_build')
    const written = body.indexOf('select_build(')
    const readBack = body.indexOf('ios_version_record(app, version)', written)
    expect(written).toBeGreaterThan(0)
    expect(readBack).toBeGreaterThan(written)
    expect(body.indexOf('rattaché à la version', readBack)).toBeGreaterThan(readBack)
  })

  it('never submit for review', () => {
    expect(fastfile).toMatch(/submit_for_review: false/)
    expect(fastfile).not.toMatch(/submit_for_review: true/)
  })
})
