import { describe, expect, it } from 'vitest'
import { saveFailureReasons, saveFailureTitle, saveLabel, saveRefusal } from './saveFailures'

describe('saveLabel', () => {
  it.each([
    ['/game-availabilities/set', 'disponibilité'],
    ['/training-availabilities/clear', 'disponibilité'],
    ['/game-selections/batch', 'composition'],
    ['/games/g1/score', 'score'],
    ['/games/g1', 'match'],
    ['/teams/t1', 'équipe'],
    ['/clubs/c1/member-groups/g1/members', 'groupe du club'],
    ['/clubs/c1/members/u1/member-groups', 'groupe du club'],
    ['/clubs/c1/competitions/x/group', 'groupe d’une compétition'],
    ['/clubs/c1/trainings/t1/sessions/2026-10-01', 'entraînement'],
    ['/clubs/c1/seasons/27/licences', 'licences de la saison'],
    ['/clubs/c1', 'club'],
    ['/something-new', 'modification'],
  ])('%s is a %s', (path, label) => expect(saveLabel(path)).toBe(label))
})

describe('saveRefusal', () => {
  it('offers to try again only where that could work', () => {
    for (const status of [null, 408, 429, 500, 503]) expect(saveRefusal(status).retryable).toBe(true)
    for (const status of [400, 401, 403, 404, 409]) expect(saveRefusal(status).retryable).toBe(false)
  })
  it('gives the API’s own sentence, and names what was imported meanwhile', () => {
    expect(saveRefusal(409, { error: 'x', message: 'Déjà pris.' }).reason).toBe('Déjà pris.')
    expect(saveRefusal(409, { error: 'score_imported' }).reason).toMatch(/résultat officiel/)
    expect(saveRefusal(409, { error: 'lineup_imported' }).reason).toMatch(/feuille de match/)
    expect(saveRefusal(403, { error: 'not_allowed' }).reason).toMatch(/pas le droit/)
  })
})

it('counts several failures, and says a shared reason once', () => {
  const f = (what: string, reason: string) => ({ what, reason })
  expect(saveFailureTitle([f('score', 'A.')])).toBe('Non enregistré : score')
  expect(saveFailureTitle([f('score', 'A.'), f('composition', 'A.')])).toBe('2 modifications non enregistrées')
  expect(saveFailureReasons([f('score', 'A.'), f('composition', 'A.'), f('match', 'B.')])).toBe('A. B.')
})
