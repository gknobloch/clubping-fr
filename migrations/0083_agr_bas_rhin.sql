-- 0083 — Forfeits; a division's sector and format (#858)
--
--   games.forfeit          'home' | 'away': the side that forfeited, or lost by
--                          penalty. Its score is 0 and the other side's is the
--                          whole match, as the federation counts it; what the
--                          score alone cannot say is that a forfeit gives no
--                          point, where a defeat gives one. NULL: played.
--   divisions.sector       the AGR's sector, as its site codes it. The Bas-Rhin
--                          plays four « Division 1 », one per sector, each with
--                          its poules A, B… NULL: not known, or no sector.
--   divisions.score_total  the parties a match is played in, where the number of
--                          players does not say it: four a side play 14 — but 18
--                          in Haguenau - Wissembourg's Promotion Honneur.
--                          NULL: what the players per match give (#801).
--
-- Purely additive (#410).

ALTER TABLE games ADD COLUMN forfeit TEXT;
ALTER TABLE divisions ADD COLUMN sector TEXT;
ALTER TABLE divisions ADD COLUMN score_total INTEGER;
