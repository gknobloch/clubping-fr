-- 0086 — an administrator runs their club for some of its federations (#877)
--
--   users.admin_federations          JSON array of federation ids; NULL = the whole club
--   club_invitees.federations        the same, for the person invited; NULL = the invitation's
--   club_first_steps.done_federations  whose administrators have put the steps away
--
-- A club in the FFTT and the AGR is one club, but whoever runs one side may
-- play in the other federation for somebody else. Everybody already an
-- administrator keeps their whole club: NULL is what they were.
--
-- `profiles` names its columns (0066), so it is written again with this one.
-- Additive: the worker still serving while this runs reads none of it (#410).

ALTER TABLE users ADD COLUMN admin_federations TEXT;
ALTER TABLE club_invitees ADD COLUMN federations TEXT;
ALTER TABLE club_first_steps ADD COLUMN done_federations TEXT;

DROP VIEW profiles;

CREATE VIEW profiles AS
  SELECT
    u.id,
    u.role,
    u.is_player,
    p.first_name,
    p.last_name,
    u.license_number,
    COALESCE(p.phone, '') AS phone,
    p.birth_date,
    p.birth_place,
    u.status,
    u.club_id,
    u.first_login_at,
    u.last_seen_at,
    u.notifications_enabled,
    u.last_client_version,
    u.notification_preferences,
    p.email,
    u.person_id,
    u.admin_federations
  FROM users u
  LEFT JOIN people p ON p.id = u.person_id;
