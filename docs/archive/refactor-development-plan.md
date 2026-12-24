---
Status: Superseded
Archived: 2026-07-03
SupersededBy: GitHub issue backlog
ArchiveReason: Older refactor sequence is superseded by current issue-based planning.
---

# Refactor Development Plan

This plan tracks the next six refactor tasks. Each task should be completed in a small, reviewable commit after its listed tests pass.

## 1. Slim `frontend/app.js`

Goal: keep `frontend/app.js` as the composition and bootstrapping layer, moving thin workflow wrappers into focused controllers.

Scope:
- Move related proxy functions out of `app.js` only when an existing controller already owns the behavior.
- Prefer wiring existing controllers over adding new abstractions.
- Avoid changing route names, DOM selectors, or public API contracts.

Initial target:
- Extract the remaining QA wrapper surface into the existing QA controller/view-model boundary.
- Keep backward-compatible globals in `app.js` only as thin delegation where tests still rely on them.

Tests:
- `node --test tests/qa-controller.test.js tests/qa-view-model.test.js tests/qa-view.test.js`
- `node --test tests/app-events.test.js tests/app-view-model.test.js`
- `npm run check:syntax`

Commit condition:
- `frontend/app.js` line count decreases or loses a coherent wrapper group.
- No functional test snapshot changes unless caused by an intentional behavior-preserving relocation.

## 2. Split Person Detail Rendering

Goal: reduce `frontend/entry-detail-controller.js` by moving person-only rendering into focused view modules.

Scope:
- Extract person profile, person history, and person fact rendering in separate passes.
- Keep the entry detail controller responsible for orchestration, hydration, and mixed company/person article structure.
- Preserve existing HTML class names and data attributes.

Tests:
- `node --test tests/entry-detail-controller.test.js`
- `node --test tests/person-frontend-modules.test.js tests/person-fact-model.test.js`
- `npm run check:syntax`

Commit condition:
- At least one person-only rendering group is moved out of `entry-detail-controller.js`.
- Existing person detail tests continue to pass without broad fixture rewrites.

## 3. Split `routes/api-router.js`

Goal: turn `routes/api-router.js` into a route composition layer instead of one large route implementation file.

Scope:
- Start with low-coupling route groups such as token usage, system status, or research graph endpoints.
- Move handlers with their helper functions when possible.
- Keep shared request/response helpers in the router or a small route utility module.

Tests:
- `node --test tests/api-router.test.js`
- Domain tests for moved routes, for example `tests/token-usage-service.test.js` or `tests/research-graph-service.test.js`.
- `npm run check:syntax`

Commit condition:
- One coherent route group is extracted.
- `tests/api-router.test.js` remains green.

## 4. Split `ai/model-analysis-service.js`

Goal: isolate model transport/retry concerns from company field generation and local normalization logic.

Scope:
- Extract generic JSON model call, retry, timeout, and prompt tracing helpers first.
- Leave company-specific prompt and field strategy logic in place until transport extraction is stable.
- Keep audit event names and progress messages stable.

Tests:
- `node --test tests/model-analysis-service.test.js tests/wiki-analysis-prompt.test.js`
- `node --test tests/ingest-service.test.js` when ingest-facing behavior is touched.
- `npm run check:syntax`

Commit condition:
- Transport/retry helpers are isolated with no behavior change.
- Existing model-analysis tests pass without weakening assertions.

## 5. Clean Full-State Fallback Boundaries

Goal: centralize legacy full-state fallback behavior so business modules do not each implement their own fallback reads and writes.

Scope:
- Inventory current `full_state_read_fallback` and `full_state_write_fallback` audit emitters before editing.
- Extract shared fallback adapters only after identifying duplicated patterns.
- Do not remove a fallback path until a targeted repository-backed path exists and tests cover it.

Tests:
- `node --test tests/api-router.test.js tests/entry-version-api-service.test.js tests/person-enrichment-service.test.js`
- `node --test tests/postgres-backed-state-access.test.js tests/wiki-repository-v2.test.js`
- `npm run check:syntax`

Commit condition:
- A duplicated fallback path is centralized or a dead fallback is removed with test coverage.
- Audit event behavior remains visible in tests where expected.

## 6. Rename Directory UI State

Goal: replace company-specific route state names with generic directory route state names.

Scope:
- Migrate `companyDirectoryLevel1`, `companyDirectoryLevel2`, and `companyDirectoryPage` toward `directoryLevel1`, `directoryLevel2`, and `directoryPage`.
- Keep temporary compatibility accessors during migration.
- Update URL sync, app route controller, wiki directory view model, and tests in one controlled pass.

Tests:
- `node --test tests/app-route-controller.test.js tests/app-view-model.test.js tests/wiki-directory-view-model.test.js`
- `node --test tests/app-actions-controller.test.js tests/company-directory-page-controller.test.js`
- `npm run check:syntax`

Commit condition:
- Generic state names become the canonical internal representation.
- Company and person directory pagination still restore correctly from route state and breadcrumbs.

## Operating Rules

- Complete tasks in order unless a blocker is discovered.
- Before each commit, run the task-specific tests and `npm run check:syntax`.
- Use small commits with messages that name the refactor boundary.
- Avoid broad formatting-only changes.
- Do not deploy as part of these refactor commits unless explicitly requested.
