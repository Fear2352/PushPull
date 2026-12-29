#!/bin/sh
# Shared Laravel entrypoint steps (Reaudit 1 L-IN1).
#
# Sourced from entrypoint.dev.sh and entrypoint.prod.sh AFTER the
# environment is populated (either via bind-mounted .env file in dev,
# or via Docker secrets in prod). The shared steps require APP_KEY and
# DB_PASSWORD to already be set.
#
# Config caching is intentionally NOT done here. Dev leaves config
# uncached so phpunit.xml's <env force="true"> overrides take effect
# during `make backend-test` (otherwise Laravel reads from the baked
# bootstrap/cache/config.php and silently ignores env vars), and so
# edits to .env.dev are picked up on the next request without a manual
# config:clear. Prod caches config in entrypoint.prod.sh after sourcing
# this file. See documentation/infrastructure/audit_findings.md →
# "Infra follow-up — Entrypoint config:cache silently breaks
# make backend-test (2026-04-15)" for the full history.

: "${APP_KEY:?}"
: "${DB_PASSWORD:?}"
