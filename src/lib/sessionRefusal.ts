/**
 * Did the server refuse this session, or could it simply not answer? (#872)
 *
 * The one question behind « should this member be signed out? », shared by the
 * web and the app, and asked of a failed request (an ApiError, which carries
 * the status) or of a Response. Only a refusal may cost the member their
 * session: signing back in takes a code by e-mail, so a wrong yes locks them
 * out for as long as whatever failed keeps failing.
 *
 * 401 and nothing else:
 * - it is the only refusal the API has for a session — the guard and
 *   `/auth/me` both answer it for an unknown, expired or revoked token;
 * - a 403 is the API saying « not allowed to do this » to a session it has just
 *   accepted, or a firewall in front of it that never read the session;
 * - a 5xx or a 429 says the server is in trouble, not that the session is over
 *   — a database past its daily quota answers every request that way;
 * - no status at all is `fetch` rejecting with a bare TypeError: no network
 *   (#387, #513).
 */
export function isSessionRefused(failure: unknown): boolean {
  return (failure as { status?: unknown } | null | undefined)?.status === 401
}
