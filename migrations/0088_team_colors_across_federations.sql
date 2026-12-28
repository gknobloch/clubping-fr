-- #852 — a club's team N wears one colour, whichever federation it plays in.
--
-- 0085 did it across phases, within a federation. New teams already follow the
-- number across championships (`newTeamColor`); this brings what is stored in
-- line, within a season, the FFTT's colour being the one kept.
--
-- A team without a colour is left alone: it is an opponent some other club's
-- calendar brought in, and having none is how its own club's import knows it
-- still has to be set up.
--
-- Data only, one deploy.

-- The shortest id first: of two teams of one number, the other championship's
-- is the suffixed one (#855), so the senior team decides.
UPDATE teams SET color = COALESCE((
  SELECT o.color
    FROM teams o
    JOIN phases op ON op.id = o.phase_id AND op.federation_id = 'fftt'
    JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id
   WHERE o.club_id = teams.club_id AND o.number = teams.number AND COALESCE(o.color, '') <> ''
   ORDER BY op.name, length(o.id), o.id LIMIT 1), color)
 WHERE COALESCE(color, '') <> ''
   AND phase_id IN (SELECT id FROM phases WHERE federation_id <> 'fftt');

-- A number the FFTT does not have may already wear the colour another one has
-- just taken. It gets its usual colour (TEAM_COLORS), else the first one no
-- other number of the club wears this season. Ranked by a min() and not an
-- ORDER BY: wrangler's local SQLite refuses the updated row in a subquery's one.
WITH palette(n, color) AS (VALUES
  (1, '#e23b3b'), (2, '#2563eb'), (3, '#15803d'), (4, '#7c3aed'), (5, '#c2410c'), (6, '#0e7490'),
  (7, '#be185d'), (8, '#1e3a8a'), (9, '#4d7c0f'), (10, '#92400e'), (11, '#0f766e'), (12, '#475569'))
UPDATE teams SET color = COALESCE((
  SELECT substr(min(CASE WHEN c.n = teams.number THEN '00' ELSE printf('%02d', c.n) END || c.color), 3) FROM palette c
   WHERE NOT EXISTS (
     SELECT 1 FROM teams o
       JOIN phases op ON op.id = o.phase_id
       JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id
      WHERE o.club_id = teams.club_id AND o.number <> teams.number AND lower(o.color) = c.color)), color)
 WHERE COALESCE(color, '') <> ''
   AND phase_id IN (SELECT id FROM phases WHERE federation_id <> 'fftt')
   AND NOT EXISTS (
     SELECT 1 FROM teams o
       JOIN phases op ON op.id = o.phase_id AND op.federation_id = 'fftt'
       JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id
      WHERE o.club_id = teams.club_id AND o.number = teams.number AND COALESCE(o.color, '') <> '')
   AND EXISTS (
     SELECT 1 FROM teams o
       JOIN phases op ON op.id = o.phase_id AND op.federation_id = 'fftt'
       JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id
      WHERE o.club_id = teams.club_id AND o.number <> teams.number AND lower(o.color) = lower(teams.color));
