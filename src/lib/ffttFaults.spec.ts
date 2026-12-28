import { describe, expect, it, vi } from 'vitest'
import { FFTT_POULE_25, FFTT_POULE_36, type FfttPoule } from './__fixtures__/ffttPoules'
import { faultySideCame, parseFfttFaultCounts, settleFfttFaults } from './ffttFaults'
import { parseDafunkerResultFixtures } from './ffttResults'
import { poolStandings } from './poolStandings'

const feed = (p: FfttPoule) => `<liste>${p.games.map(([round, home, away, a, b], i) =>
  `<tour><libelle>Poule 1 - tour n°${round} du 20/09/2026</libelle><scorea>${a}</scorea><scoreb>${b}</scoreb>` +
  `<lien><![CDATA[renc_id=${i + 1}&res_1=${a}&res_2=${b}&equip_1=T+${home}&equip_2=T+${away}&equip_id1=${home}&equip_id2=${away}]]></lien></tour>`).join('')}</liste>`

const ranking = (p: FfttPoule) => `<liste>${p.standings.map(([id, pts, , , , pf]) =>
  `<classement><idequipe>${id}</idequipe><pts>${pts}</pts><pf>${pf}</pf></classement>`).join('')}</liste>`

/** A 10–0 sheet, its loser printed as A or B, with or without players. */
const sheet = (loser: 'a' | 'b', came: boolean, blank = false) => {
  const none = blank ? '' : '0'
  const players = (side: 'a' | 'b') => (side === loser && !came ? '' : `JOUEUR ${side}`)
  return `<liste><resultat><equa>X</equa><equb>Y</equb><resa>${loser === 'a' ? none : 10}</resa><resb>${loser === 'b' ? none : 10}</resb></resultat>` +
    `<joueur><xja>${players('a')}</xja><xjb>${players('b')}</xjb></joueur><partie/></liste>`
}

const settle = async (p: FfttPoule, sheets: (rencId: string) => string | null, standings: string | null = ranking(p)) => {
  const fetchText = vi.fn(async (url: string) =>
    url.includes('action=classement') ? standings : sheets(new URL(url).searchParams.get('renc_id')!))
  const fixtures = await settleFfttFaults(parseDafunkerResultFixtures(feed(p)), { divisionId: '234612', cxPoule: '1' }, fetchText)
  const games = fixtures.map((f) => ({
    id: f.rencId, matchDayId: 'md', homeTeamId: f.home.teamId, awayTeamId: f.away.teamId,
    ...(f.score ? { homeScore: f.score.home, awayScore: f.score.away, forfeit: f.score.forfeit, penalty: f.score.penalty } : {}),
  }))
  const { rows } = poolStandings('p', {
    groups: [{ id: 'p', teamIds: p.standings.map(([id]) => id) }],
    matchDays: [{ id: 'md', groupId: 'p', date: '2026-09-20' }], games,
  }, '2026-12-28')
  return { fixtures, rows, fetchText }
}

const table = (rows: Awaited<ReturnType<typeof settle>>['rows']) =>
  rows.map((r) => [r.teamId, r.points, r.won, r.drawn, r.lost, r.penalties + r.forfeits, r.partiesFor, r.partiesAgainst])

describe('FFTT forfeits and penalties', () => {
  // The CTS's J4 is written 10–0 like a defeat; two others it lost 10–0 were played.
  const forfeited = String(FFTT_POULE_36.games.findIndex(([round, , away]) => round === 4 && away === '10481') + 1)

  it('finds the forfeit among the 10–0, and gives the FFTT’s own standings (poule 36)', async () => {
    const { fixtures, rows, fetchText } = await settle(FFTT_POULE_36, (id) => sheet('b', id !== forfeited))
    expect(fixtures.filter((f) => f.score?.forfeit).map((f) => [f.rencId, f.score]))
      .toEqual([[forfeited, { home: 10, away: 0, forfeit: 'away' }]])
    expect(table(rows)).toEqual(FFTT_POULE_36.standings)
    expect(rows.find((r) => r.teamId === '10481')).toMatchObject({ points: 12, lost: 3, forfeits: 1, penalties: 0 })
    // The standings, and the sheets of that one team's 10–0 defeats.
    expect(fetchText).toHaveBeenCalledTimes(1 + 3)
  })

  it('takes a match of nine parties as published', () => {
    const scores = parseDafunkerResultFixtures(feed(FFTT_POULE_36)).map((f) => f.score)
    expect(scores).toContainEqual({ home: 6, away: 3 })
  })

  it('reads a blank score whose side played as a penalty (poule 25)', async () => {
    // The sheet prints the receiving side second: told by its score, not its place.
    const { fixtures, rows, fetchText } = await settle(FFTT_POULE_25, () => sheet('b', true, true))
    expect(fixtures.filter((f) => f.score?.forfeit).map((f) => f.score))
      .toEqual([{ home: 0, away: 10, forfeit: 'home', penalty: true }])
    expect(table(rows)).toEqual(FFTT_POULE_25.standings)
    expect(rows.find((r) => r.teamId === '46638')).toMatchObject({ points: 8, lost: 5, penalties: 1, forfeits: 0 })
    // Its blank explains its one fault: none of its 10–0 is looked at.
    expect(fetchText).toHaveBeenCalledTimes(1 + 1)
  })

  it('a blank score with nobody on the sheet, or no sheet, is a forfeit', async () => {
    for (const answer of [sheet('a', false, true), null]) {
      const { fixtures } = await settle(FFTT_POULE_25, () => answer)
      expect(fixtures.filter((f) => f.score?.forfeit).map((f) => f.score)).toEqual([{ home: 0, away: 10, forfeit: 'home' }])
    }
  })

  it('leaves out a 10–0 that may be a forfeit when its sheet cannot be read', async () => {
    const { fixtures } = await settle(FFTT_POULE_36, () => null)
    expect(fixtures.filter((f) => !f.score)).toHaveLength(3)
  })

  it('takes every 10–0 as played when the standings do not answer', async () => {
    const { fixtures } = await settle(FFTT_POULE_36, () => null, null)
    expect(fixtures.every((f) => f.score && !f.score.forfeit)).toBe(true)
  })

  it('asks nothing more of a poule without a 10–0', async () => {
    const { fetchText } = await settle({ ...FFTT_POULE_36, games: FFTT_POULE_36.games.filter(([, , , a, b]) => a !== '0' && b !== '0') }, () => null)
    expect(fetchText).not.toHaveBeenCalled()
  })

  it('reads the parts it needs', () => {
    expect(parseFfttFaultCounts(ranking(FFTT_POULE_25))).toEqual(new Map([['46638', 1]]))
    expect(faultySideCame(sheet('a', true))).toBe(true)
    expect(faultySideCame(sheet('a', false))).toBe(false)
    expect(faultySideCame('<liste/>')).toBeUndefined()
  })
})
