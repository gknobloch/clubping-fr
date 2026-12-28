-- #852 — a club's team N wears one colour, whichever phase it plays in.
--
-- An import gave a new phase's teams the first colours free in that phase: a
-- team 1 red in phase 1 came out blue in phase 2. New teams now follow the
-- same team of another phase (`newTeamColor`); this brings what is stored in
-- line, within a season and a championship (#855 — a youth team 1 is not the
-- senior one).
--
-- Data only, one deploy.

-- A team nobody gave a colour takes the one the same team has elsewhere.
UPDATE teams SET color = (
  SELECT o.color
    FROM teams o
    JOIN phases op ON op.id = o.phase_id
    JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id
      AND COALESCE(p.federation_id, 'fftt') = COALESCE(op.federation_id, 'fftt')
    LEFT JOIN groups og ON og.id = o.group_id LEFT JOIN divisions od ON od.id = og.division_id
    LEFT JOIN groups g ON g.id = teams.group_id LEFT JOIN divisions d ON d.id = g.division_id
   WHERE o.club_id = teams.club_id AND o.number = teams.number AND o.phase_id <> teams.phase_id
     AND COALESCE(o.color, '') <> ''
     AND (od.competition_id IS NULL OR d.competition_id IS NULL OR od.competition_id = d.competition_id)
   ORDER BY op.name, o.id LIMIT 1)
 WHERE COALESCE(color, '') = '';

-- And a later phase's team wears what it wore in the first one.
UPDATE teams SET color = COALESCE((
  SELECT o.color
    FROM teams o
    JOIN phases op ON op.id = o.phase_id
    JOIN phases p ON p.id = teams.phase_id AND p.season_id = op.season_id AND op.name < p.name
      AND COALESCE(p.federation_id, 'fftt') = COALESCE(op.federation_id, 'fftt')
    LEFT JOIN groups og ON og.id = o.group_id LEFT JOIN divisions od ON od.id = og.division_id
    LEFT JOIN groups g ON g.id = teams.group_id LEFT JOIN divisions d ON d.id = g.division_id
   WHERE o.club_id = teams.club_id AND o.number = teams.number
     AND COALESCE(o.color, '') <> ''
     AND (od.competition_id IS NULL OR d.competition_id IS NULL OR od.competition_id = d.competition_id)
   ORDER BY op.name, o.id LIMIT 1), color)
 WHERE COALESCE(color, '') <> '';
