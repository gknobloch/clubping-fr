-- 0081 — inviting a club by a link, and its first steps (#852)
--
--   club_invitations  one invitation: a club, the addresses it went to, a link
--   club_first_steps  a club that came in by one, until it is up and running
--
-- An invitation names the club the way the federations do — an FFTT number, an
-- AGR number, or both — because the club may not exist here yet. `club_id` is
-- filled when the general admin recognised it in review, and when the
-- invitation is accepted. Not a foreign key, for the reason 0042 gave: the
-- record outlives the club.
--
-- `token_hash` and `code_hash` are digests, like the sessions': reading the
-- table opens no link. `status` is NOT NULL on purpose and beyond habit: the
-- acceptance sets it to NULL when the invitation is no longer open, which
-- aborts the whole batch — two clicks landing together cannot both create.
--
-- Refused, the row keeps the club, the reason and the date, and loses the
-- addresses (GDPR): that the club said no is what must be remembered.
--
-- Purely additive (#410).

CREATE TABLE club_invitations (
  id                TEXT PRIMARY KEY NOT NULL,
  token_hash        TEXT NOT NULL UNIQUE,
  club_id           TEXT,
  club_name         TEXT NOT NULL,
  fftt_number       TEXT NOT NULL DEFAULT '',
  agr_number        TEXT NOT NULL DEFAULT '',
  agr_name          TEXT NOT NULL DEFAULT '',
  organization_id   TEXT NOT NULL DEFAULT '',
  emails            TEXT NOT NULL DEFAULT '[]',
  venue             TEXT NOT NULL DEFAULT '{}',
  status            TEXT NOT NULL DEFAULT 'sent',  -- sent | opened | accepted | declined | revoked
  created_at        INTEGER NOT NULL,
  created_by        TEXT,
  expires_at        INTEGER NOT NULL,
  opened_at         INTEGER,
  decided_at        INTEGER,
  accepted_user_id  TEXT,
  declined_email    TEXT,
  decline_reason    TEXT,
  -- Proving the address: how many wrong ones were typed, how many codes went
  -- out, and the current code with its own count. All per link.
  address_attempts  INTEGER NOT NULL DEFAULT 0,
  codes_sent        INTEGER NOT NULL DEFAULT 0,
  code_hash         TEXT,
  code_expires_at   INTEGER,
  code_attempts     INTEGER NOT NULL DEFAULT 0
);

-- Its own table rather than columns on `clubs`: a club with no row has no
-- first steps, which is every club that was here before.
CREATE TABLE club_first_steps (
  club_id     TEXT PRIMARY KEY NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  started_at  INTEGER NOT NULL,
  checked_at  INTEGER,  -- « Vérifier la fiche du club »: only a person can say
  shared_at   INTEGER,  -- « Partager l'app »
  done_at     INTEGER   -- all of it: kept, so a new season does not reopen them
);
