-- 0084 — an invitation is for people, each with their own link (#852)
--
--   club_invitees  one person of an invitation: an address, a name, a link
--
-- 0081 gave an invitation one link and a list of addresses. The first to
-- accept closed it for the others, and the page had to ask everyone who they
-- were. A link is now one person's: it knows their address and their name,
-- and proves with a code sent there that they are the one who opened it.
--
-- So what was per link leaves `club_invitations`: the digest of the link, the
-- codes, when it was e-mailed, who accepted. The table is rebuilt because
-- SQLite cannot drop a UNIQUE column. Nothing references it, so the trap of
-- 0036 and 0059 — a cascade emptying another table — is not there; and 0081 to
-- 0083 have never been deployed to production, so no code there reads the old
-- shape (#410).
--
-- `code_attempts` is NOT NULL on purpose and beyond habit, as `status` is:
-- accepting sets it to NULL for a person who already has, which aborts the
-- whole batch.

ALTER TABLE club_invitations RENAME TO club_invitations_pre_0084;

CREATE TABLE club_invitations (
  id                TEXT PRIMARY KEY NOT NULL,
  club_id           TEXT,
  club_name         TEXT NOT NULL,
  fftt_number       TEXT NOT NULL DEFAULT '',
  agr_number        TEXT NOT NULL DEFAULT '',
  agr_name          TEXT NOT NULL DEFAULT '',
  organization_id   TEXT NOT NULL DEFAULT '',
  venue             TEXT NOT NULL DEFAULT '{}',
  -- sent | opened | accepted (by one of them at least) | declined | revoked
  status            TEXT NOT NULL DEFAULT 'sent',
  created_at        INTEGER NOT NULL,
  created_by        TEXT,
  expires_at        INTEGER NOT NULL,
  opened_at         INTEGER,
  decided_at        INTEGER,
  declined_email    TEXT,
  decline_reason    TEXT
);

INSERT INTO club_invitations (id, club_id, club_name, fftt_number, agr_number, agr_name, organization_id, venue,
  status, created_at, created_by, expires_at, opened_at, decided_at, declined_email, decline_reason)
SELECT id, club_id, club_name, fftt_number, agr_number, agr_name, organization_id, venue,
  status, created_at, created_by, expires_at, opened_at, decided_at, declined_email, decline_reason
FROM club_invitations_pre_0084;

CREATE TABLE club_invitees (
  id               TEXT PRIMARY KEY NOT NULL,
  invitation_id    TEXT NOT NULL REFERENCES club_invitations(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL DEFAULT 0,
  email            TEXT NOT NULL,
  first_name       TEXT NOT NULL DEFAULT '',
  last_name        TEXT NOT NULL DEFAULT '',
  token_hash       TEXT NOT NULL UNIQUE,
  emailed_at       INTEGER,
  accepted_at      INTEGER,
  user_id          TEXT,
  -- Proving the address: how many codes went out, and the current one.
  codes_sent       INTEGER NOT NULL DEFAULT 0,
  code_hash        TEXT,
  code_expires_at  INTEGER,
  code_attempts    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_club_invitees_invitation ON club_invitees(invitation_id);

-- The link already given stays the first address's; the others need a new one.
INSERT INTO club_invitees (id, invitation_id, position, email, token_hash, emailed_at, accepted_at, user_id)
SELECT p.id || '-' || (e.key + 1), p.id, e.key, e.value,
  CASE WHEN e.key = 0 THEN p.token_hash ELSE lower(hex(randomblob(32))) END,
  p.emailed_at,
  CASE WHEN p.status = 'accepted' THEN p.decided_at END,
  CASE WHEN p.status = 'accepted' AND e.key = 0 THEN p.accepted_user_id END
FROM club_invitations_pre_0084 p, json_each(p.emails) e;

DROP TABLE club_invitations_pre_0084;
