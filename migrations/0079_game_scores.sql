-- #793 — the result of a match, as its two sides' points (7–7, 4–10).
--
--   games.home_score  points of the receiving team
--   games.away_score  points of the visitors
--
-- Both NULL until somebody enters the result, and written together: one
-- without the other means nothing. Entered by a captain or a club admin of
-- either side (POST /games/:id/score, `mayManageTeam` on the fixture), so one
-- row is the result both clubs see.
--
-- Additive, one deploy: nothing that runs today names the columns.
ALTER TABLE games ADD COLUMN home_score INTEGER;
ALTER TABLE games ADD COLUMN away_score INTEGER;
