-- What a launch reads (#889): the rows of one club's members and halls, found
-- without reading everybody's. Each of these tables was keyed the other way
-- round (by phase, by season) or not at all.
CREATE INDEX IF NOT EXISTS idx_player_phase_points_player ON player_phase_points (player_id);
CREATE INDEX IF NOT EXISTS idx_player_season_categories_player ON player_season_categories (player_id);
CREATE INDEX IF NOT EXISTS idx_player_season_licences_player ON player_season_licences (player_id);
CREATE INDEX IF NOT EXISTS idx_club_addresses_club ON club_addresses (club_id);
CREATE INDEX IF NOT EXISTS idx_club_channels_club ON club_channels (club_id);
