import { describe, it, expect } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations by design
import {
  appStoreVersion,
  releaseVersion,
  trackVersion,
  playPublicVersion,
  upsertSql,
  compareDotted,
  forwardOnly,
  storedVersions,
} from './store-versions.mjs'

// ---------------------------------------------------------------------------
// What each store serves (#708)
//
// The rows this writes decide whether every member sees "une mise à jour est
// disponible". What matters is the direction of every doubt: a staged rollout,
// a track with nothing on it, a name that is not a version — each must read
// as "not served", never as a version somebody cannot install.
// ---------------------------------------------------------------------------

describe('appStoreVersion', () => {
  it('reads the version off the lookup', () => {
    expect(appStoreVersion({ resultCount: 1, results: [{ version: '1.7.0' }] })).toBe('1.7.0')
  })

  it('names nothing for an app the lookup does not list', () => {
    expect(appStoreVersion({ resultCount: 0, results: [] })).toBeNull()
  })

  it('refuses what is not a dotted version', () => {
    expect(appStoreVersion({ results: [{ version: '1.8.0-beta' }] })).toBeNull()
  })
})

describe('releaseVersion', () => {
  it('reads the name Play gives an unnamed upload', () => {
    expect(releaseVersion('1.7.0')).toBe('1.7.0')
  })

  it("reads the console's own default", () => {
    expect(releaseVersion('18 (1.7.0)')).toBe('1.7.0')
  })

  it('never takes a bare versionCode for a version', () => {
    expect(releaseVersion('18')).toBeNull()
    expect(releaseVersion(undefined)).toBeNull()
  })
})

/** A release as tracks.releases.list states it. */
const summary = (releaseName: string, versionCode: number, state = 'PUBLISHED') => ({
  releaseName,
  activeArtifacts: [{ versionCode }],
  releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state}`,
})

describe('trackVersion', () => {
  // What the API answered for production on 29 December 2026, hours after
  // 1.13.0 was sent for review — and what was read as « 1.13.0 is out » (#903).
  it('waits for Google to publish a release in review', () => {
    expect(
      trackVersion(
        { releases: [{ name: '1.13.0', status: 'completed', versionCodes: ['26'] }] },
        { releases: [summary('1.13.0', 26, 'IN_REVIEW'), summary('1.12.0', 25)] },
      ),
    ).toBe('1.12.0')
  })

  it('takes it once it is published', () => {
    expect(
      trackVersion(
        { releases: [{ name: '1.13.0', status: 'completed', versionCodes: ['26'] }] },
        { releases: [summary('1.13.0', 26)] },
      ),
    ).toBe('1.13.0')
  })

  it.each(['DRAFT', 'NOT_SENT_FOR_REVIEW', 'QUEUED', 'APPROVED_NOT_PUBLISHED', 'NOT_APPROVED', 'UNSPECIFIED'])(
    'never takes a release that is %s',
    (state) => {
      expect(trackVersion(undefined, { releases: [summary('1.13.0', 26, state)] })).toBeNull()
    },
  )

  // Both are « published » to Google: only the edit says how far they went.
  it.each(['inProgress', 'halted'])('ignores a published release that is %s, which most cannot install', (status) => {
    expect(
      trackVersion(
        {
          releases: [
            { name: '1.12.0', status: 'completed', versionCodes: ['25'] },
            { name: '1.13.0', status, userFraction: 0.2, versionCodes: ['26'] },
          ],
        },
        { releases: [summary('1.13.0', 26), summary('1.12.0', 25)] },
      ),
    ).toBe('1.12.0')
  })

  it('waits when a change to a published release is itself in review', () => {
    expect(
      trackVersion(
        { releases: [{ name: '1.13.0', status: 'completed', versionCodes: ['26'] }] },
        { releases: [summary('1.13.0', 26, 'IN_REVIEW'), summary('1.13.0', 26), summary('1.12.0', 25)] },
      ),
    ).toBe('1.12.0')
  })

  it('takes the newest published release', () => {
    expect(trackVersion(undefined, { releases: [summary('1.7.0', 18), summary('1.10.0', 23)] })).toBe('1.10.0')
  })

  it('names nothing for a track Google lists nothing on', () => {
    expect(trackVersion({ releases: [{ name: '1.8.0', status: 'completed', versionCodes: ['19'] }] }, {})).toBeNull()
    expect(trackVersion(undefined, null)).toBeNull()
  })
})

describe('playPublicVersion', () => {
  it('reads closed testing while production holds nothing', () => {
    expect(playPublicVersion({ tracks: [] }, { production: {}, beta: {}, alpha: { releases: [summary('1.7.0', 18)] } }))
      .toEqual({ track: 'alpha', version: '1.7.0' })
  })

  it('reads production once it has a release, whatever testing is ahead', () => {
    expect(
      playPublicVersion(
        { tracks: [] },
        { production: { releases: [summary('1.7.0', 18)] }, alpha: { releases: [summary('1.8.0', 19)] } },
      ),
    ).toEqual({ track: 'production', version: '1.7.0' })
  })

  // Every build lands there first: reading it would advertise each build the
  // moment EAS uploads it, which is the bug this replaces.
  it('never reads the internal track', () => {
    expect(playPublicVersion({ tracks: [] }, { internal: { releases: [summary('1.8.0', 19)] } })).toBeNull()
  })
})

describe('upsertSql', () => {
  const at = '2026-10-13T04:38:29.088Z'

  it('writes one row per store read', () => {
    expect(upsertSql({ ios: '1.7.0', android: '1.7.0' }, at)).toBe(
      "INSERT INTO store_releases (platform, version, checked_at) VALUES ('ios', '1.7.0', '2026-10-13T04:38:29.088Z'), ('android', '1.7.0', '2026-10-13T04:38:29.088Z') ON CONFLICT(platform) DO UPDATE SET version = excluded.version, checked_at = excluded.checked_at",
    )
  })

  // A store that failed keeps its last known row.
  it('leaves out the store it could not read', () => {
    expect(upsertSql({ ios: '1.7.0' }, at)).not.toContain('android')
  })

  it('writes nothing when nothing was read', () => {
    expect(upsertSql({}, at)).toBeNull()
  })

  // The SQL is built from these values, so nothing else gets through.
  it('never builds SQL from anything but a dotted version', () => {
    expect(upsertSql({ ios: "1.7.0'); DROP TABLE users; --" }, at)).toBeNull()
    expect(() => upsertSql({ web: '1.7.0' }, at)).toThrow()
    expect(() => upsertSql({ ios: '1.7.0' }, "now'")).toThrow()
  })
})

describe('compareDotted', () => {
  it('orders like compareVersions, missing parts as 0', () => {
    expect(compareDotted('1.10.0', '1.9.0')).toBe(1)
    expect(compareDotted('1.7', '1.7.0')).toBe(0)
  })
})

// Apple's lookup answers the old version and the new one in turn for hours
// after a release: 1.11.0 at 08:54, 1.10.0 at 09:25 (#838).
describe('forwardOnly', () => {
  it('keeps a newer stored version over a lagging read', () => {
    expect(forwardOnly({ ios: '1.10.0', android: '1.11.0' }, { ios: '1.11.0', android: '1.11.0' })).toEqual({
      write: { android: '1.11.0' },
      held: [{ platform: 'ios', read: '1.10.0', kept: '1.11.0' }],
    })
  })

  // Google states each release's own state: an older answer is a correction.
  it('lets Play go back, so a version announced too early is taken down', () => {
    expect(forwardOnly({ android: '1.12.0' }, { android: '1.13.0' })).toEqual({ write: { android: '1.12.0' }, held: [] })
  })

  it('writes a newer read', () => {
    expect(forwardOnly({ ios: '1.12.0' }, { ios: '1.11.0' })).toEqual({ write: { ios: '1.12.0' }, held: [] })
  })

  // The same version is still written: it refreshes checked_at.
  it('writes the same version again', () => {
    expect(forwardOnly({ ios: '1.11.0' }, { ios: '1.11.0' }).write).toEqual({ ios: '1.11.0' })
  })

  it('writes a store that has no row yet', () => {
    expect(forwardOnly({ android: '1.7.0' }, { ios: '1.11.0' }).write).toEqual({ android: '1.7.0' })
  })

  it('compares by number, not by text', () => {
    expect(forwardOnly({ ios: '1.9.0' }, { ios: '1.10.0' }).held).toHaveLength(1)
    expect(forwardOnly({ ios: '1.10.0' }, { ios: '1.9.0' }).write).toEqual({ ios: '1.10.0' })
  })
})

describe('storedVersions', () => {
  it("reads wrangler's --json answer", () => {
    const output = JSON.stringify([
      { results: [{ platform: 'ios', version: '1.11.0' }, { platform: 'android', version: '1.11.0' }], success: true },
    ])
    expect(storedVersions(output)).toEqual({ ios: '1.11.0', android: '1.11.0' })
  })

  it('reads an empty table as nothing stored', () => {
    expect(storedVersions(JSON.stringify([{ results: [], success: true }]))).toEqual({})
  })
})
