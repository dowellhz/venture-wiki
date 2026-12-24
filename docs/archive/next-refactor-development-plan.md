---
Status: Superseded
Archived: 2026-07-03
SupersededBy: GitHub issue backlog
ArchiveReason: Refactor work is now tracked as GitHub issues rather than a loose docs plan.
---

# Next Refactor Development Plan

This plan tracks the next six refactor tasks. Each task must be implemented in order, verified with the listed tests, and committed before moving to the next task.

## 1. Split More API Router Groups

Goal: keep `routes/api-router.js` as route composition, not a large endpoint implementation file.

Scope:
- Extract one low-coupling route group first.
- Prefer system/status or runtime/config routes because they have small dependencies.
- Keep request paths, response shapes, auth behavior, and audit names unchanged.

Tests:
- `node --test tests/api-router.test.js`
- `npm run check:syntax`

Commit condition:
- A coherent route group lives in its own route module.
- Existing API router tests pass.

## 2. Split Postgres Store Boundaries

Goal: reduce `storage/postgres/postgres-wiki-store.js` by moving stable helper groups out of the main store factory.

Scope:
- Start with pure client-state compaction helpers or lint/radar helper builders.
- Avoid changing SQL behavior or transaction boundaries in the first pass.
- Preserve all exported store method names.

Tests:
- `node --test tests/postgres-backed-state-access.test.js tests/wiki-repository-v2.test.js`
- `node --test tests/api-router.test.js`
- `npm run check:syntax`

Commit condition:
- A helper group is extracted without changing store behavior.

## 3. Split Person Detail Rendering

Goal: move more person-only rendering out of `frontend/entry-detail-controller.js`.

Scope:
- Extract profile, history, or fact-list rendering into focused frontend modules.
- Preserve CSS class names, data attributes, and DOM structure.
- Keep `entry-detail-controller` responsible for orchestration.

Tests:
- `node --test tests/entry-detail-controller.test.js`
- `node --test tests/person-frontend-modules.test.js tests/person-fact-model.test.js`
- `npm run check:syntax`

Commit condition:
- One more person-only rendering group is moved out of the controller.

## 4. Split Frontend Formatters

Goal: reduce `frontend/formatters.js` by extracting pure formatting rules into focused modules.

Scope:
- Start with structured company intro formatting or markdown/table formatting.
- Keep the `window.WikiFormatters` public API stable.
- Add direct tests for the extracted formatter module.

Tests:
- `node --test tests/frontend-formatters.test.js`
- `node --test tests/person-frontend-modules.test.js`
- `npm run check:syntax`

Commit condition:
- Extracted formatter functions are tested directly or through existing formatter tests.

## 5. Centralize Remaining Full-State Fallback Audits

Goal: use the shared fallback audit helper consistently where modules still emit direct `state.full_state_*_fallback` events.

Scope:
- Replace direct fallback audit emissions in one small group.
- Do not remove fallback behavior unless a targeted store path already exists.
- Keep specialized non-generic audit events such as `draft.approve.full_state_write` unchanged unless there is a clear shared helper.

Tests:
- `node --test tests/state-fallback-audit-service.test.js tests/qa-service.test.js tests/feishu-connector.test.js`
- `node --test tests/api-router.test.js tests/entry-version-api-service.test.js`
- `npm run check:syntax`

Commit condition:
- Remaining direct generic fallback audit emissions are reduced.

## 6. Finish Directory State Naming Cleanup

Goal: make generic directory state the only internal representation while preserving external company-directory event compatibility.

Scope:
- Prefer `directoryLevel1`, `directoryLevel2`, `directoryLayout`, and `directoryPage` in internal reads.
- Keep compatibility wrappers for existing DOM event names.
- Update tests to assert canonical state first.

Tests:
- `node --test tests/app-route-controller.test.js tests/app-view-model.test.js tests/wiki-directory-view-model.test.js`
- `node --test tests/app-actions-controller.test.js tests/company-directory-page-controller.test.js`
- `npm run check:syntax`

Commit condition:
- Internal route and view-model state reads no longer need legacy names except compatibility boundaries.

## Operating Rules

- Run the task-specific tests and `npm run check:syntax` before each task commit.
- Keep commits small and named after the refactor boundary.
- Do not deploy during this sequence unless explicitly requested.
- Do not weaken assertions to make refactors pass.
