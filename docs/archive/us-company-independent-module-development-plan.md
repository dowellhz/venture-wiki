---
Status: Done
Archived: 2026-07-03
SupersededBy: ../us-company-independent-module-design.md
ArchiveReason: Development plan completed; active design remains in the top-level docs index.
---

# US Company Independent Module Development Plan

Last updated: 2026-07-01

This plan implements `docs/us-company-independent-module-design.md` incrementally. Each step must include focused automated tests before moving to the next step.

## Development Rules

- Keep ordinary company behavior stable during migration.
- Add a US-owned module boundary before moving storage or generation logic.
- Keep legacy API paths working until the new US API is fully adopted.
- Run targeted tests after every step.
- Prefer adapter layers over large rewrites.
- Do not make ordinary `company/` code understand new US behavior.

## Phase 1: Module Entry And Route Boundary

Goal: create the `us-company/` module boundary without changing behavior.

Tasks:
- Add `us-company/index.js`.
- Add `us-company/routes.js`.
- Mount US routes through the US module from `api-router`.
- Add legacy `/api/us-company-radar/*` compatibility routes during migration, then remove them in Phase 7.
- Add new US-owned API aliases:
  - `GET /api/us-company/radar/status`
  - `GET /api/us-company/directory`
  - `POST /api/us-company/config`
  - `POST /api/us-company/radar/action`

Tests:
- Existing US radar route tests still pass.
- New `/api/us-company/*` aliases return the same shapes.
- `node --test tests/api-router.test.js --test-name-pattern "US company"`

Status: completed.

## Phase 2: Module Service Boundary

Goal: move US radar service imports behind the `us-company/` module.

Tasks:
- Move current US radar services into `us-company/`.
- Move or wrap current enrichment, discovery, decision, search, source-classifier, and candidate utils.
- Keep old `us-company-radar/*` files as compatibility re-exports only during migration.
- Keep tests importing both old and new paths until migration is complete.

Tests:
- `node --test tests/us-company-radar.test.js`
- Add direct tests for new `us-company/*` imports.

Status: completed. US radar service implementations now live under `us-company/`; the old `us-company-radar/*` compatibility files were removed in Phase 7.

## Phase 3: Independent Radar Storage

Goal: stop treating `wiki_app_state.usCompanyRadar` as the long-term source of truth.

Tasks:
- Add US radar candidate/run/config store methods.
- Add or reuse tables:
  - `wiki_us_company_radar_candidates`
  - `wiki_us_company_radar_runs`
  - `wiki_us_company_config`
- Migrate existing `wiki_app_state.usCompanyRadar` into the new store.
- Make US radar service read/write via `us-company/store.js`.
- Keep `wiki_app_state.usCompanyRadar` as a read-only fallback during migration.

Tests:
- Config save persists to US config table.
- Scan writes candidates and runs to US tables.
- Status reads from US tables.
- Legacy state fallback still works.

Status: completed. Dedicated tables, store entry points, service read/write priority, and schema backfill from legacy app state are in place. In Postgres mode, US radar reads and writes `wiki_us_company_radar_candidates`, `wiki_us_company_radar_runs`, and `wiki_us_company_config`; file/app-state access remains only for non-Postgres fallback tests and local file-mode operation.

## Phase 4: Independent US Directory And Company Store

Goal: make `view=us` use US company storage as the source of truth.

Tasks:
- Add `wiki_us_companies`.
- Add `wiki_us_company_sources`.
- Add `wiki_us_company_versions`.
- Build `us-company/directory-service.js`.
- Build `us-company/detail-service.js`.
- Migrate existing US entries from `wiki_entries` into US tables.
- Use `wiki_us_company_entries` only as a schema-time migration table, then drop it.

Tests:
- `view=us` directory reads from `wiki_us_companies`.
- New US company publish writes US tables.
- Ordinary company directory does not need US-specific filters after migration.

Status: completed for the independent-directory cut. `wiki_us_companies`, `wiki_us_company_sources`, and `wiki_us_company_versions` exist; legacy US entries have been backfilled; `us-company/directory-service.js` reads generated companies directly from the dedicated US company store; `GET /api/us-company/directory` uses this independent service. Legacy entry detail compatibility remains only for legacy-backed US rows.

## Phase 5: Independent US Publishing And Detail Generation

Goal: stop publishing new US companies through ordinary company entry generation.

Tasks:
- Build `us-company/ingest-service.js`.
- Add US-specific detail schema.
- Add US-specific generation prompt.
- Add US-specific source/reference model.
- Preserve Chinese output while using English source matching and extraction rules.
- Keep generic job manager and AI client as infrastructure only.

Tests:
- Generated US detail uses US schema.
- Sources and references are written to US source tables.
- Ordinary company prompt changes do not affect US generation tests.

Status: completed for the native publish/detail cut. `us-company/ingest-service.js` now owns both publishing paths: legacy generated entries are mirrored into dedicated US storage, and radar candidates can be published natively into `wiki_us_companies`, `wiki_us_company_sources`, and `wiki_us_company_versions` without enqueueing ordinary `ingest-materials` jobs or writing new ordinary `wiki_entries`. US Radar manual publish and auto-publish use the native path when the dedicated US store is available, with the old queue path retained only as fallback. `GET /api/us-company/detail` reads US company detail, sources, and versions from dedicated US tables, and `view=us` can open native US companies through a US-only detail view.

Verification:
- `node --test tests/us-company-detail-service.test.js tests/us-company-ingest-service.test.js tests/us-company-radar.test.js tests/us-company-radar-view.test.js tests/us-company-module-boundary.test.js`
- `node --test tests/us-company-detail-service.test.js tests/us-company-ingest-service.test.js tests/us-company-radar.test.js tests/us-company-radar-view.test.js tests/us-company-module-boundary.test.js tests/api-router.test.js --test-name-pattern "US company|US radar|api router exposes US|native detail|US 公司"`
- Real Postgres store check: `Omen AI` resolves from `wiki_us_companies` with 2 US sources and 1 US version.

## Phase 6: Frontend Module Split

Goal: move US UI behavior out of general app and company frontend models.

Tasks:
- Add `frontend/us-company/`.
- Move US directory view, radar view, view model, and action controller.
- Make app shell only route to the US frontend module.
- Remove US-specific logic from ordinary company directory model once storage is fully separate.

Tests:
- US route renders directory.
- US radar route renders radar.
- Ordinary company route renders without US module-specific code.

Status: completed. US directory/radar view, view model, action controller, and module facade now live under `frontend/us-company/`. `index.html` loads the new paths, and `app.js` initializes `WikiUsCompanyModule` instead of wiring US view model/action controller directly. Legacy frontend wrapper files have been removed.

Verification:
- `node --test tests/us-company-frontend-module.test.js tests/us-company-radar-view.test.js tests/us-company-radar-view-model.test.js tests/us-company-radar-action-controller.test.js tests/us-company-detail-service.test.js tests/us-company-radar.test.js`
- Local static script check: `/frontend/us-company/module.js`, `/frontend/us-company/view.js`, `/frontend/us-company/radar-view-model.js`, and `/frontend/us-company/radar-action-controller.js` return HTTP 200 from the dev server.

## Phase 7: Compatibility Cleanup

Goal: remove temporary bridges after the new module is stable.

Tasks:
- Remove legacy `/api/us-company-radar/*` or keep explicit redirects if needed.
- Remove compatibility `us-company-radar/*` re-exports.
- Remove `wiki_us_company_entries`.
- Remove legacy reads from `wiki_entries`.
- Remove ordinary company US exclusion logic.

Tests:
- Full targeted US module test suite.
- Ordinary company directory tests.
- API router tests.

Status: completed for the cleanup scope in this plan. The US frontend module calls only the `/api/us-company/*` endpoints. `GET /api/us-company/directory` is independent from radar admin state and reads `wiki_us_companies` through `us-company/directory-service.js`. Legacy `/api/us-company-radar/*` routes have been removed. US radar service implementations now live under `us-company/`; the old `us-company-radar/*` compatibility re-exports have been removed. Runtime code no longer reads or writes `wiki_us_company_entries`; schema migration backfills through that transition table and drops it afterward. Ordinary company directory/type-filter logic no longer contains US-specific exclusion rules; server client-state reads filter legacy US entries using `wiki_us_companies.legacy_entry_id`.

Verification:
- `node --test tests/us-company-radar-view.test.js tests/us-company-radar-view-model.test.js tests/us-company-radar-action-controller.test.js tests/us-company-frontend-module.test.js`
- `node --test tests/us-company-radar-action-controller.test.js tests/us-company-frontend-module.test.js tests/api-router.test.js --test-name-pattern "US company|US radar|api router exposes US"`
- `node --test tests/us-company-directory-service.test.js tests/us-company-detail-service.test.js tests/us-company-radar.test.js tests/api-router.test.js --test-name-pattern "US company|US radar|api router exposes US|US directory"`
- `node --test tests/postgres-state-read-store-us-company.test.js tests/us-company-directory-service.test.js tests/us-company-detail-service.test.js tests/us-company-ingest-service.test.js tests/us-company-frontend-module.test.js tests/us-company-radar.test.js tests/us-company-radar-view.test.js tests/us-company-radar-view-model.test.js tests/us-company-radar-action-controller.test.js tests/us-company-module-boundary.test.js tests/api-router.test.js tests/wiki-directory-query-service.test.js tests/company-directory-model.test.js tests/app-view-model.test.js --test-name-pattern "US company|US radar|api router exposes US|native detail|US 公司|US directory|state reader|wiki directory|app view|company"`
- Local schema verification: `wiki_us_company_entries` is absent after running `sql/postgres-wiki-core.sql`; `wiki_us_companies` has 5 rows, `wiki_us_company_sources` has 12 rows, and `wiki_us_company_versions` has 5 rows.
- Runtime verification: restarted `./start.sh`; US company radar worker started and reported `没有待处理候选。`
