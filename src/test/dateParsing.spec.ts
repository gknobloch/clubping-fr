import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// `new Date('2027-04-10Z')` is a date in Chrome and "Invalid Date" in WebKit,
// so in every browser of an iPhone or an iPad: the journées matrix printed
// "Invalid Date" over every match there. Tests run on V8 and cannot see it,
// so the sources are read instead. A civil date is parsed as `T12:00:00`.
const DATE_THEN_Z = /new Date\(\s*(?:[^()'"`]+\+\s*(['"`])Z\1|`\$\{[^}]*\}Z`)\s*\)/

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules' || e.name === '__tests__') return []
    const path = join(dir, e.name)
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !/\.(spec|test)\./.test(e.name) ? [path] : []
  })
}

describe('dates parsed the way WebKit reads them', () => {
  it('knows the form it forbids', () => {
    expect(DATE_THEN_Z.test("new Date(md.date + 'Z')")).toBe(true)
    expect(DATE_THEN_Z.test('new Date(`${iso}Z`)')).toBe(true)
    expect(DATE_THEN_Z.test('new Date(`${iso}T00:00:00Z`)')).toBe(false)
    expect(DATE_THEN_Z.test("new Date(iso + 'T12:00:00')")).toBe(false)
  })

  it('never glues a bare Z to a date', () => {
    const files = ['src', 'functions', 'mobile/app', 'mobile/components', 'mobile/contexts', 'mobile/utils']
      .flatMap((d) => sources(resolve(process.cwd(), d)))
    expect(files.length).toBeGreaterThan(100)
    expect(files.filter((f) => DATE_THEN_Z.test(readFileSync(f, 'utf8')))).toEqual([])
  })
})
