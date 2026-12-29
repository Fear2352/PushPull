#!/usr/bin/env python3
"""Convert documentation/architecture/database.json into a Graphviz DOT
file representing the Push-Pull schema, and emit it to stdout.

Usage (host machine):

    python3 scripts/render_schema_diagram.py > /tmp/schema.dot
    docker run --rm -v /tmp:/work -w /work nshine/dot \
        dot -Tpng schema.dot -o /work/schema.png
    cp /tmp/schema.png documentation/assets/deliverable_screenshots/schema_diagram.png

Output covers the 26 domain tables enumerated in database.json with the
60 inter-table relationships. Auth / 2FA / account-deletion / Laravel
infrastructure tables are intentionally not included — they are not in
database.json and are documented in `adatstruktura_es_adatbazis.md` §3.1
+ §3.6 instead. The diagram is the canonical "domain-side" overview;
the prose covers the rest.

Cluster labels are short English names (Users / Lookups / Exercises /
Bundles / Workouts / Programs / Logs / VCS helpers); the deliverable
prose maps these onto the §3 Hungarian groupings in
`adatstruktura_es_adatbazis.md`.

Self-references (forked_origin_id on the four repo tables, parent_block_id
on workout_blocks, parent_commit_id + merge_parent_commit_id on the three
commit tables) are routed with explicit east-side ports so the loopback
edges stay tight to the table card and don't cross unrelated lines.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_JSON = ROOT / "documentation" / "architecture" / "database.json"

# Cluster grouping mirrors adatstruktura_es_adatbazis.md §3 but uses
# short English labels for the diagram so the cluster headers are
# diagrammatic, not text-heavy. The deliverable's §3 prose maps these
# to the Hungarian sub-headers (Felhasználók és identitás / Lookup
# táblák / Repó-családok / Naplózás és aktív programok / Verziókezelési
# segédtáblák).
CLUSTERS = [
    ("Users",       "#fef3c7", ["users", "follows", "stars"]),
    ("Lookups",     "#dbeafe", ["visibility_types", "block_types",
                                "muscle_groups", "muscles", "category"]),
    ("Exercises",   "#dcfce7", ["exercises", "exercise_muscle"]),
    ("Bundles",     "#dcfce7", ["exercise_bundles",
                                "exercise_bundle_commits",
                                "exercise_bundle_exercise"]),
    ("Workouts",    "#dcfce7", ["workouts", "workout_commits",
                                "workout_blocks", "workout_block_exercise"]),
    # Programs cluster includes user_active_programs because that table
    # FKs into program_commits — keeping them visually adjacent prevents
    # the Logs cluster from stretching across the diagram to reach it.
    ("Programs",    "#dcfce7", ["programs", "program_commits",
                                "program_days", "program_day_items",
                                "user_active_programs"]),
    ("Logs",        "#fce7f3", ["workout_logs", "workout_exercise_logs"]),
    ("VCS helpers", "#e9d5ff", ["idempotency_keys", "repo_slug_history"]),
]

# Self-reference fields per table. The renderer routes both endpoints
# of these edges to the east port of the same node so the loopback
# stays tight to the card and never crosses an unrelated table.
SELF_REF_FIELDS = {
    "exercises":              ["forked_origin_id"],
    "exercise_bundles":       ["forked_origin_id"],
    "workouts":               ["forked_origin_id"],
    "programs":               ["forked_origin_id"],
    "workout_blocks":         ["parent_block_id"],
    "exercise_bundle_commits": ["parent_commit_id", "merge_parent_commit_id"],
    "workout_commits":        ["parent_commit_id", "merge_parent_commit_id"],
    "program_commits":        ["parent_commit_id", "merge_parent_commit_id"],
}

# High-traffic destination tables. Every repo + relation row carries a
# `created_by` or `user_id` to `users.id`, plus lookup-table refs (every
# repo points at `visibility_types.id`, every block at `block_types.id`,
# every muscle row at `muscle_groups.id` / `category.id`). Letting these
# edges influence the rank/position calculation produces the spaghetti
# layout we had before. We mark them with `constraint=false` so they're
# drawn but don't affect layout — the structural backbone (commit DAG,
# parent_block_id, day → item, etc.) drives positioning, and the
# bookkeeping edges find their own path on top.
NON_LAYOUT_DEST = {
    "users",
    "visibility_types",
    "block_types",
    "muscle_groups",
    "category",
    "muscles",
}


def html_label(table: dict) -> str:
    name = table["name"]
    pk_fields = []
    fk_fields = []
    plain_fields = []
    for f in table["fields"]:
        if f.get("primary"):
            pk_fields.append(f["name"])
        elif f["name"].endswith("_id") or f["name"] == "starrable_id":
            fk_fields.append(f["name"])
        else:
            plain_fields.append(f["name"])

    rows = [
        f'<TR><TD BGCOLOR="#1e293b" ALIGN="CENTER">'
        f'<FONT COLOR="white" POINT-SIZE="13"><B>{name}</B></FONT></TD></TR>'
    ]
    for fld in pk_fields:
        rows.append(
            f'<TR><TD ALIGN="LEFT" PORT="{fld}">'
            f'<FONT POINT-SIZE="10"><B>PK</B> {fld}</FONT></TD></TR>'
        )
    for fld in fk_fields:
        rows.append(
            f'<TR><TD ALIGN="LEFT" PORT="{fld}">'
            f'<FONT POINT-SIZE="10" COLOR="#0369a1">FK {fld}</FONT></TD></TR>'
        )
    # Show only first ~6 plain fields to keep cards compact.
    shown = plain_fields[:6]
    for fld in shown:
        rows.append(
            f'<TR><TD ALIGN="LEFT"><FONT POINT-SIZE="10">{fld}</FONT></TD></TR>'
        )
    if len(plain_fields) > len(shown):
        rest = len(plain_fields) - len(shown)
        rows.append(
            f'<TR><TD ALIGN="LEFT"><FONT POINT-SIZE="9" COLOR="#94a3b8">'
            f'... +{rest} more</FONT></TD></TR>'
        )
    body = "".join(rows)
    return f'<<TABLE BORDER="0" CELLBORDER="1" CELLSPACING="0">{body}</TABLE>>'


def edge_color(on_delete: str) -> tuple[str, str]:
    if on_delete == "cascade":
        return "#dc2626", "solid"
    if on_delete == "set_null":
        return "#0ea5e9", "dashed"
    return "#475569", "solid"


def main() -> int:
    data = json.loads(DB_JSON.read_text())
    tables_by_name = {t["name"]: t for t in data["tables"]}

    out: list[str] = []
    a = out.append
    a("digraph PushPull_schema {")
    a('  graph [')
    a('    rankdir=TB,')
    a('    splines=spline,')
    a('    overlap=false,')
    a('    nodesep=0.5,')
    a('    ranksep=0.9,')
    a('    concentrate=true,')
    a('    bgcolor="white",')
    a('    fontname="Helvetica"')
    a('  ];')
    a('  node [shape=plaintext, fontname="Helvetica"];')
    a('  edge [color="#475569", arrowsize=0.7, fontname="Helvetica", '
      'fontsize=9, penwidth=1.1];')
    a("")

    # Emit clustered nodes.
    seen = set()
    for idx, (label, color, names) in enumerate(CLUSTERS):
        a(f"  subgraph cluster_{idx} {{")
        a(f'    label=<<B>{label}</B>>;')
        a(f'    style=filled; color="#cbd5e1"; fillcolor="{color}";')
        a("    margin=14; fontsize=14;")
        for tname in names:
            if tname not in tables_by_name:
                continue
            seen.add(tname)
            a(f'    "{tname}" [label={html_label(tables_by_name[tname])}];')
        a("  }")
        a("")

    # Defensive: any leftover tables not assigned to a cluster.
    for tname, table in tables_by_name.items():
        if tname not in seen:
            a(f'  "{tname}" [label={html_label(table)}];')

    # Edges.
    a("")
    a("  // Foreign-key relationships")
    for r in data["relationships"]:
        if "from" not in r:
            continue
        src_table, src_field = r["from"].split(".")
        dst_table, dst_field = r["to"].split(".")
        if src_table not in tables_by_name or dst_table not in tables_by_name:
            continue
        color, style = edge_color(r.get("on_delete", ""))

        # Self-reference loopbacks: pin both endpoints to the east side
        # of the same node so the edge curls tight to the card and
        # never crosses an unrelated table.
        is_self_ref = (
            src_table == dst_table
            and src_field in SELF_REF_FIELDS.get(src_table, [])
        )
        # Bookkeeping edges to high-traffic destinations (users +
        # lookups) are drawn but excluded from layout influence so the
        # structural backbone — commit DAG, day → item, block tree —
        # gets the room it needs.
        is_non_layout = dst_table in NON_LAYOUT_DEST and not is_self_ref

        attrs = [f'color="{color}"', f'style="{style}"']
        if is_self_ref:
            attrs.append("constraint=false")
            attrs.append("minlen=1")
            src_port = f':"{src_field}":e'
            dst_port = f':"{dst_field}":e'
        else:
            src_port = f':"{src_field}"'
            dst_port = f':"{dst_field}"'
            if is_non_layout:
                attrs.append("constraint=false")
                # softer color so the bookkeeping edges don't dominate
                attrs[0] = f'color="#94a3b8"'
                attrs.append("penwidth=0.7")

        attr_str = ", ".join(attrs)
        a(f'  "{src_table}"{src_port} -> "{dst_table}"{dst_port} [{attr_str}];')

    a("}")
    sys.stdout.write("\n".join(out) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
