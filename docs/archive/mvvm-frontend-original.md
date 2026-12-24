---
Status: Superseded
Archived: 2026-07-19
Replacement: ../architecture/mvvm-frontend.md
---

# Frontend MVVM Architecture Requirement

## Requirement

All new frontend work and frontend refactors must follow Model-View-ViewModel boundaries.

- Model modules own persisted data access, backend API data shape normalization, and pure domain rules. They must not touch the DOM.
- ViewModel modules own page/UI state, user-intent state mutations, hydration status, pending flags, selection state, route-facing state, and derived presentation data. They must not touch the DOM directly.
- View modules own DOM markup composition, rendering, focus/scroll restoration, and event target metadata. They read ViewModel data and send user intent to controllers or ViewModels.
- Controller modules own browser/API orchestration, async workflows, event-action composition, and coordination between Views and ViewModels. Controllers should keep state mutations delegated to ViewModels where practical.
- `app.js` is only a compatibility and wiring layer. Do not add new derived state calculations, browser storage logic, route orchestration, feature action orchestration, page lifecycle control, or large DOM composition to `app.js`.

Use this document as a review checklist: if a frontend change adds state ownership or derived display data outside a ViewModel, or DOM rendering inside a ViewModel, it should be rejected or moved before merge.

## Goal

Move frontend state ownership out of ad hoc DOM render functions and into ViewModel modules. The existing DOM functions remain as Views during migration, while ViewModels own UI state, route state, and derived presentation data.

## Layers

- Model: persisted wiki state from `state-client.js` and backend APIs.
- ViewModel: browser-side modules under `frontend/*-view-model.js`. They expose mutations and computed view data, but do not touch the DOM.
- View: existing render modules and DOM event binding. Views read ViewModel data and dispatch user intents back to controllers/ViewModels.

## Current Entry Point

`frontend/app-view-model.js` is the root ViewModel. It currently owns:

- Route UI state: current view, selected entry, selected draft, directory filters.
- Backend connectivity/hydration status and current audit event list.
- Derived shell data: metrics, type filter counts, watch entries.
- Navigation mutations: wiki home, type route, company directory route, entry route, draft route.
- Deferred app render flag while text selection is active.

`frontend/wiki-directory-view-model.js` owns Wiki directory presentation data. It currently owns:

- Home directory counts.
- Non-company type directory filtering and sorting.
- Company taxonomy directory data, card preview data, counts, filtering, pagination, and list filter mutations.
- Company directory route display state for category, layout, and page.

`frontend/wiki-directory-view.js` owns Wiki directory DOM composition. It currently owns:

- Wiki home, type directory, company category, company list, filter, row, and pagination markup.
- Directory breadcrumb/action data attributes used by `frontend/app-events.js`.
- Company directory layout branching between category cards, level-two categories, and paginated company lists.

`frontend/entry-detail-view-model.js` owns entry detail presentation data. It currently owns:

- Selected entry lookup and live-update composition.
- Entry live field update state from background job progress events.
- Inline edit target state for entry fields and sections.
- Entry detail source hydration status and cached payloads.
- Entry source pending URL inputs and dirty-source flags.
- Deferred render flag while entry detail editing is active.
- Markdown report render metadata derived from linked Open Deep Research sources.
- Visible section selection.
- Entry source rows, source tabs, source type filtering, and source filter mutations.

`frontend/entry-detail-controller.js` owns entry detail view composition and detail hydration orchestration. It currently owns:

- Entry article shell composition for the existing DOM view.
- Entry detail on-demand hydrate, cached detail restore, and hydrated entry/source payload merging.
- Delegation to `frontend/entry-detail-company-view.js` for company evidence, relation graph shell, and timeline markup.

`frontend/entry-detail-page-controller.js` owns the entry detail page render lifecycle. It currently owns:

- Entry detail page rendering, missing/loading states, and global search handoff.
- Entry detail render deferral while text selection or editor focus is active.
- Entry QA focus/scroll preservation around entry detail rerenders.
- Article panel mode switching for read-only research reports.

`frontend/entry-source-view.js` owns entry source DOM composition and source display identifiers. It currently owns:

- Entry source trace panel, tabs, rows, chips, source add form, and citation reference markup.
- Entry/source reference code generation and source row anchors.
- Source title clipping and source form URL input composition.

`frontend/entry-qa-view.js` owns entry-scoped QA DOM composition. It currently owns:

- Floating entry QA panel, answer history, citations, audit panel, and retrieval trace markup.
- Entry QA input focus capture/restore, answer scroll preservation, and local float replacement.

`frontend/entry-shared-model.js` owns shared entry helper rules that are used by views/controllers. It currently owns:

- Company alias parsing/formatting and company lookup normalization.
- Research report body cleanup and read-only report detection.
- Citation/source URL helpers, QA citation de-duplication, source warning detection, and archive relative path normalization.

`frontend/research-graph-renderer.js` owns research graph canvas lifecycle and Cytoscape coordination. It currently owns:

- Graph container discovery and mutation observation.
- Cytoscape element construction, layout controls, and node tap handling.
- Delegation to `frontend/research-graph-api-client.js` for graph/candidate network calls.
- Delegation to `frontend/research-graph-view.js` for candidate cards, inspector actions, and status DOM.

`frontend/qa-view.js`, `frontend/sources-view.js`, and `frontend/pipeline-view.js` are Views. They must keep pure `render...Html` functions separate from DOM mounting functions so QA answers, sources, and pipeline rows can be tested without a browser DOM. Source archive network reads must stay outside `frontend/sources-view.js`; the View only renders loading, content, and error dialog states.

`frontend/ingest-view-model.js` owns ingest presentation state. It currently owns:

- Ingest form mode configuration for company ingest and research report ingest.
- Industry research template normalization and display labels.
- Ingest form validation and submit status text.
- Pending job card creation for ingest, regenerate, and lint research flows.
- Pending job state and lifecycle mutations: stage updates, backend progress previews, failure, cancellation, and clear.
- Background job status progress events for restart recovery, expiration, and polling retry states.

`frontend/background-job-controller.js` owns background job polling orchestration. It currently owns:

- Job status polling and retry scheduling.
- Running/completed/missing/cancelled job response handling.
- Network retry behavior for background job submission endpoints.
- Delegation back into ViewModels for pending-job display state and live entry progress.

`frontend/ingest-action-controller.js` owns ingest and regeneration actions. It currently owns:

- Company and research report ingest submission orchestration.
- Backend ingest payload construction, local fallback handoff, and post-submit cleanup.
- Entry regeneration and missing-job restart orchestration.
- Existing-entry lookup for ingest requests, including company alias matching.
- Regeneration client-source collection.
- Company research draft generation action orchestration.

`frontend/ingest-support-controller.js` owns ingest support utilities that need browser APIs. It currently owns:

- Uploader localStorage cache load, remember, suggestion render, and input hydration.
- Pending job cancellation API call.
- User-facing failure-message sanitization for HTML and remote gateway errors.

`frontend/ingest-events-controller.js` owns ingest-specific DOM events. It currently owns:

- Upload drop-zone file handling and browser file-navigation prevention.
- Upload file summary rendering.
- Ingest textarea character counters.

`frontend/local-draft-model.js` owns browser-local fallback draft derivation. It currently owns:

- Local fallback type/title/summary inference.
- Local fallback section construction.
- Local fallback investment-field inference.

`frontend/local-draft-controller.js` owns browser-local fallback draft persistence. It currently owns:

- Browser-local source, draft, and pipeline row creation from uploaded or pasted material.
- Post-create draft selection delegation.

`frontend/review-view-model.js` owns review workspace presentation data. It currently owns:

- Pending job and draft list composition.
- Selected draft fallback and selection mutation.
- Draft selection after approval, rejection, auto-fix, backend hydration, and completed background jobs.
- Draft source evidence checks used before publishing a draft.
- Published-entry lookup for draft-not-found recovery, including Deep Research draft title normalization.
- Pure draft approval plans for local publish fallback, covering existing-entry updates and new-entry creation.
- Post-approval source and pipeline state derivation for local publish fallback.
- Draft rejection source-state derivation for local fallback.
- Draft edit model data: normalized company intro, visible sections, and public page sources.

`frontend/review-action-controller.js` owns review workspace actions. It currently owns:

- Draft approval orchestration, including backend approve and browser-local fallback.
- Draft auto-fix orchestration.
- Draft rejection orchestration, including backend reject and browser-local fallback.
- Post-action navigation and ViewModel selection updates.

`frontend/entry-edit-controller.js` owns published-entry editing actions. It currently owns:

- Full entry editor form rendering handoff and editor mount callbacks.
- Draft form and section-editor value extraction for review publish actions.
- Inline entry field/section save orchestration.
- Full published-entry edit save orchestration and backend update payloads.

`frontend/entry-action-controller.js` owns published-entry non-edit actions. It currently owns:

- Inline edit mode start/cancel orchestration.
- PDF and Markdown download navigation.
- Published entry deletion, including browser-local fallback state cleanup.
- Manual entry creation from the entry dialog.

`frontend/rich-text-editor-controller.js` owns rich text editor mounting and synchronization. It currently owns:

- Draft and published-entry company intro editor mounting.
- Draft and published-entry generic section editor mounting.
- Company intro hidden-input to section-summary synchronization.
- Textarea fallback rendering when the TipTap editor runtime is unavailable or fails to mount.

`frontend/financing-radar-view-model.js` owns financing radar presentation state. It currently owns:

- Status fallback data from runtime config and lightweight app state.
- Hydration state and action result state for scan/config/retry operations.
- Runtime financing radar config sync after status and action responses.

`frontend/financing-radar-action-controller.js` owns financing radar actions. It currently owns:

- Radar status hydration orchestration.
- Radar config form read and save orchestration.
- Radar scan/retry/action API orchestration.

`frontend/admin-view-model.js` owns admin presentation state during migration. It currently owns:

- Wiki lint status hydration state and lint status merging.
- Runtime admin data state: server info, model config, runtime config, token usage, and Feishu test result.
- Company taxonomy editor feedback message.
- Runtime config test results and unsaved config draft state.
- Deferred render flags for admin config and user management editing.

`frontend/admin-action-controller.js` owns admin page actions. It currently owns:

- Company taxonomy save/reset orchestration.
- Runtime config action delegation and config-draft tracking.
- Wiki lint run/apply/mode action orchestration.

`frontend/admin-render-controller.js` owns admin render deferral checks. It currently owns:

- Runtime config draft preservation checks while admin inputs are focused.
- Deferred admin config render flushing after input blur.
- Deferred user-management render flushing after input blur.

`frontend/auth-view-model.js` owns auth and user-management presentation state. It currently owns:

- Current auth state, authenticated user, and loaded user list.
- Auth/user action pending flags.
- User-management form draft values.

`frontend/qa-view-model.js` owns global QA presentation state. It currently owns:

- Global QA answer result.
- Global QA conversation messages used by the QA view and controller.
- Entry-scoped QA panel state and per-entry conversation history.

`frontend/app-shell-controller.js` owns app shell orchestration. It currently owns:

- Server state hydration orchestration.
- Root render orchestration and active-view dispatch.
- View switching, shell active-state updates, and app render deferral delegation.

`frontend/app-route-controller.js` owns route orchestration. It currently owns:

- URL query synchronization for active view, Wiki directory filters, selected entries, and selected drafts.
- URL route application during startup and browser history navigation.
- Completed background-job entry route selection.
- Wiki route rendering handoff into the app shell.

`frontend/app-actions-controller.js` owns app-level event action composition. It currently owns:

- Top-level view switching and Wiki directory navigation actions used by `frontend/app-events.js`.
- Entry/search result opening, draft selection, directory layout/page changes, seed-state reset, and render-time directory page normalization.
- Delegation of feature-specific actions to their existing controllers without expanding `app.js`.

`frontend/app-dashboard-view.js` owns shell dashboard DOM composition. It currently owns:

- Backend status, metrics, type filters, watch list, and token usage summary markup.

`frontend/app-residual-action-controller.js` owns remaining app-level actions that do not belong to a feature controller yet. It currently owns:

- Opening the ingest workspace for company or industry report flows.
- Wiki lint research handoff into a background job and review selection.

`app.js` still hosts compatibility wrappers, controller wiring, and shared low-level render helpers such as icons and breadcrumbs. New work should avoid adding derived state calculations, browser storage logic, route logic, event action orchestration, directory DOM composition, rich text editor mounting, entry source rendering, entry QA rendering, or entry detail lifecycle control to `app.js`; add them to a page ViewModel, model, view, or controller instead.

## Migration Order

1. App shell and route state. Completed. Root render, hydration, active-view dispatch, and view switching now live in `frontend/app-shell-controller.js`; route URL orchestration now lives in `frontend/app-route-controller.js`; route UI state remains in `frontend/app-view-model.js`.
2. Wiki directory. Completed. Directory presentation state now lives in `frontend/wiki-directory-view-model.js`; directory DOM composition now lives in `frontend/wiki-directory-view.js`; company category text and current-stage derivation now live in `frontend/company-directory-model.js`.
3. Entry detail selection, source tabs, research graph, and entry QA. Completed for lifecycle/API boundaries. Entry detail hydration and payload merge now live in `frontend/entry-detail-controller.js`; page render lifecycle now lives in `frontend/entry-detail-page-controller.js`; company evidence/timeline markup now lives in `frontend/entry-detail-company-view.js`; source trace rendering now lives in `frontend/entry-source-view.js`; entry-scoped QA rendering and local float replacement now lives in `frontend/entry-qa-view.js`; shared entry helper rules now live in `frontend/entry-shared-model.js`; research graph API calls and DOM fragments are split into `frontend/research-graph-api-client.js` and `frontend/research-graph-view.js`.
4. Ingest form and background job progress. Completed. Ingest, research, regenerate actions, support utilities, and local fallback draft persistence now live in ingest/local-draft controllers and models.
5. Review workspace. Completed. Draft list, pending state, draft actions, and editor form extraction are owned by ViewModels/controllers.
6. Financing radar. Completed. Financing radar status hydration, config save, and run/retry actions now live in `frontend/financing-radar-action-controller.js`.
7. Admin/runtime configuration pages. Completed for actions and top-level panel mounting. Runtime config actions, taxonomy actions, Wiki lint actions, and render deferral helpers now live in admin controllers/ViewModels; admin config panel rendering is exposed as pure view output before DOM mounting.
8. App event binding and rich text editors. Completed. App-level event action composition now lives in `frontend/app-actions-controller.js`; ingest-specific upload and textarea DOM events now live in `frontend/ingest-events-controller.js`; rich text editor mount/sync logic now lives in `frontend/rich-text-editor-controller.js`.
9. App dashboard and remaining app-level actions. Completed. Shell dashboard markup now lives in `frontend/app-dashboard-view.js`; remaining lint-research and ingest-open actions now live in `frontend/app-residual-action-controller.js`.

Each migration should keep the same DOM and CSS unless the feature request is explicitly about UI.
