-- #887 — errors the site, the app and the API ran into, so that somebody hears
-- of them.
--
-- One row per ERROR, not per occurrence: the same words on the same screen of
-- the same platform (errorKey, src/lib/errorReports.ts), counted. It is what
-- keeps a broken screen to one e-mail a day instead of one per member.
--
-- Nothing here says who: no member, no club, no address. Rows not seen for 90
-- days go as new ones arrive (functions/api/errorReports.ts).
--
-- Additive, one deploy: nothing that runs today names the table.
CREATE TABLE IF NOT EXISTS error_reports (
  key            TEXT PRIMARY KEY,
  platform       TEXT NOT NULL,
  source         TEXT NOT NULL,
  screen         TEXT NOT NULL,
  message        TEXT NOT NULL,
  stack          TEXT,
  version        TEXT,
  device         TEXT,
  first_seen_at  INTEGER NOT NULL,
  last_seen_at   INTEGER NOT NULL,
  seen_count     INTEGER NOT NULL DEFAULT 1,
  emailed_at     INTEGER
);

-- The daily caps count by these, on every report (#880).
CREATE INDEX IF NOT EXISTS idx_error_reports_first_seen ON error_reports(first_seen_at);
CREATE INDEX IF NOT EXISTS idx_error_reports_last_seen ON error_reports(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_error_reports_emailed ON error_reports(emailed_at);
