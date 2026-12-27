#!/usr/bin/env python3
"""Print the SQL that empties a D1 database, in an order D1 accepts (#871).

D1 enforces foreign keys, and SQLite's DROP TABLE deletes the rows first: with
a parent dropped before the tables that reference it, a later drop fails on
"no such table: main.seasons". Views have to go too, or the export's own
CREATE VIEW fails on the one still there. So: views, then children before
their parents.

    wrangler d1 execute <db> --remote --json --command \\
      "SELECT type, name, sql FROM sqlite_master" | drop-order.py > drops.sql
"""
import importlib.util
import json
import sqlite3
import sys
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "normalise", Path(__file__).with_name("normalise-d1-export.py")
)
normalise = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(normalise)


def main():
    rows = [
        r
        for r in json.load(sys.stdin)[0]["results"]
        if r["sql"] and not r["name"].startswith(("sqlite_", "_cf_"))
    ]
    # The schema alone, foreign keys off, to ask SQLite who references whom.
    db = sqlite3.connect(":memory:")
    tables = [r["name"] for r in rows if r["type"] == "table"]
    for r in rows:
        if r["type"] == "table":
            db.execute(r["sql"])
    deps = {
        t: {f[2] for f in db.execute(f'PRAGMA foreign_key_list("{t}")')} - {t}
        for t in tables
    }

    for r in rows:
        if r["type"] == "view":
            print(f'DROP VIEW IF EXISTS "{r["name"]}";')
    for t in reversed(normalise.topological(tables, deps)):
        print(f'DROP TABLE IF EXISTS "{t}";')


if __name__ == "__main__":
    main()
