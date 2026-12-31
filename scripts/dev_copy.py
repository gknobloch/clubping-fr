"""What the preview database takes from production, column by column (#909).

A preview is production as it is — clubs, names, licences, halls, teams,
results — so that imports and merges behave there as they will for real. What
stays behind is what reaches a person: addresses, telephones, group links,
sessions, tokens.

EVERY column of every table is named here. One that is not stops the refresh
before the dev database is touched, and fails dev-copy.test.ts in the pull
request that adds it: a new column holding an e-mail must not wait for somebody
to remember this file.
"""
import re

# No row is copied.
EMPTY = object()


def copy(columns, **replaced):
    """The columns taken as they are, and an SQL expression for each that is not."""
    return dict.fromkeys(columns.split()) | replaced


# Reserved by RFC 2606: never resolves, so nothing sent from a preview reaches
# anybody. Random rather than numbered: whoever could guess an address could ask
# for a sign-in code. Having none stays having none (#655).
EMAIL = (
    "CASE WHEN trim(coalesce(email, '')) = '' THEN NULL"
    " ELSE 'membre-' || lower(hex(randomblob(6))) || '@example.invalid' END"
)
# 06 39 98 xx xx is kept for fiction by the ARCEP: a tap on it rings nobody.
PHONE = (
    "CASE WHEN trim(coalesce(phone, '')) = '' THEN phone"
    " ELSE '063998' || printf('%04d', rowid % 10000) END"
)
# A website or a Facebook page is public; the rest lets somebody in.
PUBLIC_CHANNEL = "type IN ('website', 'facebook') AND scrub(link) = link"

POLICY = {
    # --- Taken as it is ----------------------------------------------------
    "clubs": copy("id affiliation_number display_name is_archived"),
    "club_addresses": copy("id club_id label street postal_code city is_default"),
    "club_competition_groups": copy("club_id competition_id group_id"),
    "club_federations": copy("club_id federation_id affiliation_number name organization_id"),
    "club_first_steps": copy("club_id started_at checked_at shared_at done_at done_federations"),
    "competition_fftt_contests": copy("competition_id season_id contest_id"),
    "competitions": copy(
        "id display_name categories sort_order is_archived fftt_contest_identifier fftt_contest_name federation_id"
    ),
    "d1_migrations": copy("id name applied_at"),
    "divisions": copy(
        "id phase_id display_name rank players_per_game is_archived parent_id identifier competition_id"
        " categories second_phase organization_id sector score_total"
    ),
    "federation_licences": copy("user_id federation_id number"),
    "federations": copy("id display_name short_name is_imported sort_order"),
    "game_availabilities": copy("game_id player_id status overridden_by"),
    "game_selections": copy("game_id team_id player_ids imported sheet_side"),
    "games": copy(
        "id match_day_id home_team_id away_team_id time date game_id source home_score away_score"
        " score_imported forfeit penalty"
    ),
    "match_days": copy("id group_id number date"),
    "member_group_members": copy("group_id user_id"),
    "member_groups": copy("id club_id display_name"),
    "organizations": copy("id type identifier name updated_at federation_id"),
    "person_delegates": copy("person_id delegate_id created_at"),
    "phases": copy("id season_id name display_name status federation_id"),
    "player_phase_points": copy("phase_id player_id points"),
    "player_season_categories": copy("season_id player_id category"),
    "player_season_licences": copy("season_id player_id"),
    "schema_guards": copy("name applied_at"),
    "seasons": copy("id display_name status"),
    "store_releases": copy("platform version checked_at"),
    "training_availabilities": copy("training_id date player_id status"),
    # --- Taken without what reaches a person ---------------------------------
    "people": copy("id first_name last_name", email=EMAIL, phone=PHONE, birth_date="NULL", birth_place="NULL"),
    # When somebody last opened the app is theirs, not the federation's (#406).
    "users": copy(
        "id role is_player license_number status club_id notifications_enabled notification_preferences"
        " person_id admin_federations",
        email_pre_0060="NULL", first_login_at="NULL", last_seen_at="NULL", last_client_version="NULL",
    ),
    "teams": copy(
        "id club_id phase_id number group_id game_location_id default_day default_time captain_id player_ids"
        " color is_archived team_id",
        whatsapp_link="NULL",
    ),
    "club_channels": copy(
        "id club_id type sort_order",
        link=f"CASE WHEN {PUBLIC_CHANNEL} THEN link ELSE 'https://example.invalid/' || type || '/' || rowid END",
        display_name="scrub(display_name)",
    ),
    # The federation's own note, published with the calendar (#647).
    "groups": copy("id division_id number team_ids is_archived group_id", note="scrub(note)"),
    # A club's own words, which may say why somebody is away.
    "training_sessions": copy("training_id date cancelled", note="NULL"),
    "trainings": copy(
        "id club_id kind display_name weekday start_time end_time address_id member_group_ids valid_from"
        " valid_until manager_ids",
        notes="NULL",
        # The key of a public link: production's would open production's calendar.
        calendar_token="CASE WHEN calendar_token IS NULL THEN NULL ELSE lower(hex(randomblob(16))) END",
    ),
    # --- Left behind -------------------------------------------------------
    # Ways in.
    "sessions": EMPTY,
    "auth_otp": EMPTY,
    "auth_identities": EMPTY,
    # A device's token lets a preview write on somebody's lock screen (#495),
    # and the ledger would mark every reminder as already sent.
    "push_tokens": EMPTY,
    "push_receipts": EMPTY,
    "notifications_sent": EMPTY,
    "review_prompts": EMPTY,
    # Correspondents and applicants, with their addresses (#474, #852).
    "club_admin_requests": EMPTY,
    "club_invitations": EMPTY,
    "club_invitees": EMPTY,
    # Production's own errors (#887), and caches that refill.
    "error_reports": EMPTY,
    "fftt_club_teams_cache": EMPTY,
    "fftt_season_cache": EMPTY,
    # Photographs of members, and the bulk of the bytes (#359).
    "user_avatars": EMPTY,
    "player_avatars_pre_0036": EMPTY,
    "club_logos": EMPTY,
}

SAFE_EMAIL = "@example.invalid"
SAFE_PHONE = "063998"

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# No dash between the pairs: « team-06680011-27-1 » is an id, not a number.
_PHONE = re.compile(r"(?<!\w)(?:(?:\+|00)33[ .]?(?:\(0\)[ .]?)?|0)[1-9](?:[ .]?\d{2}){4}(?!\w)")
_GROUP = re.compile(r"(?:https?://)?(?:chat\.whatsapp\.com|wa\.me|api\.whatsapp\.com)/\S*", re.I)


def scrub(text):
    """The text, with « … » for any address, telephone number or group link."""
    if not isinstance(text, str):
        return text
    for pattern in (_GROUP, _EMAIL, _PHONE):
        text = pattern.sub("…", text)
    return text


def _names(db):
    return [
        r[0]
        for r in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
            " AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name"
        )
    ]


def _columns(db, table):
    return [r[1] for r in db.execute(f'PRAGMA table_info("{table}")')]


def undeclared(db):
    """Tables and columns of this database the policy says nothing about."""
    out = []
    for table in _names(db):
        rule = POLICY.get(table)
        if rule is None:
            out.append(table)
        elif rule is not EMPTY:
            out += [f"{table}.{c}" for c in _columns(db, table) if c not in rule]
    return out


def leftovers(db):
    """« table.column » of any text that still reads as an address, a mobile or a group link."""
    found = set()
    for table in _names(db):
        columns = _columns(db, table)
        for row in db.execute(f'SELECT * FROM "{table}"'):
            for column, value in zip(columns, row):
                if not isinstance(value, str):
                    continue
                mails = [m for m in _EMAIL.findall(value) if not m.endswith(SAFE_EMAIL)]
                phones = [m for m in _PHONE.findall(value) if not m.startswith(SAFE_PHONE)]
                if mails or phones or _GROUP.search(value):
                    found.add(f"{table}.{column}")
    return sorted(found)


def apply(db):
    """Clean a scratch copy of production in place, or raise without half-doing it."""
    unknown = undeclared(db)
    if unknown:
        raise ValueError(f"not declared in scripts/dev_copy.py: {', '.join(unknown)}")
    db.create_function("scrub", 1, scrub)
    for table in _names(db):
        rule = POLICY[table]
        if rule is EMPTY:
            db.execute(f'DELETE FROM "{table}"')
            continue
        # The export may be older than this file: a column it lacks is nothing to clean.
        present = set(_columns(db, table))
        sets = [f'"{c}" = {sql}' for c, sql in rule.items() if sql and c in present]
        if sets:
            db.execute(f'UPDATE "{table}" SET {", ".join(sets)}')
    # What the policy missed: a value in a column it believed harmless.
    left = leftovers(db)
    if left:
        raise ValueError(
            f"still reads as personal data: {', '.join(left)} (correct it in production, or in scripts/dev_copy.py)"
        )
