-- #866 — what came from the federation, as opposed to typed by hand.
--
--   games.score_imported      1 once the result is the FFTT's or the AGR's
--   game_selections.imported  1 once the line-up is the published match sheet's
--
-- An imported result or line-up is no longer changed by hand; only another
-- import replaces it. Everything already stored counts as typed (0): nothing
-- says where it came from, and the next import marks what it confirms.
--
-- Additive, one deploy: nothing that runs today names the columns.
ALTER TABLE games ADD COLUMN score_imported INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_selections ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
