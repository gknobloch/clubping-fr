-- #853 — which FFTT contest a competition is, season by season.
--
-- FFTT closed its GraphQL API. The public endpoints that remain list a
-- contest as `{id, name}`: the `identifier` ("1" for the men's team
-- championship) that `findCompetitionForContest` keyed on since #482 is gone.
-- The id is exact — the same in every organisation — but fresh every season
-- (18368 in 2026/2027, 15954 the year before), so it cannot be a key of the
-- competition itself: every August would mint a new one and orphan its
-- categories and its clubs' groups.
--
-- So the id is recorded per season. Within a season a contest is found on it,
-- exactly, whatever FFTT calls it; in a season not seen yet it is found on its
-- FFTT name (`competitions.fftt_contest_name`), and its id for that season is
-- written here on import.
--
-- Additive, one deploy: nothing that runs today names the table.
-- `fftt_contest_identifier` stays, read by nothing new and written by nothing
-- any more — what the old rows hold is still true of them.
CREATE TABLE competition_fftt_contests (
  competition_id TEXT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL,
  contest_id TEXT NOT NULL,
  PRIMARY KEY (competition_id, season_id)
);

-- One competition per contest in a season: an id names one championship.
CREATE UNIQUE INDEX competition_fftt_contests_contest
  ON competition_fftt_contests (season_id, contest_id);
