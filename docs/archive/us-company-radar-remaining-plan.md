---
Status: Done
Archived: 2026-07-03
SupersededBy: ../us-company-radar-design.md
ArchiveReason: Remaining US radar implementation plan completed; target design remains active.
---

# US Company Radar Remaining Development Plan

Last updated: 2026-06-30

## Current Baseline

Implemented:
- Separate US Radar subsystem, routes, worker, and frontend views.
- `US` directory for generated or linked US company entries.
- `雷达` workbench for discovery, enrichment, evidence, matching, and ingest actions.
- Feed-based discovery, search-based enrichment, Chinese summaries, confidence decisions, and ingest-job reconciliation.
- AI-first candidate normalization: the model structures company name, source relevance, website, company positioning, funding fields, and verification issues; local rules remain fallback and gatekeeping logic only.

Development rule:
- Do not rely on regular expressions as the main US company data organizer. Use AI structured extraction first, then use deterministic rules for validation, source gates, dedupe, and failure-safe fallback.

## Phase 1: Automation Gates And Closed Loop

Goal: make the radar able to automatically advance high-confidence candidates when explicitly enabled.

Tasks:
- Add configurable gates for auto link and auto publish.
- Add thresholds for publish confidence, link confidence, minimum source count, minimum strong source count, required website, and optional US-location signal.
- Let scan, single enrichment, and batch enrichment run the automation step after enrichment.
- Auto-link exact/high-confidence existing-company matches when enabled.
- Auto-enqueue `auto_publish_ready` new companies when enabled.
- Prevent duplicate ingest jobs for candidates already queued or running.
- Add tests for config normalization, automatic linking, automatic publishing, and duplicate protection.

Status: completed.

## Phase 2: Candidate Detail Completeness

Goal: make `雷达` candidate details explain exactly why a candidate can or cannot publish.

Tasks:
- Add structured funding-events display.
- Add English source excerpts.
- Add field-level confidence table.
- Expand automation decision log with gate-by-gate pass/fail reasons.
- Show retry status and failure category.

Status: completed.

## Phase 3: Enrichment Source Strategy

Goal: move beyond generic search pages into typed enrichment sources.

Tasks:
- Classify search results into official site, funding news, press release, accelerator profile, company blog, jobs page, database reference, blocked, or API-required.
- Prefer source-specific extraction rules for official site, funding news, PR, YC profile, and jobs pages.
- Avoid repeated crawling of blocked commercial databases.
- Add per-company crawl limits and per-domain delay settings.

Status: completed.

## Phase 4: US Directory API And Scaling

Goal: make `US` behave like a durable company directory when records grow.

Tasks:
- Add a dedicated paginated API for generated/linked US companies.
- Add server-side search, status filters, and sortable columns.
- Add optional filters for industry, headquarters, funding round, and source.
- Keep `US` directory separate from low-confidence radar candidates.

Status: completed.

## Phase 5: Storage And Audit Hardening

Goal: make US Radar data easier to query, debug, and migrate.

Tasks:
- Move from app-state namespace only to dedicated candidate/source/event/decision storage when volume requires it.
- Preserve source evidence and field-level confidence independently.
- Add retention policy for archived low-confidence candidates.
- Add operator notifications for repeated source failures or blocked ingest jobs.

Status: completed.

## Phase 6: Browser And End-To-End Verification

Goal: verify the real UI, not only unit behavior.

Tasks:
- Add browser checks for `US` and `雷达` navigation.
- Verify the `US` directory layout matches company-directory structure.
- Verify automation config fields save and reload.
- Add visual checks for sidebar alignment, table overflow, and mobile navigation.

Status: completed.
