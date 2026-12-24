# Changelog

All notable project changes should be recorded in this file.

## Unreleased

### Added

- Added local Compose startup with isolated PostgreSQL, first-admin initialization and persistent volumes.
- Added a public source export with generated artwork, third-party notices and checks for private files.
- Extended database CI, restricted external smoke runs to explicitly configured private repositories and refreshed production dependencies.

- Added eight read-only OAuth MCP research tools for published entity and financing-report catalogs, company sections, bounded batch reads, source references, similar companies, and day-dated funding-projection lists/counts. Retained search/fetch compatibility; funding responses state their coverage and do not invent monetary totals or announcement dates.

### Changed

- Simplified administrator settings by keeping model provider/name controls primary, collapsing connection credentials and company taxonomy editing, and using one model save action.
- Limited the review inbox to work with a live handling path; stale relation/lint items and terminal draft history are no longer included in its list or counters.
- Hid relation cards whose target has no supported detail route, preventing non-interactive funding-event nodes from appearing as unexplained subject relationships.
- Removed the relationship-review/quality panel and its unused hydration, controller, view-state, refresh action, and frontend bundle modules from the admin configuration page; background automatic relation adjudication and audit history remain active.
- Replaced manual review of AI-extracted content-relation candidates with auditable automatic adjudication: ordinary relations require at least 90% confidence and one verifiable quote, while competitor and named-customer relations require at least 95% confidence and two distinct quotes; unresolved, weak, duplicate-evidence, and stale candidates are automatically rejected.
- Removed AI-extracted relation candidates from the manual review inbox and admin action list while retaining relationship quality metrics, refresh controls, user correction feedback, and backend audit history.

### Fixed

- Decode overseas radar candidate JSON once into a materialized operational projection before status and workflow aggregation, preventing repeated expansion of retained evidence from consuming database connections.
- Restored CN radar evidence hydration and identity searches by injecting the regional search port into the worker, reusing the current Chromium runtime and existing candidate checkpoints/retry budgets.
- Indexed radar entry bindings and lint keyset pagination, and used validated finding target projections so background repair scans no longer repeatedly expand all retained candidate evidence while holding database connections.
- Wired the ingest worker to the shared crawler page runtime with injected Chromium, and closed both browser runtimes during shutdown so page-rendering fallback no longer fails with an unconfigured renderer.
- Re-evaluated legacy overseas publish-ready candidates when current source correction blocks execution, repaired stale statuses even when the decision revision matches, and updated the vulnerable fast-uri transitive dependency to 3.1.7.
- Added durable, leased checkpoints and bounded retries for overseas radar generation and source supplements; retained partial drafts, separated discovery from queued generation, and prevented stale snapshot writes from regressing completed work.
- Added targeted recovery budgets and evidence traces for Chinese radar drafts, truthful candidate status and delivery readiness, persistent business health alerts, crawler domain cooldowns, database pool metrics, and bounded HTTP body/concurrency handling.
- Made review-inbox actions explain their blocking reasons before navigation, limited drafts to explicit blocked/review states, and removed company-identity items that had no resolution screen.
- Fixed deferred model-provider rerenders so the model name and connection settings immediately follow the selected provider.
- Resolved role-specific model profiles when switching providers, so selecting OpenAI now renders and saves OpenAI model choices instead of falling back to DeepSeek.
- Auto-detects English prospectus text layers before selective OCR routing, so readable HKEX filings are parsed directly instead of being misclassified as missing Chinese text; short trailing covers are skipped without invoking Docling.
- Deterministically fetches URLs embedded in industry-research requests before model generation, uses GitHub repository APIs for README, tree, commit, release, issue, and contributor evidence, persists fetch provenance with archived sources, and blocks automatic publication when no real page content can be verified.
- Routed ingest-worker material processing through the targeted Postgres ingest repository, preventing financing-radar and manual background jobs from silently reading and writing full-state snapshots.
- Kept industry and other remote directory routes in a loading state during a full-page refresh instead of briefly rendering the local empty-directory message before hydration.
- Separated AI compute hardware, foundation models, model-serving infrastructure, and AI applications into distinct market layers; broad categories and generic terms no longer make model or speech companies similar to AI-chip companies, while strong exact product lanes remain recommendable.
- Required exact product sub-lane or explicit competitor evidence for high company similarity, capped broad-text matches at 55%, filtered generic overlap terms and downstream GPU mentions, and preserved competitor-first ordering so GPU companies no longer rank behind unrelated optoelectronic or optical-interconnect chip companies.
- Batched full-corpus legacy company and source-link audits, corrected dry-run governance to report planned repairs separately from applied writes, backfilled 60 missing reverse source links across 50 entries, and made scheduled observations enforce zero repairable debt over up to 5000 records.
- Prevented financing-radar Feishu attachments from being sent more than once by moving notification claims to an atomic Postgres table keyed uniquely by job and normalized company, seeding historical claims before notification, and excluding radar metadata from ordinary full-state synchronization.
- 修复 US 雷达候选合并后当前门禁决策丢失、导致已成功整理的候选无法继续补充材料的问题；统一从当前字段和历史决策恢复最新有效判断，并由 worker 自动治理存量状态。
- 修复 US 雷达 JSONB 清洗器把当前决策与历史数组共享的对象误判为循环引用、从而把当前决策持久化为 `null` 的问题。
- Stopped copying US company core-business text into the product-and-services field, retained independently sourced product content, and hid the first-level product section when the structured company introduction already covers it.
- Aligned US company detail visibility with Chinese companies by hiding empty or placeholder sections and deduplicating sections already covered by the structured company introduction, while retaining the 14-section storage contract.
- Rejected truncated company summaries containing leaked numbered section headings and restored a clean company definition from canonical intro or business fields.

## 1.8.0 (2026-07-16)

### Changed

- Replaced company-specific Anthropic terms in US profile refresh queries with generic business, product, leadership, competition, and risk intents, and retained relevant official About and product pages as evidence.

### Fixed

- Restored all 14 US company core sections in native detail responses and rendering, made missing evidence explicit, kept stored viewpoints visible, and projected canonical directory classification into the investment-field section.
- Added a dry-run-first, versioned backfill for historical US companies whose canonical directory classification had not been copied into their investment-field data.
- Rendered structured financing-history sections even when their legacy text field is empty, restricted company stage to financing or listing stages instead of product states such as clinical stage, and derived it from the latest confirmed financing round.
- Preserved Chinese and overseas company financing fields when single-field grouped model responses use the direct field schema, aligned grouped financing prompts with their required wrapper, and routed English funding evidence into financing extraction and continuity checks.

## 1.7.0 (2026-07-15)

### Changed

- Removed the legacy search provider, health monitor, runtime settings, and environment variables; generic Chinese search now uses Chromium Search exclusively.
- Simplified Chromium Search settings by keeping routine engine controls visible and moving service addresses, limits, and scheduling parameters into a collapsed advanced section.

### Fixed

- Kept Postgres company taxonomy counts in every lightweight core-state hydration so category cards no longer fall back to zero after initially showing server totals.

## 1.6.0 (2026-07-15)

### Fixed

- Kept the complete default company taxonomy when applying a scoped category addition without an existing persisted taxonomy configuration.

## 1.5.0 (2026-07-15)

### Changed

- Separated search settings into routing, startup-site, Chromium, AI web-search, and Deep Research source groups.
- Kept unset search environment values visibly unconfigured instead of presenting runtime defaults as saved settings.
- Expanded the quantum-technology directory into computing, communications and security, sensing and measurement, and enabling infrastructure subcategories.

### Fixed

- Preserved server-side company taxonomy counts in the lightweight directory UI and mapped quantum-security businesses such as QRNG and quantum cryptography into the quantum-technology directory.
- Recorded `main` rather than a coincident release tag in production deployment metadata when deploying from the main branch.
- Classified Startpage CAPTCHA block pages immediately instead of waiting for result selectors and reporting them as timeouts.

## 1.4.0 (2026-07-15)

### Added

- Added an independent Playwright/Chromium search service that aggregates Bing, Brave, and Startpage behind a stable JSON contract while keeping the overseas radar on its dedicated English Bing path.
- Added engine capability contracts, typed failures, circuit breaking, request budgets, execution queues, explicit result processing, weighted fusion, short-lived caching, request coalescing, autocomplete, and typed evidence results.
- Added per-engine Chromium search configuration and health controls to the main settings page, including controlled probes, bounded metrics, and an authenticated OpenMetrics endpoint.

### Changed
- Renamed the industry add action from `增加行业` to `研究报告`.
- Raised the enforced branch coverage threshold from 75% to 80% after expanding behavior-focused coverage to more than 82% across ingest, entry workflow, runtime configuration, source evidence, and overseas company services.
- Made Postgres file snapshots and mirror writes explicit disaster-recovery options, preventing server and worker startup from reading `state.json` by default.
- Split the ingest worker into a lightweight queue runtime and an on-demand processing runtime so idle workers do not load AI, crawler, RAG, and document-processing dependencies.
- Moved company, person, and industry directory listing to Postgres-side filtering and pagination, with type-specific readers for duplicate-person workers.
- Replaced full company and overseas-company directory/reference reads with compact Postgres projections, and moved period and historical token totals to database aggregation.

### Fixed
- Evaluated Chinese financing-radar manual evidence as a durable multi-source bundle, rejected wait/login pages, preserved evidence across later URL submissions, and allowed structured business and financing facts to re-enter automatic ingestion.
- Counted deterministic legacy repairs once in governance debt metrics instead of adding the repair subset twice.
- Added a company-profile backfill for stale weak company-name evidence, preserving weak status when linked sources remain insufficient.
- Kept the legacy governance observation database pool open until asynchronous audits finish and treated unmet retirement gates separately from execution failure.
- Restored person directory queries after core-state compaction by routing person lists and their specialized renderer through the paginated Postgres directory API, making every person navigation action and direct deep link trigger remote hydration, and requiring the directory smoke to observe real person rows.
- Kept the industry research proxy listening while the ingest worker runtime is cold, failed closed instead of running crawler fallbacks in the HTTP server, and isolated synchronous HTML fallback parsing behind a hard worker-thread timeout.
- Replaced full wiki-state hydration during job-status polling with a bounded Postgres query for matching person entries, preventing repeated polling from growing server memory.
- Prevented draft auto-fix from treating regenerated quality timestamps as content changes, avoiding redundant repository writes and audit events.
- Kept the highlighted Wiki navigation category synchronized with partial directory and entry navigation.
- Prevented login, core-state hydration, directory pagination, draft approval, and company duplicate matching from loading every wiki entry JSON into the HTTP server.

## 1.3.0 (2026-07-14)

### Changed

- Moved the industry `研究报告` category ahead of `论文解读` in the directory navigation.

## 1.2.0 (2026-07-14)

### Added

- Added the shared `量子科技 / 量子计算` directory category for Chinese and overseas companies.

### Fixed

- Preserved valid persisted company classifications when the shared taxonomy only adds new categories.

## 1.1.0 (2026-07-14)

### Added

- Added evidence-backed canonical directory classifications and a dry-run/apply backfill command for overseas companies.
- Added persisted company-region fields with auditable country, confidence, reason, evidence, and classifier metadata for Chinese and overseas company records.
- Added a repeatable backfill command for existing company-region data.
- Added source-backed semantic review for historical overseas financing events and investor entity types.
- Added bounded US radar enrichment leases, retries, timeout recovery, and blocking-reason metrics for stalled candidates.

### Changed

- Unified overseas directory categories with the shared company taxonomy and made publishing persist a validated primary category.
- Renamed the fixed US navigation label to 海外 and expanded overseas express reports with financing entries whose persisted company region is overseas.
- Migrated weekly financing event, report, email, and research semantics from US to overseas while retaining compatibility with historical US inputs.
- Made remote deployment reject dirty, unpushed, and non-main revisions by default, run release checks, and record the deployed commit remotely.
- Automatically refresh classifier-owned company-region fields when headquarters or registration evidence changes, while preserving manually owned values.
- Excluded local generated outputs from Git and remote deployment sync.
- Cut the overseas financing runtime and Postgres boundary over to projection schema v3; legacy display sections are no longer accepted as funding facts.

### Fixed

- Prevented overseas directory rendering from inventing categories from free text, customer industries, financing context, or incidental technology mentions.
- Reconciled already-published US radar candidates, recovered stale enrichment runs, and archived exhausted evidence holds according to configurable retention rules.
- Centralized weekly-financing company-region classification and expanded structured headquarters resolution for Chinese provinces, international countries, and common city aliases.
- Normalized mixed overseas funding dates, excluded unsupported pending fields from published projections, and prevented investor prose from being stored as named entities during historical review.
- Preserved year-only funding precision, required exact source-backed date evidence for reviewed events, and prevented unknown investor types from downgrading stronger registry classifications.
- Isolated incomplete investor evidence to pending investor claims so verified financing dates, rounds, and amounts remain publishable without leaking unverified investor names.
- Included complete fetched Markdown in historical funding review materials so announcement dates removed by plain-text extraction remain available for exact evidence checks.
- Refreshed HTTP evidence during explicit historical review and merged it with stored source text, preventing stale cached extraction from masking newly available publication dates.
- Preserved publication dates from standard HTML metadata in public-page fetch results and supplied them as exact funding-review evidence.
- Supported escaped application payload publication fields such as `publishedOn`, used by modern rendered announcement pages.
- Restricted the investor registry to projection-eligible entities, removed event-level roles from entity metadata, and added a repeatable registry reconciliation command.

## 1.0.0 (2026-07-13)

### Added

- Added real P1/P2 smoke selection through an explicit E2E mode, plus expanded branch tests for profile refresh, complex profile generation, workers, search, Markdown ingest, versioning and profile rebuilds.

### Changed

- Raised the enforced branch coverage threshold from 72% to 75% without narrowing the measured production scope.

### Fixed

- Made the PDF download smoke resilient to slow DOM readiness while retaining an explicit detail-ready assertion.
- Fixed atomic batch version recording, nullable US search records, trailing search snippets and Symbol-key audited service methods.

## 0.4.0 (2026-07-12)

### Fixed

- Restored frontend shell initialization by loading the ingest pending-state dependency before its view model.
- Added manifest-wide dependency-order and library-initialization checks to prevent missing frontend globals from reaching deployment.

## 0.3.0 (2026-07-12)

### Changed

- Raised the enforced branch coverage threshold from 70% to 72% through direct tests for US profile analysis, Wiki Lint jobs, vector indexing, draft approval/merge, radar configuration, profile evidence/formatting/rebuild, and admin scan flows.

### Fixed

- Prevented malformed `null` rows from leaking into merged US company field evidence.
- Restored the online US company right-side detail view by loading its radar resource-access dependency before the view model in the generated frontend shell.

## 0.2.0 (2026-07-12)

### Added

- Added legal QA evaluation cases and `npm run eval:legal-qa` for repeatable retrieval, citation, trace, and answer-structure checks.
- Added expanded legal QA eval fixtures, aggregate retrieval metrics, and optional failed-case replay export.
- Added legal domain smoke coverage for static asset versions at the configured site’s `/?view=legal` and PDF export affordances.
- Added local-only smoke credential loading through `.env.smoke.local` for deploy-time UI smoke without committing secrets.
- Added repository Git hooks for syntax checks, source style checks, Conventional Commit validation, and full pre-push tests.
- Added engineering standards covering commit format, versioning, code style, testing strategy, and release flow.
- Added centralized runtime environment access so business modules use runtime configuration helpers instead of direct `process.env` reads.
- Added direct contract coverage for background jobs, legal document sessions, company-intro normalization, entry actions, model normalization, source hydration, runtime configuration, and frontend state collaborators.
- Added reviewed-sample accuracy, false-positive recovery, and audit observability for China-company classification.

### Changed

- Split legal retrieval scoring, retrieval observability, file indexing, vector maintenance, answer instructions, and local fallback answer generation into focused services.
- Split legal document CSS into focused layout and QA source modules and kept the generated shell style hash automatic.
- Split the remaining base frontend CSS into ordered source chunks below the 500-line module boundary.
- Deployments now run a lightweight legal domain static asset smoke after public health checks.
- Retired more full-state fallback paths for entry version mutations, wiki search, entry detail hydration, and client state writes.
- Retired direct full-state auth service reads and writes behind the dedicated auth state adapter.
- Retired the entry PDF bundle full-state fallback in favor of a targeted repository bundle reader.
- Retired QA service full-state fallback by requiring targeted QA state readers.
- Retired Feishu intent company hint full-state fallback in favor of a targeted company hint reader.
- Retired Feishu selection reply full-state reads behind injected company record lookup.
- Retired Feishu QA router full-state reads behind injected company record lookup.
- Retired entry source reference action full-state reads behind a local state adapter and targeted repository path.
- Retired entry delete and draft reject action full-state reads behind local state adapters and repository commands.
- Retired entry auto-fix draft full-state reads behind a local state adapter and targeted repository path.
- Retired entry approval finalize, approval quality gate, and regeneration auto-approval direct full-state writes behind a local state writer.
- Retired entry regeneration persistence full-state retry/replay reads and writes behind a local state adapter.
- Retired entry regeneration source hydration direct full-state writes behind a local state writer.
- Retired entry approval command direct full-state reads behind a local approval state adapter.
- Retired weekly financing service direct full-state reads and writes behind local adapters and targeted Postgres readers.
- Retired person duplicate judge and merge full-state reads in favor of targeted Postgres entry/client readers.
- Moved Auth file-state compatibility reads and writes into a local adapter so auth business access no longer owns full-state fallback.
- Moved financing radar auto-ingest job JSON fallback into a local adapter while keeping the job store on targeted Postgres job methods.
- Moved US company radar JSON fallback into a local adapter so the radar state service uses targeted Postgres/app-state paths.
- Moved Feishu connector full-state fallback auditing and reads into a local adapter so the connector entry no longer calls full-state directly.
- Moved financing radar worker state fallback, writes, mirror sync, and entry lookup into a local adapter behind the Postgres radar state access path.
- Moved financing radar admin status fallback reads into a local adapter while keeping status and candidate mutations on radar stores.
- Moved API full-state fallback reads into a local adapter so the router no longer calls full-state directly.
- Moved person source enrichment full-state mutation reads and writes into a local adapter so the service can use injected person state access.
- Moved person CEO enrichment full-state start/completion reads and writes into a local adapter with injected state access.
- Moved wiki lint scan, apply, config, and remediation full-state fallback wiring into a local adapter.
- Moved ingest company research state reads into a local adapter, clearing the business-module full-state fallback baseline.
- Split large frontend review, directory, entry version, ingest action, and person directory modules below the 500-line boundary.
- Minified generated frontend runtime bundles and added shell bundle size metadata and budgets.
- Reclassified token usage dashboard categories so QA, document cleanup, Wiki Lint, US company work, model tests, and company research no longer collapse into other.
- Tests now use a runtime environment helper instead of mutating `process.env` directly.
- Raised the enforced branch coverage threshold to 70%, with 91.96% line, 70.06% branch, and 87.83% function coverage at release validation.
- Removed all historical complexity exceptions and frontend-over-300 baselines; all functions now share the 250-line/50-complexity gate.
- Split seven remaining oversized frontend collaborators and regenerated the 243-script frontend shell bundle.

### Fixed

- Fixed material vector-index job failures being masked by an uninitialized audit recorder.
- Fixed frontend shell bundling collisions between shared configuration and application-level bindings.

## 0.1.0 (2026-07-03)

### Added

- Initial local Enterprise Wiki prototype with ingestion, review, wiki browsing, radar, Feishu, Postgres, and US company modules.
