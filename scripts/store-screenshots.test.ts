import { describe, it, expect } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations by design
import {
  pngDimensions,
  isPlausibleScreenshot,
  missingRequiredScreens,
  screensFor,
  fileNameFor,
  javaMajorFromRelease,
  gradleInstallationPaths,
  parseDevVars,
  withGradleMemory,
  androidPackage,
  pngWithoutOrientationMetadata,
  clockComplaint,
  CLOCK_TOLERANCE_SECONDS,
  connectivityComplaint,
  API_HOST,
  REQUIRED_SCREENS,
  PLAY_MAX_SCREENSHOTS,
  TARGETS,
  staleScreenshots,
  uploadProblems,
} from './store-screenshots.mjs'

// ---------------------------------------------------------------------------
// Store screenshots (#520)
//
// The capture itself — Xcode, an Android emulator, Maestro — is proven by
// running it, not by a unit test standing in for a simulator. What is tested
// here is the part that decides whether a run's OUTPUT is trustworthy: a real
// PNG's dimensions read correctly, and a screen missing from the set is
// noticed rather than silently shipped.
// ---------------------------------------------------------------------------

/** A minimal valid PNG signature + IHDR for the given size, no image data —
 *  pngDimensions only ever reads the first 24 bytes. */
function pngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0) // signature
  buf.writeUInt32BE(13, 8) // IHDR chunk length
  buf.write('IHDR', 12)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

describe('pngDimensions', () => {
  it('reads width and height from the IHDR chunk', () => {
    expect(pngDimensions(pngHeader(1320, 2868))).toEqual({ width: 1320, height: 2868 })
  })

  it('refuses anything that does not start with the PNG signature', () => {
    expect(() => pngDimensions(Buffer.from('not a png at all, just text'))).toThrow('not a PNG')
  })

  it('refuses a buffer too short to hold IHDR', () => {
    expect(() => pngDimensions(pngHeader(100, 100).subarray(0, 10))).toThrow()
  })
})

describe('isPlausibleScreenshot', () => {
  it('accepts a portrait phone-shaped image', () => {
    expect(isPlausibleScreenshot({ width: 1320, height: 2868 })).toBe(true)
  })

  it('accepts a portrait tablet-shaped image', () => {
    expect(isPlausibleScreenshot({ width: 2064, height: 2752 })).toBe(true)
  })

  it('rejects landscape where portrait was asked for', () => {
    expect(isPlausibleScreenshot({ width: 2868, height: 1320 })).toBe(false)
  })

  it('accepts landscape where landscape was asked for — the iPad set', () => {
    expect(isPlausibleScreenshot({ width: 2752, height: 2064 }, 'LANDSCAPE_LEFT')).toBe(true)
  })

  it('rejects portrait where landscape was asked for', () => {
    // A simulator remembers how it was last left. A target that asked to be
    // turned sideways and came back upright has shot a whole set in the wrong
    // shape, and that has to be loud rather than merely allowed.
    expect(isPlausibleScreenshot({ width: 2064, height: 2752 }, 'LANDSCAPE_LEFT')).toBe(false)
  })

  it('rejects a thumbnail-sized capture — a flow that grabbed the wrong element', () => {
    expect(isPlausibleScreenshot({ width: 120, height: 200 })).toBe(false)
  })
})

describe('missingRequiredScreens', () => {
  it('is empty when every required screen is present', () => {
    expect(missingRequiredScreens(REQUIRED_SCREENS)).toEqual([])
  })

  it('names exactly what a partial run is missing', () => {
    const partial = REQUIRED_SCREENS.filter((s: string) => s !== '02-composition')
    expect(missingRequiredScreens(partial)).toEqual(['02-composition'])
  })

  it('expects the whole set, in the order of the store page', () => {
    // A number names one screen for good, so an old capture left on disk
    // cannot pass for a new screen: 04 and 06 left the set in #634, 03 and 05
    // in #893, and none of the four is ever used again. The order is the
    // listing's, which the numbers stopped saying then.
    expect(REQUIRED_SCREENS.map((s: string) => s.slice(0, 2))).toEqual([
      '01', '02', '11', '09', '12', '08', '07', '10',
    ])
  })

  it('fits what Google Play takes for a phone', () => {
    // Eight. The App Store takes ten, so Play is the one that decides — and
    // an upload over the limit is refused after both builds have been made.
    expect(REQUIRED_SCREENS.length).toBeLessThanOrEqual(PLAY_MAX_SCREENSHOTS)
    for (const t of TARGETS) expect(screensFor(t).length).toBeLessThanOrEqual(PLAY_MAX_SCREENSHOTS)
  })

  it('shows the trainings and the planning (#634), the classements and the results (#893)', () => {
    for (const s of ['09-planning', '10-entrainements', '11-classements', '12-resultats']) {
      expect(REQUIRED_SCREENS).toContain(s)
    }
  })

  it('reports everything missing from an empty capture', () => {
    expect(missingRequiredScreens([])).toEqual(REQUIRED_SCREENS)
  })
})

describe('screensFor', () => {
  it('keeps every screen for a target that drops none', () => {
    expect(screensFor({ id: 'iphone' })).toEqual(REQUIRED_SCREENS)
  })

  it('drops what a target names, and renumbers nothing', () => {
    // The gap is the point: 08-journees must be the same screen in every set,
    // so an omission reads as an omission rather than a reshuffle.
    const dropScreens = ['02-composition', '09-planning']
    const set = screensFor({ id: 'ipad', dropScreens })
    expect(set).toEqual(REQUIRED_SCREENS.filter((s: string) => !dropScreens.includes(s)))
    expect(set[set.length - 1]).toBe('10-entrainements')
  })

  it('measures a run against that target’s set, not the full one', () => {
    const set = screensFor({ id: 'ipad', dropScreens: ['02-composition', '09-planning'] })
    expect(missingRequiredScreens(set, set)).toEqual([])
    // …while the same capture is short two screens for a target that wants
    // them, which is what stops a tablet run from passing as a phone one.
    expect(missingRequiredScreens(set)).toEqual(['02-composition', '09-planning'])
  })

  it('gives every target today the same set (#634)', () => {
    for (const t of TARGETS) expect(screensFor(t)).toEqual(REQUIRED_SCREENS)
  })
})

describe('fileNameFor', () => {
  const iphone = { id: 'iphone', filePrefix: 'iphone_' }

  it('puts the place on the page in front of the screen’s own number', () => {
    expect(fileNameFor(iphone, '11-classements')).toBe('iphone_03_11-classements.png')
    expect(fileNameFor({ id: 'android', filePrefix: '' }, '01-accueil')).toBe('01_01-accueil.png')
  })

  it('sorts into the listing’s order, which is how deliver and supply list a set', () => {
    for (const t of TARGETS) {
      const names = screensFor(t).map((s: string) => fileNameFor(t, s))
      expect([...names].sort()).toEqual(names)
    }
  })

  it('leaves no hole in the places of a target that drops a screen', () => {
    expect(fileNameFor({ ...iphone, dropScreens: ['02-composition'] }, '11-classements'))
      .toBe('iphone_02_11-classements.png')
  })
})

describe('staleScreenshots', () => {
  const iphone = { id: 'iphone', filePrefix: 'iphone_' }
  const ipad = { id: 'ipad', filePrefix: 'ipad_' }
  const android = { id: 'android', filePrefix: '' }
  const set = (target: { filePrefix: string }) => REQUIRED_SCREENS.map((s: string) => fileNameFor(target, s))

  it('leaves a current set alone', () => {
    expect(staleScreenshots([...set(iphone), ...set(ipad)], iphone)).toEqual([])
    expect(staleScreenshots(set(android), android)).toEqual([])
  })

  it('names the screens that left the set, and every image from before places (#893)', () => {
    // What the folder held after the capture of 5 October.
    const before = ['01-accueil', '03-feuille', '05-equipe', '10-entrainements'].map((n) => `iphone_${n}.png`)
    expect(staleScreenshots([...before, ...set(iphone)], iphone)).toEqual(before)
  })

  it('names a screen filed under a place it no longer has', () => {
    expect(staleScreenshots(['iphone_08_11-classements.png', ...set(iphone)], iphone))
      .toEqual(['iphone_08_11-classements.png'])
  })

  it('never touches the other device’s files in a shared folder', () => {
    const folder = ['iphone_04-equipes.png', 'iphone_08_11-classements.png', '.DS_Store']
    expect(staleScreenshots(folder, ipad)).toEqual([])
    expect(staleScreenshots(folder, android)).toEqual([])
  })

  it('claims only what looks like a capture', () => {
    const folder = ['04-equipes.png', 'notes.txt', 'Capture.png', 'iphone_04-equipes.png']
    expect(staleScreenshots(folder, android)).toEqual(['04-equipes.png'])
  })
})

describe('uploadProblems', () => {
  type Target = { id: string; destDir: string; filePrefix: string }
  const target = (id: string): Target => TARGETS.find((t: Target) => t.id === id)
  const set = (id: string) => REQUIRED_SCREENS.map((s: string) => fileNameFor(target(id), s))
  const ios = [target('iphone'), target('ipad')]
  const android = [target('android')]

  it('accepts a whole set, and what Finder leaves beside it', () => {
    expect(uploadProblems([...set('iphone'), ...set('ipad'), '.DS_Store'], ios)).toEqual([])
    expect(uploadProblems(set('android'), android)).toEqual([])
  })

  it('accepts an empty folder: the listing keeps its images', () => {
    expect(uploadProblems([], ios)).toEqual([])
    expect(uploadProblems(['.DS_Store'], android)).toEqual([])
  })

  it('refuses the set of 5 October, which the lane used to let through', () => {
    const old = [
      '01-accueil', '02-composition', '03-feuille', '05-equipe',
      '07-joueur-profil', '08-journees', '09-planning', '10-entrainements',
    ]
    const onIos = uploadProblems(old.flatMap((n) => [`iphone_${n}.png`, `ipad_${n}.png`]), ios)
    expect(onIos.join(' ')).toContain('iphone_03_11-classements.png')
    expect(onIos.join(' ')).toContain('ipad_03-feuille.png')
    expect(uploadProblems(old.map((n) => `${n}.png`), android)).toHaveLength(2)
  })

  it('refuses one device out of two', () => {
    const problems = uploadProblems(set('iphone'), ios)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^ipad : il manque ipad_01_/)
  })

  it('refuses a set short of a single screen, and names it', () => {
    expect(uploadProblems(set('android').slice(0, -1), android))
      .toEqual(['android : il manque 08_10-entrainements.png.'])
  })

  it('refuses an image nobody captured: the upload takes every PNG', () => {
    expect(uploadProblems([...set('android'), 'Capture.png'], android))
      .toEqual(['Hors du jeu actuel : Capture.png.'])
  })
})

describe('the set the flow walks', () => {
  it('captures every required screen, and nothing that left the set', async () => {
    // The flow names the screens and the script decides which are required:
    // two lists of the same thing, held together here rather than by memory.
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const flow = readFileSync(path.join(__dirname, '../mobile/.maestro/screenshots/capture.yaml'), 'utf8')
    const shots = new Set([...flow.matchAll(/takeScreenshot:\s*(\S+)/g)].map((m) => m[1]))
    expect([...shots].sort()).toEqual([...REQUIRED_SCREENS].sort())
  })
})

describe('finding the JDK the Android build needs', () => {
  // With no JDK 17 in sight Gradle tries to DOWNLOAD one, and the foojay
  // resolver React Native pins at 0.5.0 dies on a field Gradle 9 removed. The
  // operator gets "NoSuchFieldError: … IBM_SEMERU", which names neither Java
  // nor a version. Hence a check that runs before the build, not after it.

  it('reads a modern JDK’s major version', () => {
    expect(javaMajorFromRelease('JAVA_VERSION="17.0.20.1"\nOS_ARCH="aarch64"')).toBe(17)
    expect(javaMajorFromRelease('JAVA_VERSION="21.0.12"')).toBe(21)
  })

  it('reads Java 8, which states itself as 1.8', () => {
    expect(javaMajorFromRelease('JAVA_VERSION="1.8.0_292"')).toBe(8)
  })

  it('says nothing rather than guessing', () => {
    expect(javaMajorFromRelease('')).toBeNull()
    expect(javaMajorFromRelease('OS_NAME="Darwin"')).toBeNull()
  })

  it('lists the installations gradle.properties names', () => {
    // Homebrew's openjdk@17 is keg-only: it lands nowhere Gradle looks by
    // itself, so this line is the whole reason the build can find it.
    const props = [
      '# a comment',
      'org.gradle.jvmargs=-Xmx2g',
      'org.gradle.java.installations.paths=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home, /other',
    ].join('\n')
    expect(gradleInstallationPaths(props)).toEqual([
      '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home',
      '/other',
    ])
  })

  it('is empty when nothing names one', () => {
    expect(gradleInstallationPaths('org.gradle.jvmargs=-Xmx2g')).toEqual([])
    expect(gradleInstallationPaths('')).toEqual([])
  })
})

describe('reading the review credentials out of .dev.vars', () => {
  // Not a new place to keep a secret — the one that already exists. The two
  // are Cloudflare Pages secrets, so `wrangler pages dev` reads them from this
  // very file, and it is gitignored.

  it('reads plain and quoted values', () => {
    expect(parseDevVars('REVIEW_LOGIN_EMAIL=a@b.fr\nREVIEW_LOGIN_CODE="123456"')).toEqual({
      REVIEW_LOGIN_EMAIL: 'a@b.fr',
      REVIEW_LOGIN_CODE: '123456',
    })
  })

  it('splits on the first = only, so a value may contain one', () => {
    expect(parseDevVars("K='x=y=z'")).toEqual({ K: 'x=y=z' })
  })

  it('skips comments and blank lines', () => {
    expect(parseDevVars('# secret\n\n  \nA=1')).toEqual({ A: '1' })
  })

  it('never expands anything', () => {
    // A value is what the file says. Interpolating would turn a literal into
    // something nobody wrote, in a file holding credentials.
    expect(parseDevVars('A=${B}')).toEqual({ A: '${B}' })
  })

  it('ignores a line that is not KEY=value', () => {
    expect(parseDevVars('not a variable\n=novalue\nBAD KEY=1')).toEqual({})
  })
})

describe('the Android build’s Gradle memory', () => {
  // KSP exhausts the 512m metaspace the generated file asks for, and the build
  // dies four minutes in on the single word "Metaspace" — nothing about a
  // limit, nothing to act on.

  it('replaces the line the template wrote', () => {
    const out = withGradleMemory(
      'android.useAndroidX=true\norg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m\nnewArch=true',
      '-Xmx6g -XX:MaxMetaspaceSize=2g',
    )
    expect(out).toContain('org.gradle.jvmargs=-Xmx6g -XX:MaxMetaspaceSize=2g')
    expect(out).not.toContain('512m')
    // The rest of the file is untouched — it carries the whole Expo config.
    expect(out).toContain('android.useAndroidX=true')
    expect(out).toContain('newArch=true')
  })

  it('appends when there is no line to replace', () => {
    expect(withGradleMemory('a=1', '-Xmx6g')).toBe('a=1\norg.gradle.jvmargs=-Xmx6g\n')
  })

  it('leaves exactly one such line', () => {
    const once = withGradleMemory('org.gradle.jvmargs=-Xmx1g', '-Xmx6g')
    const twice = withGradleMemory(once, '-Xmx6g')
    expect(twice).toBe(once)
    expect(twice.match(/org\.gradle\.jvmargs/g)).toHaveLength(1)
  })
})

describe('the app id the emulator installs', () => {
  // Read from app.json rather than repeated here: EAS owns the versionCode
  // (`appVersionSource: "remote"`), so a local prebuild produces versionCode 1
  // and Android refuses to install it over an EAS build —
  // INSTALL_FAILED_VERSION_DOWNGRADE. The old app has to come off by name
  // first, and a name written twice is a name that can disagree with itself.

  it('reads expo.android.package', () => {
    expect(androidPackage('{"expo":{"android":{"package":"fr.clubping.app"}}}')).toBe(
      'fr.clubping.app',
    )
  })

  it('refuses to guess when app.json does not say', () => {
    expect(() => androidPackage('{"expo":{}}')).toThrow('expo.android.package')
  })
})

describe('the orientation metadata a rotation leaves behind', () => {
  // `sips -r` rotates the pixels AND writes Orientation = 8 into an eXIf chunk
  // and into the XMP. A reader that honours either turns the image a second
  // time — so the file looked upright in one viewer and sideways in the next,
  // and App Store Connect showed the iPad screenshots on their side after they
  // had uploaded at exactly the right size.

  /** A PNG made of the chunks named, each with a plausible payload. */
  function png(chunks: Array<[string, Buffer]>): Buffer {
    const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]
    for (const [type, data] of chunks) {
      const head = Buffer.alloc(8)
      head.writeUInt32BE(data.length, 0)
      head.write(type, 4, 'latin1')
      parts.push(head, data, Buffer.alloc(4)) // CRC is copied, never recomputed
    }
    return Buffer.concat(parts)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(2752, 0)
  ihdr.writeUInt32BE(2064, 4)
  const xmp = Buffer.concat([Buffer.from('XML:com.adobe.xmp\0', 'latin1'), Buffer.from('<tiff:Orientation>8')])

  it('drops the eXIf chunk and the XMP packet', () => {
    const out = pngWithoutOrientationMetadata(png([
      ['IHDR', ihdr],
      ['eXIf', Buffer.from('MM\0*orientation', 'latin1')],
      ['iTXt', xmp],
      ['IDAT', Buffer.from('pixels')],
      ['IEND', Buffer.alloc(0)],
    ]))
    expect(out.includes(Buffer.from('eXIf', 'latin1'))).toBe(false)
    expect(out.includes(Buffer.from('XML:com.adobe.xmp', 'latin1'))).toBe(false)
  })

  it('keeps the image itself, and its dimensions', () => {
    const out = pngWithoutOrientationMetadata(png([
      ['IHDR', ihdr],
      ['eXIf', Buffer.from('MM\0*', 'latin1')],
      ['IDAT', Buffer.from('pixels')],
      ['IEND', Buffer.alloc(0)],
    ]))
    expect(pngDimensions(out)).toEqual({ width: 2752, height: 2064 })
    expect(out.includes(Buffer.from('pixels'))).toBe(true)
  })

  it('leaves an iTXt that is not the XMP packet alone', () => {
    const note = Buffer.concat([Buffer.from('Comment\0', 'latin1'), Buffer.from('gardé')])
    const out = pngWithoutOrientationMetadata(png([
      ['IHDR', ihdr], ['iTXt', note], ['IDAT', Buffer.from('p')], ['IEND', Buffer.alloc(0)],
    ]))
    expect(out.includes(Buffer.from('gardé'))).toBe(true)
  })

  it('is idempotent — a file with nothing to strip comes back unchanged', () => {
    const clean = png([['IHDR', ihdr], ['IDAT', Buffer.from('p')], ['IEND', Buffer.alloc(0)]])
    expect(pngWithoutOrientationMetadata(clean).equals(clean)).toBe(true)
  })

  it('refuses anything that is not a PNG', () => {
    expect(() => pngWithoutOrientationMetadata(Buffer.from('nope'))).toThrow('not a PNG')
  })
})

// ---------------------------------------------------------------------------
// The capture device's clock (#595)
//
// The failure this guards against is not a crash but a plausible set: an
// emulator eight days behind produced eight valid screenshots in which a
// journée already played led the carousel under a « Aujourd'hui » badge. The
// script judges PNG dimensions and cannot see that, and neither does a human
// skimming the images — nobody checks a phone's date by looking at one.
// ---------------------------------------------------------------------------

describe('clockComplaint', () => {
  const host = 1_789_000_000

  it('says nothing when the clocks agree', () => {
    expect(clockComplaint(host, host)).toBeNull()
  })

  it('tolerates the small drift of an emulator that has been sitting idle', () => {
    expect(clockComplaint(host - CLOCK_TOLERANCE_SECONDS + 1, host)).toBeNull()
    expect(clockComplaint(host + CLOCK_TOLERANCE_SECONDS - 1, host)).toBeNull()
  })

  it('complains just past the tolerance, in both directions', () => {
    expect(clockComplaint(host - CLOCK_TOLERANCE_SECONDS - 1, host)).toMatch(/en retard/)
    expect(clockComplaint(host + CLOCK_TOLERANCE_SECONDS + 1, host)).toMatch(/en avance/)
  })

  it('reports the real case in days — eight days behind, which shipped « Aujourd\'hui »', () => {
    const complaint = clockComplaint(host - 8 * 86_400, host)
    expect(complaint).toContain('8 jours')
    expect(complaint).toContain('en retard')
  })

  it('says a single day in the singular', () => {
    expect(clockComplaint(host - 86_400, host)).toContain('1 jour')
    expect(clockComplaint(host - 86_400, host)).not.toContain('1 jours')
  })

  it('falls back to minutes below a day, rather than rounding to « 0 jour »', () => {
    expect(clockComplaint(host - 3_600, host)).toContain('60 min')
  })

  it('names the only remedy that works on a Play Store image', () => {
    // `adb root` is refused there, so the clock cannot be set in place.
    expect(clockComplaint(host - 8 * 86_400, host)).toContain('-wipe-data')
  })

  it('treats an unreadable clock as a problem, not as agreement', () => {
    expect(clockComplaint(Number.NaN, host)).toMatch(/illisible/)
  })
})

// ---------------------------------------------------------------------------
// The emulator's network
//
// An emulator keeps the DNS servers it found at boot. Once the Mac changed
// network, it showed its Wi-Fi as connected and resolved nothing, and the run
// failed at login on « login-code-input not found » — a selector message for a
// network problem. The outputs below are what the emulator actually printed.
// ---------------------------------------------------------------------------

describe('connectivityComplaint', () => {
  it('says nothing when the host answered — even through an emulator’s garbled timings', () => {
    const out =
      'PING clubping.fr (104.21.44.83) 56(84) bytes of data.\n' +
      '64 bytes from 104.21.44.83: icmp_seq=0 ttl=255 time=6326840225019655 ms\n'
    expect(connectivityComplaint(out)).toBeNull()
  })

  it('names the DNS when the name does not resolve, and how to get out of it', () => {
    const problem = connectivityComplaint('ping: unknown host clubping.fr\n')
    expect(problem).toContain('ne résout pas clubping.fr')
    expect(problem).toContain('adb emu kill')
  })

  it('tells an unreachable host apart from an unresolved one', () => {
    const out =
      'PING clubping.fr (104.21.44.83) 56(84) bytes of data.\n\n' +
      '--- clubping.fr ping statistics ---\n2 packets transmitted, 0 received, 100% packet loss\n'
    const problem = connectivityComplaint(out)
    expect(problem).toContain('rien ne répond')
    expect(problem).not.toContain('ne résout pas')
  })

  it('treats no output at all as a failure, not a pass', () => {
    expect(connectivityComplaint('')).not.toBeNull()
    expect(connectivityComplaint(undefined)).not.toBeNull()
  })

  it('checks the host the review account signs in against', () => {
    expect(API_HOST).toBe('clubping.fr')
  })
})
