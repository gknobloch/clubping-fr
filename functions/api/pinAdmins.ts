/**
 * Those who run the whole of this club run it for these federations only
 * (#877): the ones it had, when it is about to join another one that somebody
 * else runs.
 */
export const pinAdminsTo = (db: D1Database, clubId: string, federations: readonly string[]) =>
  db.prepare("UPDATE users SET admin_federations = ? WHERE club_id = ? AND role = 'club_admin' AND admin_federations IS NULL")
    .bind(JSON.stringify(federations), clubId)
