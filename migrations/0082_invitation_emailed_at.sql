-- 0082 — when an invitation was sent by the app (#852)
--
-- A link may leave from the general admin's own mailbox, which nothing here
-- can know, or by an e-mail the app sends for them. NULL: not by the app, or
-- not since the link was last renewed.
--
-- Purely additive (#410).

ALTER TABLE club_invitations ADD COLUMN emailed_at INTEGER;
