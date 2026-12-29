# Push-Pull dev shortcuts.
#
# Most targets exec into the dev Docker stack. Make sure the stack is up
# (`make dev-up`) before running migrate / seed / test commands. The stack
# uses bind mounts so code changes on the host are picked up live without
# rebuilding.
#
# Container names are pinned by docker-compose project name (`pushpull`)
# and service names (laravel-backend, postgres-database, react-frontend).
#
# Prod targets are a minimal single-node Swarm setup (no registry, no GHA,
# no runner). Run them on the Hetzner box: `make prod-bootstrap` once,
# then `make prod-build && make prod-up`. See documentation at the bottom
# of this file's `help` target.

COMPOSE := docker compose -f docker-compose.base.yml -f setup-config/dev/docker-compose.dev.yml
LARAVEL := pushpull-laravel-backend-1
POSTGRES := pushpull-postgres-database-1
PG_SUPER := postgres
TEST_DB := pushpull_test
FRONTEND_DIR := react-frontend/app

.PHONY: help dev-up dev-down dev-restart dev-env-init dev-certs-generate \
        migrate migrate-fresh seed seed-large-corpus seed-large-corpus-N \
        qa-e2e qa-e2e-filter qa-visual \
        backend-test backend-test-filter frontend-test frontend-build \
        frontend-lint test-db-create logs logs-ratelimit capture-fixtures \
        load-test load-test-browser stress-test soak-test authed-load-test \
        lighthouse lighthouse-authed lint-dockerfiles security-scan test-all \
        test-lighthouse-script \
        prod-bootstrap prod-build prod-up prod-down prod-logs prod-status \
        prod-restart prod-migrate prod-shell prod-backup-db prod-restore-db \
        prod-secrets-create prod-secrets-list

help:
	@echo "Push-Pull dev targets:"
	@echo "  make dev-env-init      Copy per-service env examples into real .env.dev files (no overwrite)"
	@echo "  make dev-certs-generate  Generate dev TLS cert via mkcert (run once per clone; requires 'mkcert -install' first)"
	@echo "  make dev-up            Start the dev stack (build if needed)"
	@echo "  make dev-down          Stop the dev stack"
	@echo "  make dev-restart       Stop + start"
	@echo "  make migrate           Run pending migrations against pushpull"
	@echo "  make migrate-fresh     Drop everything and re-run migrations + seeders"
	@echo "  make seed              Re-run database seeders"
	@echo "  make seed-large-corpus [N=50]  Seed a large corpus + N QA users for E2E/load QA (N=1 default; N>1 seeds qa-user-002..)"
	@echo "  N=50 make seed-large-corpus-N  Explicit-N helper (used by make authed-load-test)"
	@echo "  make backend-test      Run the full Laravel test suite (against pushpull_test)"
	@echo "  make backend-test-filter NAME=Foo   Run a single test class or method"
	@echo "  make frontend-test     Run the Vitest unit suite on the host"
	@echo "  make frontend-build    Run next build on the host"
	@echo "  make frontend-lint     Run eslint on the host"
	@echo "  make qa-e2e [HEADLESS=1]          Run the Playwright E2E suite against dev stack"
	@echo "  make qa-e2e-filter NAME=Foo       Run a single Playwright spec matching Foo"
	@echo "  make qa-visual [HEADLESS=1]       Run the visual-QA E2E spec (OBS-1 checklist, Phase A §6)"
	@echo "  make capture-fixtures  Re-capture API response fixtures from the dev stack"
	@echo "  make logs              Tail container logs"
	@echo "  make logs-ratelimit    Tail today's rate_limit log channel inside laravel-backend"
	@echo ""
	@echo "Load / stress / soak (k6) — see tests/load/*.js and tests/stress/*.js headers for env overrides:"
	@echo "  make load-test          Baseline load: 50 VUs ramp/sustain/rampdown + 200 VU spike (authed hot-path)"
	@echo "  make load-test-browser  Browser-mode load: 20 unauth UI + 10 authed UI + 20 protocol VUs (needs google-chrome)"
	@echo "  make authed-load-test   Dedicated authed hot-path: 30 VUs × 10m steady-state (auto-seeds N=30 QA users)"
	@echo "  make stress-test        Breaking-point ramp 10 → 500 VUs, JSON summary to reports/k6/"
	@echo "  make soak-test          4h soak with docker stats collector (override: SOAK_DURATION=5m)"
	@echo ""
	@echo "Lint / scan / combined (Phase A Phase 10):"
	@echo "  make lighthouse                  Run Lighthouse against 3 unauth pages, enforce thresholds"
	@echo "  make lighthouse-authed           Run Lighthouse against 4 authed pages (dashboard/log/stats/library) under a QA-user session"
	@echo "  make lint-dockerfiles            Lint every service Dockerfile with hadolint"
	@echo "  make security-scan               npm audit + composer audit + trivy image scan"
	@echo "  make test-all [HEADLESS=1]       backend-test + frontend-test + qa-e2e + lighthouse"
	@echo ""
	@echo "Prod targets (single-node Swarm, locally-built images, no registry):"
	@echo "  make prod-bootstrap          One-shot first-run setup (init Swarm, register all 9 secrets, mkdir backups)"
	@echo "  make prod-build              Build the 4 prod images locally as pushpull-<svc>:local"
	@echo "  make prod-up                 docker stack deploy -c …  (uses local images + swarm secrets)"
	@echo "  make prod-down               docker stack rm pushpull"
	@echo "  make prod-status             docker stack services pushpull"
	@echo "  make prod-logs [SERVICE=…]   Tail one service's logs (default laravel-backend)"
	@echo "  make prod-restart            Force-restart every prod service in place"
	@echo "  make prod-migrate            php artisan migrate --force in the running laravel-backend"
	@echo "  make prod-shell              sh into the running laravel-backend"
	@echo "  make prod-secrets-create     Register every secret in \$$SECRETS_DIR (idempotent)"
	@echo "  make prod-secrets-list       docker secret ls"
	@echo "  make prod-backup-db          pg_dump pushpull_database into \$$BACKUP_DIR (default /var/backups/pushpull)"
	@echo "  make prod-restore-db FILE=… CONFIRM=yes   Restore a pg_dump backup (destructive)"

# ── Stack lifecycle ─────────────────────────────────────────────────────

# Copy each setup-config/dev/env/*.env.dev.example into its real counterpart
# if the real file does not exist. Never overwrites. First-run helper for
# the per-service env split (Reaudit 1 M5). Idempotent.
dev-env-init:
	@for example in setup-config/dev/env/*.env.dev.example; do \
		real="$${example%.example}"; \
		if [ ! -f "$$real" ]; then \
			cp "$$example" "$$real"; \
			echo "created $$real"; \
		else \
			echo "exists  $$real (unchanged)"; \
		fi; \
	done
	@# Reaudit Features 01-09 / L12: auto-populate APP_KEY in the laravel-backend
	@# dev env on first copy so `entrypoint.base.sh`'s `${APP_KEY:?}` guard does
	@# not abort container boot. Idempotent: only rewrites an empty or REPLACE_ME
	@# placeholder value, never an existing real key.
	@laravel_env=setup-config/dev/env/laravel-backend.env.dev; \
	if [ -f "$$laravel_env" ] && grep -Eq '^APP_KEY=(base64:REPLACE_ME)?$$' "$$laravel_env"; then \
		new_key="base64:$$(head -c 32 /dev/urandom | base64)"; \
		awk -v k="$$new_key" 'BEGIN{FS=OFS="="} /^APP_KEY=/{$$0="APP_KEY="k} {print}' "$$laravel_env" > "$$laravel_env.tmp" && mv "$$laravel_env.tmp" "$$laravel_env"; \
		echo "generated APP_KEY in $$laravel_env"; \
	fi

dev-up: dev-env-init
	@echo "Reminder: /etc/hosts must contain '127.0.0.1 push-pull.dev api.push-pull.dev www.push-pull.dev' for dev URLs to resolve."
	@if [ ! -f setup-config/dev/certs/dev-push-pull.dev.crt ] || [ ! -f setup-config/dev/certs/dev-push-pull.dev.key ]; then \
		echo ""; \
		echo "Error: dev TLS cert is missing at setup-config/dev/certs/dev-push-pull.dev.{crt,key}."; \
		echo "       Dev certs are per-machine (gitignored) — generate yours with:"; \
		echo "         mkcert -install                   # once per host — installs the local CA into every browser's trust store"; \
		echo "         make dev-certs-generate           # once per clone — signs a cert with your local CA"; \
		echo "       See documentation/guides/first_run.md § 'TLS cert' for the full rationale."; \
		exit 1; \
	fi
	$(COMPOSE) up -d --build
	@./scripts/wait-for-healthy.sh 90 || (echo "dev stack did not become healthy in 90s" && exit 1)

# Regenerate the dev TLS cert using mkcert. Run `mkcert -install` ONCE per
# host before calling this target — that step installs the local CA into the
# system trust store and every browser's trust store (system, NSS for Chrome,
# Firefox). This target then signs a leaf cert with that CA for the three
# dev hostnames. The .dev TLD is on Chrome/Firefox's HSTS preload list so a
# plain self-signed cert cannot be bypassed via click-through — a trusted CA
# chain is the only path. The generated cert and key live under
# setup-config/dev/certs/ and are gitignored (the key is a private key; the
# cert is signed by your personal CA which nobody else trusts). See
# documentation/guides/first_run.md § "TLS cert" for the full flow.
dev-certs-generate:
	@command -v mkcert >/dev/null 2>&1 || (echo "Error: mkcert is not installed." && \
		echo "  Ubuntu/Debian/Pop!_OS: sudo apt install -y mkcert libnss3-tools" && \
		echo "  macOS:                 brew install mkcert nss" && \
		echo "  Other: https://github.com/FiloSottile/mkcert#installation" && exit 1)
	@test -f "$$(mkcert -CAROOT)/rootCA.pem" || (echo "Error: mkcert local CA not installed." && \
		echo "  Run: mkcert -install" && \
		echo "  (This is a one-time per-host step — installs the CA into every trust store.)" && exit 1)
	@mkdir -p setup-config/dev/certs
	mkcert -cert-file setup-config/dev/certs/dev-push-pull.dev.crt \
	       -key-file  setup-config/dev/certs/dev-push-pull.dev.key \
	       push-pull.dev api.push-pull.dev www.push-pull.dev
	@echo "Dev cert generated. Nginx picks it up via bind mount — if the stack is already up, reload with:"
	@echo "  docker exec pushpull-nginx-1 nginx -s reload"

dev-down:
	$(COMPOSE) down

dev-restart: dev-down dev-up

logs:
	$(COMPOSE) logs -f --tail=200

# Tail today's rate-limit log channel (daily rotation, configured in
# laravel-backend/app/config/logging.php). The file is only created on
# the first violation of the day — touch it so tail never errors out.
logs-ratelimit:
	@docker exec $(LARAVEL) sh -c 'f=storage/logs/rate_limit-$$(date +%Y-%m-%d).log; touch "$$f" && tail -f -n 200 "$$f"'

# ── Database ───────────────────────────────────────────────────────────

migrate:
	docker exec $(LARAVEL) php artisan migrate --force

migrate-fresh:
	docker exec $(LARAVEL) php artisan migrate:fresh --seed --force

seed:
	docker exec $(LARAVEL) php artisan db:seed --force

# Seed a large corpus (500 exercises + 50 bundles/workouts/programs + logs)
# for E2E / load / visual QA. Idempotent — safe to re-run. Requires the
# dev stack to be running (`make dev-up`). Refuses outside APP_ENV=local.
#
# Optional `N=<count>` forwards to `--qa-users=N`. Default N=1 preserves
# single-user behaviour (just `qa-user`). N>1 also seeds qa-user-002 …
# qa-user-NNN with a UserActiveProgram pin each — required by the
# per-VU-login k6 scenarios (Reaudit Testing Infra Phase 14, RT-07).
SEED_QA_USERS ?= $(or $(N),1)
seed-large-corpus:
	docker exec $(LARAVEL) php artisan pushpull:seed-large-corpus --qa-users=$(SEED_QA_USERS)

# Explicit helper: `N=50 make seed-large-corpus-N` → same forward. Exists
# so `authed-load-test` has a deterministic prerequisite name regardless
# of env-var wiring.
seed-large-corpus-N:
	@if [ -z "$(N)" ]; then echo "Usage: N=50 make seed-large-corpus-N"; exit 1; fi
	docker exec $(LARAVEL) php artisan pushpull:seed-large-corpus --qa-users=$(N)

# Idempotently create the dedicated test database. Safe to call repeatedly.
# Used as a prerequisite for `backend-test` so the test database always
# exists even on volumes that pre-date the postgres init template.
test-db-create:
	@docker exec $(POSTGRES) psql -U $(PG_SUPER) -d postgres -tAc \
		"SELECT 1 FROM pg_database WHERE datname='$(TEST_DB)'" | grep -q 1 || \
	docker exec $(POSTGRES) psql -U $(PG_SUPER) -d postgres -c \
		"CREATE DATABASE $(TEST_DB) OWNER $(PG_SUPER)"

# ── Backend tests ──────────────────────────────────────────────────────

# Runs BOTH phpunit suites in sequence:
#   1. phpunit.xml        — primary suite, array cache + array session (fast)
#   2. phpunit.wire.xml   — wire-driver parity: file cache + cookie session
#                           (Reaudit Testing Infra Phase 7.2, RT-17). Exercises
#                           the drivers prod ships with; catches silent drift
#                           between "passes under array" and "actually persists".
# If the primary suite fails, the wire suite doesn't run (intentional — fix
# the primary first, then re-run both).
backend-test: test-db-create
	@# The primary suite peaks ~130 MB; the container's default php memory_limit
	@# is 128 MB. `php -d memory_limit=512M` propagates to phpunit (same process)
	@# whereas `php artisan test` spawns phpunit as a subprocess that re-reads
	@# the default 128 MB ceiling and OOMs mid-run. See MT-138 in
	@# documentation/audits/manual-testing/manual-testing-findings.md for the
	@# fuller infra fix (Dockerfile/base php-ini).
	docker exec $(LARAVEL) php -d memory_limit=512M ./vendor/bin/phpunit
	@# Wire suite runs via phpunit directly — `artisan test` injects its
	@# own --configuration flag and would 'Option used more than once' WARN
	@# (exit 1) if we also pass one. The direct invocation is equivalent.
	docker exec $(LARAVEL) php -d memory_limit=512M ./vendor/bin/phpunit --configuration=phpunit.wire.xml

# Usage: make backend-test-filter NAME=ChangePasswordTest
# Filter runs against the primary suite only — wire tests are a small set;
# run them with `docker exec ... php artisan test --configuration=phpunit.wire.xml`
# directly when needed.
backend-test-filter: test-db-create
	docker exec $(LARAVEL) php artisan test --filter="$(NAME)"

# ── Frontend ───────────────────────────────────────────────────────────

frontend-test:
	cd $(FRONTEND_DIR) && npm test

frontend-build:
	cd $(FRONTEND_DIR) && npm run build

frontend-lint:
	cd $(FRONTEND_DIR) && npm run lint

# ── E2E (Playwright) ──────────────────────────────────────────────────
# Run the cross-service Playwright suite against the dev stack. Requires
# `make dev-up` + `make seed-large-corpus` first. `HEADLESS=1` switches
# to the CI-mode headless run; unset/empty = headed browser for local QA.
# See documentation/architecture/testing_and_cicd.md § 3 for scope.

HEADLESS ?=

qa-e2e:
	cd tests/e2e && HEADLESS=$(HEADLESS) npx playwright test

# Usage: make qa-e2e-filter NAME="login"
qa-e2e-filter:
	cd tests/e2e && HEADLESS=$(HEADLESS) npx playwright test --grep "$(NAME)"

# Run just the visual-QA spec — Phase A Phase 6 migration of the OBS-1
# 7-item checklist. Structural assertions only (element existence, text,
# viewport, DOM counts). Visual-judgment items live in
# `.claude/mcp/tests/visual_qa.md` for the `mcp-qa` agent / human runner.
qa-visual:
	cd tests/e2e && HEADLESS=$(HEADLESS) npx playwright test visual-qa

# ── Fixture capture (Reaudit 1 Phase 9) ──────────────────────────────
# Seeds the dev DB with a known asset set, then runs a TypeScript script
# that hits every frontend API path through its zod schema and writes the
# validated responses to react-frontend/app/test/fixtures/. Commit the
# fixture diff alongside backend shape changes so PR reviewers see
# exactly which endpoints changed.
#
# Requires the dev stack to be running and healthy (`make dev-up` first).

capture-fixtures:
	@command -v mkcert >/dev/null 2>&1 || { echo "mkcert not installed (needed for Node to trust the dev cert). Run: sudo apt install -y mkcert libnss3-tools && mkcert -install"; exit 1; }
	docker exec $(LARAVEL) php artisan db:seed --class=FixtureCaptureSeeder --force
	cd $(FRONTEND_DIR) && NODE_EXTRA_CA_CERTS="$$(mkcert -CAROOT)/rootCA.pem" npx tsx scripts/captureFixtures.ts
	@echo ""
	@echo "Fixture diff:"
	@git status -- $(FRONTEND_DIR)/test/fixtures/

# ── Load / stress / soak (k6) — Phase A Phase 9 ──────────────────────
# k6 scripts live in tests/load/ and tests/stress/; artifacts land in
# reports/k6/. Every target accepts override env vars (see the header
# comment in each script). TLS verification is skipped in-script via
# `insecureSkipTLSVerify: true` because the dev cert is a per-host mkcert
# leaf. The only prereqs are `make dev-up` + a running stack.

load-test:
	@command -v k6 >/dev/null 2>&1 || { echo "k6 not installed. Install snippet lives at the top of tests/load/baseline.js (Ubuntu/Debian apt repo add + apt-get install k6)."; exit 1; }
	@mkdir -p reports/k6
	k6 run tests/load/baseline.js

# k6/browser needs a Chromium. The dev box ships google-chrome; override
# K6_BROWSER_EXECUTABLE_PATH if you need a specific binary.
load-test-browser:
	@command -v k6 >/dev/null 2>&1 || { echo "k6 not installed (see tests/load/baseline.js header for the install snippet)"; exit 1; }
	@command -v google-chrome >/dev/null 2>&1 || command -v chromium >/dev/null 2>&1 || { echo "google-chrome / chromium not on PATH — k6/browser needs one. Install chrome or set K6_BROWSER_EXECUTABLE_PATH to your binary."; exit 1; }
	@mkdir -p reports/k6
	K6_BROWSER_ENABLED=true K6_BROWSER_EXECUTABLE_PATH=$$(command -v google-chrome || command -v chromium) k6 run tests/load/browser_load.js

stress-test:
	@command -v k6 >/dev/null 2>&1 || { echo "k6 not installed (see tests/load/baseline.js header)"; exit 1; }
	@mkdir -p reports/k6
	k6 run tests/stress/breaking_point.js

# Wraps k6 with a parallel docker-stats collector — see scripts/run-soak.sh.
soak-test:
	@command -v k6 >/dev/null 2>&1 || { echo "k6 not installed (see tests/load/baseline.js header)"; exit 1; }
	@./scripts/run-soak.sh

# Dedicated authed-only hot-path load (RT-07 steady-state measurement).
# Auto-seeds enough QA users that every VU can log in as a distinct user
# (the baseline/soak/authed scripts share the same `qa-${NNN}` naming
# convention). Override N with AUTHED_VUS, e.g.
#   AUTHED_VUS=50 AUTHED_DURATION=30m make authed-load-test
authed-load-test:
	@command -v k6 >/dev/null 2>&1 || { echo "k6 not installed (see tests/load/baseline.js header)"; exit 1; }
	@mkdir -p reports/k6
	@vus="$${AUTHED_VUS:-30}"; \
	  $(MAKE) --no-print-directory seed-large-corpus-N N=$$vus; \
	  AUTHED_VUS=$$vus k6 run tests/load/authed_load.js

# ── Lint / scan / combined (Phase A Phase 10) ────────────────────────
# Lighthouse runs against 3 pages (home, discover, login) and writes JSON
# + HTML reports under reports/lighthouse/. The vanilla Lighthouse CLI
# does not enforce category-score thresholds on its own — the helper
# tests/lighthouse/check-scores.mjs consumes the JSON and exits non-zero
# if any page misses any threshold (tests/lighthouse/thresholds.json).
# Chrome flag `--ignore-certificate-errors` is needed for the dev mkcert
# leaf (same reason the k6 scripts set `insecureSkipTLSVerify: true`).

LIGHTHOUSE_PAGES := home=https://push-pull.dev/ discover=https://push-pull.dev/discover login=https://push-pull.dev/login

lighthouse:
	@command -v npx >/dev/null 2>&1 || { echo "npx not installed — install Node.js 18+ (https://nodejs.org)"; exit 1; }
	@mkdir -p reports/lighthouse
	@set -e; for page in $(LIGHTHOUSE_PAGES); do \
	  name="$${page%%=*}"; url="$${page#*=}"; \
	  echo ""; echo "== Lighthouse: $$name ($$url) =="; \
	  npx --yes lighthouse "$$url" \
	    --config-path=tests/lighthouse/lighthouse.config.js \
	    --output=json --output=html \
	    --output-path="reports/lighthouse/$$name" \
	    --chrome-flags="--ignore-certificate-errors --headless=new" \
	    --quiet; \
	done
	@echo ""
	@node tests/lighthouse/check-scores.mjs reports/lighthouse/*.report.json
	@echo ""
	@echo "Reports: reports/lighthouse/*.report.html (open in a browser for the full breakdown)"

# Authed Lighthouse (Reaudit Phase 15, closes RT-10). Logs in as the
# seeded qa-user via tests/lighthouse/lighthouse-auth.mjs (pure Sanctum
# CSRF-dance + cookie header, no puppeteer), then runs Lighthouse
# against 4 authed pages under that session. Thresholds are deliberately
# looser than the unauth set (authed pages are JS-heavier) — see
# tests/lighthouse/thresholds-authed.json. NOT chained into test-all
# by design: authed runs are slower and carry session-expiry flake risk,
# so they run on a separate cadence (pre-release + weekly).

LIGHTHOUSE_PAGES_AUTHED := dashboard=https://push-pull.dev/dashboard log=https://push-pull.dev/log stats=https://push-pull.dev/stats library=https://push-pull.dev/library

lighthouse-authed:
	@command -v npx >/dev/null 2>&1 || { echo "npx not installed — install Node.js 18+ (https://nodejs.org)"; exit 1; }
	@mkdir -p reports/lighthouse
	@set -e; \
	cookie="$$(node tests/lighthouse/lighthouse-auth.mjs)"; \
	[ -n "$$cookie" ] || { echo "lighthouse-auth.mjs produced no cookie — aborting"; exit 1; }; \
	for page in $(LIGHTHOUSE_PAGES_AUTHED); do \
	  name="$${page%%=*}"; url="$${page#*=}"; \
	  echo ""; echo "== Lighthouse authed: $$name ($$url) =="; \
	  npx --yes lighthouse "$$url" \
	    --config-path=tests/lighthouse/lighthouse.config.js \
	    --extra-headers="{\"Cookie\":\"$$cookie\"}" \
	    --output=json --output=html \
	    --output-path="reports/lighthouse/authed-$$name" \
	    --chrome-flags="--ignore-certificate-errors --headless=new" \
	    --quiet; \
	done
	@echo ""
	@node tests/lighthouse/check-scores.mjs --thresholds=tests/lighthouse/thresholds-authed.json reports/lighthouse/authed-*.report.json
	@echo ""
	@echo "Authed reports: reports/lighthouse/authed-*.report.html"

lint-dockerfiles:
	@command -v hadolint >/dev/null 2>&1 || { echo "hadolint not installed. Release binary install (Linux): sudo wget -O /usr/local/bin/hadolint https://github.com/hadolint/hadolint/releases/latest/download/hadolint-Linux-x86_64 && sudo chmod +x /usr/local/bin/hadolint. macOS: brew install hadolint."; exit 1; }
	@set -e; for dockerfile in nginx/Dockerfile laravel-backend/Dockerfile react-frontend/Dockerfile postgres-database/Dockerfile; do \
	  echo ""; echo "== hadolint $$dockerfile =="; \
	  hadolint $$dockerfile; \
	done
	@echo ""
	@echo "All Dockerfiles passed hadolint."

security-scan:
	@set -e; \
	echo "=== npm audit (frontend) ==="; \
	cd $(FRONTEND_DIR) && npm audit --omit=dev --audit-level=high; \
	cd - >/dev/null; \
	echo ""; \
	echo "=== composer audit (backend) ==="; \
	docker run --rm -v $$(pwd)/laravel-backend/app:/app -w /app composer:latest composer audit --no-dev --locked; \
	echo ""; \
	echo "=== Trivy image scan (if installed) ==="; \
	echo "  (blocking: exits non-zero on any unignored HIGH/CRITICAL CVE."; \
	echo "   Documented non-exploitable residuals live in .trivyignore with"; \
	echo "   owner + review date. Base-image SHAs refreshed under RT-21.)"; \
	if command -v trivy >/dev/null 2>&1; then \
	  trivy_fail=0; \
	  for img in pushpull-laravel-backend:latest pushpull-react-frontend:latest pushpull-nginx:latest pushpull-postgres-database:latest; do \
	    echo ""; echo "-- $$img --"; \
	    trivy image --severity HIGH,CRITICAL --no-progress --ignore-unfixed --ignorefile .trivyignore --exit-code 1 "$$img" || trivy_fail=1; \
	  done; \
	  [ $$trivy_fail -eq 0 ] || exit 1; \
	else \
	  echo "trivy not installed — skipping image scan. Install: https://aquasecurity.github.io/trivy/latest/getting-started/installation/"; \
	fi

# Regression test for tests/lighthouse/check-scores.mjs (Reaudit Phase 1.2,
# closes RT-15). Runs via node's built-in test runner — no extra deps.
test-lighthouse-script:
	@command -v node >/dev/null 2>&1 || { echo "node not installed — install Node.js 18+ (https://nodejs.org)"; exit 1; }
	@node --test tests/lighthouse/__tests__/check-scores.test.mjs

# Combined test target. Runs the full in-repo verification pipeline in
# order: backend unit+feature tests, frontend unit tests, Playwright E2E,
# Lighthouse thresholds, Dockerfile lint, Lighthouse-script regression.
# Any stage failing aborts the whole target (make propagates exit codes).
# CI can use `HEADLESS=1 make test-all`.
# Note: `security-scan` is intentionally NOT in this chain — dependency
# advisory churn is too noisy for per-PR gating. It runs on a weekly
# cadence per documentation/testing/overview.md.
test-all: backend-test frontend-test qa-e2e lighthouse lint-dockerfiles test-lighthouse-script
	@echo ""
	@echo "All test suites passed."

# ── Prod (single-node Swarm, locally-built images) ────────────────────
# Budget setup: build images on the prod host, deploy via `docker stack
# deploy` so we still get docker secrets + restart_policy, but no
# registry / GHA / runner. Run these on the Hetzner box, not your laptop.

PROD_COMPOSE  := docker compose -f docker-compose.base.yml -f setup-config/prod/docker-compose.prod.yml
STACK_NAME    := pushpull
SECRETS_DIR   ?= setup-config/prod/secrets
BACKUP_DIR    ?= /var/backups/pushpull

# Every Docker secret the prod compose file declares (`external: true`).
# Each name must match a file of the same name inside $(SECRETS_DIR).
PROD_SECRETS := \
  nginx.env.prod \
  react-frontend.env.prod \
  laravel-backend.env.prod \
  postgres-database.env.prod \
  prod-push-pull.dev.crt \
  prod-push-pull.dev.key \
  laravel_app_key \
  postgres_database_super_user_password \
  postgres_database_api_user_password

# One-shot first-run setup. Idempotent — re-running skips anything already
# in place. Initialises Swarm, registers every secret, ensures the backup
# directory exists.
prod-bootstrap:
	@docker info 2>/dev/null | grep -q "Swarm: active" || docker swarm init
	@$(MAKE) --no-print-directory prod-secrets-create
	@mkdir -p $(BACKUP_DIR) 2>/dev/null || (sudo mkdir -p $(BACKUP_DIR) && sudo chown $$(id -u):$$(id -g) $(BACKUP_DIR))
	@echo ""
	@echo "Bootstrap complete. Next:"
	@echo "  make prod-build"
	@echo "  make prod-up"
	@echo "  make prod-migrate   # first deploy only"

# Verify every secret source file exists, then `docker secret create` each
# missing one. Fails fast with a clear message naming the missing file.
prod-secrets-create:
	@docker info 2>/dev/null | grep -q "Swarm: active" || (echo "Error: Docker Swarm is not active. Run 'make prod-bootstrap' or 'docker swarm init'." && exit 1)
	@set -e; for s in $(PROD_SECRETS); do \
	  src="$(SECRETS_DIR)/$$s"; \
	  if [ ! -f "$$src" ]; then \
	    echo "Error: missing secret source file: $$src"; \
	    echo "       Copy $(SECRETS_DIR)/$$s.example to $$src and fill in real values, then re-run."; \
	    exit 1; \
	  fi; \
	done
	@for s in $(PROD_SECRETS); do \
	  src="$(SECRETS_DIR)/$$s"; \
	  if docker secret ls --format '{{.Name}}' | grep -qx "$$s"; then \
	    echo "exists  $$s"; \
	  else \
	    docker secret create "$$s" "$$src" >/dev/null && echo "created $$s"; \
	  fi; \
	done

prod-secrets-list:
	@docker secret ls

# Build all 4 prod images on this host. Tag is `:local` (referenced by
# image: directives in docker-compose.prod.yml). Stack deploy uses the
# local Docker daemon's image cache — no registry needed on a single node.
prod-build:
	$(PROD_COMPOSE) build

# Stack deploy. `docker stack deploy` reads `image:` and silently ignores
# `build:` (printed as a warning — harmless). Refuses to run if Swarm is
# not active or any prod image is missing locally.
prod-up:
	@docker info 2>/dev/null | grep -q "Swarm: active" || (echo "Error: Docker Swarm is not active. Run 'make prod-bootstrap'." && exit 1)
	@for svc in nginx react-frontend laravel-backend postgres-database; do \
	  docker image inspect "pushpull-$$svc:local" >/dev/null 2>&1 || (echo "Error: image pushpull-$$svc:local missing. Run 'make prod-build' first." && exit 1); \
	done
	docker stack deploy -c docker-compose.base.yml -c setup-config/prod/docker-compose.prod.yml $(STACK_NAME)
	@echo "Stack $(STACK_NAME) deployed. Watch with 'make prod-status'."

prod-down:
	docker stack rm $(STACK_NAME)
	@echo "Stack $(STACK_NAME) removed."

prod-status:
	@docker stack services $(STACK_NAME) --format "table {{.Name}}\t{{.Image}}\t{{.Replicas}}\t{{.Ports}}"

# Tail one service's logs. Override SERVICE to switch (nginx, react-frontend,
# laravel-backend, postgres-database). Default = laravel-backend.
prod-logs:
	docker service logs $(STACK_NAME)_$(or $(SERVICE),laravel-backend) --follow --tail 200

# Force-restart every prod service in place. Useful after editing a secret
# (Swarm only re-reads secrets when the task is recreated).
prod-restart:
	@for svc in nginx react-frontend laravel-backend postgres-database; do \
	  docker service update --force $(STACK_NAME)_$$svc >/dev/null && echo "restarted $$svc"; \
	done

prod-shell:
	@cid=$$(docker ps -q -f name=$(STACK_NAME)_laravel-backend | head -1); \
	  test -n "$$cid" || (echo "Error: laravel-backend container not running" && exit 1); \
	  docker exec -it "$$cid" sh

prod-migrate:
	@cid=$$(docker ps -q -f name=$(STACK_NAME)_laravel-backend | head -1); \
	  test -n "$$cid" || (echo "Error: laravel-backend container not running" && exit 1); \
	  docker exec "$$cid" php artisan migrate --force

# pg_dump → /var/backups/pushpull/YYYYMMDD_HHMMSS.dump. Auto-prunes
# anything older than 30 days. Run via cron for ongoing protection.
prod-backup-db:
	@mkdir -p $(BACKUP_DIR)
	@cid=$$(docker ps -q -f name=$(STACK_NAME)_postgres-database | head -1); \
	  test -n "$$cid" || (echo "Error: postgres-database container not running" && exit 1); \
	  ts=$$(date +%Y%m%d_%H%M%S); \
	  docker exec "$$cid" pg_dump -U pushpull_database_super_user -F c pushpull_database > $(BACKUP_DIR)/$$ts.dump && \
	  echo "Backup: $(BACKUP_DIR)/$$ts.dump"
	@find $(BACKUP_DIR) -name '*.dump' -mtime +30 -delete 2>/dev/null || true

# Destructive — drops/recreates objects. Requires CONFIRM=yes guard.
prod-restore-db:
	@test -n "$(FILE)" || (echo "Error: FILE is required. Usage: make prod-restore-db FILE=/path/to/dump CONFIRM=yes" && exit 1)
	@test -f "$(FILE)" || (echo "Error: file not found: $(FILE)" && exit 1)
	@test "$(CONFIRM)" = "yes" || (echo "Error: this DROPS the current database. Re-run with CONFIRM=yes." && exit 1)
	@cid=$$(docker ps -q -f name=$(STACK_NAME)_postgres-database | head -1); \
	  test -n "$$cid" || (echo "Error: postgres-database container not running" && exit 1); \
	  docker exec -i "$$cid" pg_restore -U pushpull_database_super_user -d pushpull_database --clean --if-exists --no-owner < $(FILE) && \
	  echo "Restore complete."
