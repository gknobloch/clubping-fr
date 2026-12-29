-- 0089 — indexes for the lookups the API makes all day (#880)
--
-- These tables had their primary key and nothing else, so « the teams of this
-- poule » or « the matches of this journée » read the whole table, and D1
-- bills every row read. An import asks once per journée.
--
-- Additive only: the worker serving while this runs gives the same answers,
-- for fewer rows. A later rebuild of one of these tables drops its indexes
-- with it — recreate them there.

CREATE INDEX IF NOT EXISTS idx_teams_group ON teams (group_id);
CREATE INDEX IF NOT EXISTS idx_teams_club ON teams (club_id);
CREATE INDEX IF NOT EXISTS idx_teams_phase ON teams (phase_id);
CREATE INDEX IF NOT EXISTS idx_games_match_day ON games (match_day_id);
CREATE INDEX IF NOT EXISTS idx_games_home_team ON games (home_team_id);
CREATE INDEX IF NOT EXISTS idx_games_away_team ON games (away_team_id);
CREATE INDEX IF NOT EXISTS idx_match_days_group ON match_days (group_id);
CREATE INDEX IF NOT EXISTS idx_groups_division ON groups (division_id);
CREATE INDEX IF NOT EXISTS idx_divisions_phase ON divisions (phase_id);
CREATE INDEX IF NOT EXISTS idx_users_club ON users (club_id);
