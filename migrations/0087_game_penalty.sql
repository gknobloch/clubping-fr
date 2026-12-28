-- 0087 — A match lost by penalty is not a forfeit (#858)
--
--   games.penalty   1 when `forfeit` names a side that lost by penalty: it
--                   played, and the federation gave the match to the other. The
--                   AGR publishes « P - 14 » and « F - 14 »; both count the
--                   same — no point for that side —, but calling one the other
--                   tells a club something untrue. 0: a forfeit, or none.
--
-- `forfeit` still names the side either way, so an app that does not know this
-- column counts and shows the result as it did. Purely additive (#410).

ALTER TABLE games ADD COLUMN penalty INTEGER NOT NULL DEFAULT 0;
