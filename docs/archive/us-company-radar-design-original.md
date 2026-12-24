---
Status: Superseded
Archived: 2026-07-19
Replacement: ../us-company-radar-design.md
---

# US Company Radar Design

This document describes the current US/overseas company radar design and the constraints future changes must preserve. The completed implementation plan is archived in `archive/us-company-radar-remaining-plan.md`.

The current implementation lives under `us-company/`, with frontend modules under `frontend/us-company/`, routes under `/api/us-company/*`, and the worker in `scripts/us-company-radar-worker.mjs`. The old `us-company-radar/` directory is not the main implementation boundary.

## Goal

Build an automated radar for newly funded US and overseas companies sourced from English materials.

The radar should:
- Discover recent startup financing events from English sources.
- Enrich each discovered company with detailed company information.
- Generate Chinese company descriptions from verified English material.
- Keep discovered candidates separate from the existing Chinese company directory.
- Automatically publish high-confidence records into the dedicated US company store without manual confirmation.

## Design Principles

The system should be automatic by default.

There should be no manual confirmation step in the core workflow. Risk control should come from source quality, confidence thresholds, deduplication, field-level evidence, and conservative overwrite rules.

The system should also keep discovery data isolated from the existing Chinese company directory. US company discovery should not pollute existing company entries while records are still incomplete or low confidence.

The implementation should not require changes to the existing company module. US company radar can borrow logic from current company services, but it should do so through stable public interfaces, small adapters, or copied US-specific implementations. Existing `company/` code must remain behaviorally unchanged unless a separate company-module refactor is explicitly planned.

Candidate normalization must be AI-first. Company-name cleanup, source relevance, website selection, one-line company positioning, headquarters, founders, funding fields, and verification issues should be produced by the configured model as structured JSON whenever model access is available. Regular expressions and local rules are only fallback and safety layers: they may seed queries, clean obvious noise, validate URLs, enforce source gates, and keep tests deterministic, but they should not become the primary data-organizing path.

## Scope

In scope:
- US company financing discovery.
- English search and enrichment.
- Official website, news, press release, accelerator, blog, and jobs-page crawling.
- Chinese summary generation.
- Automatic candidate scoring.
- Existing-company matching and safe reuse of already generated US records.
- Automatic publishing of high-confidence new company entries.

Out of scope for the first version:
- Manual review workflow.
- Direct scraping of blocked commercial databases.
- High-frequency browser crawling.
- Paid API integrations unless explicitly configured later.

## Separation From Existing Financing Radar

The existing financing radar is designed around the current Chinese company directory and Chinese/domestic financing updates.

US company radar should be a separate subsystem.

```text
Existing Financing Radar
- Updates existing Chinese company data.
- Uses current financing radar state and configuration.
- May update existing company financing history.

US Company Radar
- Discovers newly funded US/overseas companies from English sources.
- Writes to a separate US candidate store first.
- Uses English search and enrichment.
- Does not reuse the existing financing radar auto-ingest path.
- Does not modify existing company module implementation.
```

## Compatibility With Existing Company Module

US company radar should avoid code conflicts with the current company module.

Implementation requirements:
- Do not change existing files under `company/` as part of the US radar implementation.
- Do not change existing company-entry ingest, evidence, quality, formatter, or model behavior to satisfy US radar needs.
- If existing company logic is useful, prefer importing stable public functions without changing their contracts.
- If US radar needs different assumptions, keep that logic in `us-company/` or `frontend/us-company/` under US-specific services.
- Keep US-specific schemas, prompts, matching thresholds, field merge rules, and publishing gates in US module boundaries.
- Any future change to shared company behavior must be handled as a separate refactor with its own tests and migration plan.

## Separate Directory

The product should expose a separate directory for US company candidates.

Current navigation:

```text
Wiki
US
US Settings / Radar
Financing Radar
```

The US company candidate directory should support status filters:

```text
All
Discovered
Enriching
Enriched
Auto publish ready
Possible duplicate
Published
Linked existing
Archived
Failed
```

Candidate list columns:
- English company name
- Chinese one-liner
- Website
- Industry
- Funding round
- Funding amount
- Investors
- Headquarters
- Discovery source
- Enrichment status
- Confidence
- Match status
- Updated time

Candidate detail sections:
- Basic company profile
- Funding events
- Source evidence
- English source excerpts
- Chinese generated summary
- Existing-company match candidates
- Automation decision log
- Field-level confidence

## Separate Configuration

US company radar should not share the current financing radar configuration.

Suggested configuration groups:

```text
System Settings
- Chinese search settings
- Chinese financing radar settings
- US company search settings
- US company radar settings
```

Current environment/runtime keys include:

```text
US_COMPANY_RADAR_SEARCH_ENABLED
US_COMPANY_RADAR_SEARCH_DEBUG
US_COMPANY_RADAR_DIRECT_BING_BASE_URL
US_COMPANY_RADAR_DIRECT_BING_BASE_URLS
US_COMPANY_RADAR_MAX_SEARCH_QUERIES
US_COMPANY_RADAR_MAX_CANDIDATE_PAGES
US_COMPANY_RADAR_MAX_HYDRATED_PAGES
US_COMPANY_RADAR_TARGET_USABLE_PAGES
US_COMPANY_RADAR_DIRECT_BING_RESULT_LIMIT
US_COMPANY_RADAR_POLL_MS
US_COMPANY_RADAR_WORKER_POSTGRES_POOL_MAX
```

Editable radar settings are stored in `wiki_us_company_config` and normalized by `us-company/radar-config-service.js`. Automatic publishing is allowed only when confidence gates pass.

## Data Stores

US discovery data lives in dedicated tables:

```text
wiki_us_company_radar_candidates
wiki_us_company_radar_runs
wiki_us_company_config
wiki_us_companies
wiki_us_company_sources
wiki_us_company_versions
```

Suggested candidate shape:

```js
{
  id,
  nameEn,
  nameZh,
  aliases,
  website,
  domain,
  country,
  city,
  state,
  headquartersText,
  industryTagsEn,
  industryTagsZh,
  oneLinerEn,
  descriptionEn,
  oneLinerZh,
  descriptionZh,
  founders,
  executives,
  fundingEvents,
  sourceUrls,
  sourceEvidence,
  confidence,
  status,
  matchStatus,
  linkedEntryId,
  publishedEntryId,
  firstSeenAt,
  lastSeenAt,
  updatedAt
}
```

Suggested candidate statuses:

```text
discovered
enrichment_pending
enriching
enriched
low_confidence
possible_duplicate
auto_publish_ready
published_new
linked_existing
archived_low_confidence
failed
failed_blocked_sources
```

## Discovery Sources

Discovery should identify new financing events. RSS can be used here, but only for event discovery.

Sources that tested as directly usable:
- TechCrunch Startups RSS: `https://techcrunch.com/category/startups/feed/`
- TechCrunch WordPress JSON: `https://techcrunch.com/wp-json/wp/v2/posts?categories=20429`
- Crunchbase News Venture RSS: `https://news.crunchbase.com/sections/venture/feed/`
- Crunchbase News Startups RSS: `https://news.crunchbase.com/sections/startups/feed/`
- PRNewswire Venture Capital RSS: `https://www.prnewswire.com/rss/venture-capital-list.rss`
- PRNewswire Financial Services Venture RSS: `https://www.prnewswire.com/rss/financial-services-latest-news/venture-capital-list.rss`
- SiliconANGLE RSS: `https://siliconangle.com/feed/`

Sources that should not be primary direct crawls:
- BusinessWire pages: direct HTTP returned `403`.
- FinSMEs feed: direct HTTP returned Cloudflare challenge.
- GDELT: useful as low-frequency supplemental search, but rate-limited.

## Enrichment Sources

Enrichment should not rely on RSS.

The enrichment process should use search queries to find company detail pages and then crawl only pages that return useful content.

Source types:

```text
official_site
funding_news
press_release
accelerator_profile
company_blog
jobs_page
product_page
database_reference
search_snippet
blocked
api_required
```

Direct crawl findings:

```text
YC company pages: usable.
Anthropic company page: usable in test.
OpenAI about page: returned Cloudflare challenge in test.
Crunchbase company detail pages: 403.
PitchBook: 403.
LinkedIn: 999 / blocked.
Wellfound: 403 / Datadome.
Dealroom: 403 / Cloudflare challenge.
```

Blocked commercial databases should be treated as weak references or API-required sources. They should not be retried indefinitely by the crawler.

## Search Query Strategy

For each discovered company, generate typed English queries.

Base queries:

```text
"{company}" official website
"{company}" about
"{company}" company
"{company}" startup
"{company}" founders
"{company}" CEO
"{company}" funding
"{company}" raised
"{company}" Series A
"{company}" investors
"{company}" TechCrunch
"{company}" PR Newswire
"{company}" Y Combinator
```

If hints are available:

```text
"{company}" "{fundingAmount}"
"{company}" "{leadInvestor}"
"{company}" "{industry}"
"{company}" "{city}"
```

Each query should have a purpose:

```js
{
  type: "official_site",
  query: "\"Aseon Labs\" official website"
}
```

Search results should be classified before crawling. Domains known to be blocked should be marked as `blocked`, `snippet_only`, or `api_required`.

## Enrichment Workflow

```text
Discover funding event
  -> create or update US candidate
  -> search company detail pages
  -> classify search results
  -> crawl usable pages
  -> extract structured facts
  -> merge facts with field-level evidence
  -> generate Chinese summary
  -> run deduplication and existing-entry matching
  -> compute automation decision
  -> auto publish, auto link, retry later, or archive
```

The system should prefer source-specific extraction:
- Official site: product, positioning, customer, team, domain.
- Funding news: amount, round, investors, date, company summary.
- Press release: official company boilerplate, investors, financing use of proceeds.
- YC page: founders, location, batch, one-liner, website.
- Jobs page: hiring areas, locations, product direction.

## Field-Level Evidence

Each extracted field should retain evidence.

```js
{
  field: "founders",
  value: ["Jane Doe"],
  sourceUrl: "https://www.ycombinator.com/companies/example",
  sourceType: "accelerator_profile",
  extractedAt: "2026-06-29T00:00:00.000Z",
  confidence: "high"
}
```

This allows the system to publish automatically while still explaining why it made a decision.

## Source Strength

Strong sources:
- Official company website.
- Official company blog.
- TechCrunch article.
- Crunchbase News article.
- PRNewswire company press release.
- YC company profile.

Medium sources:
- Reputable technology media.
- Investor portfolio page.
- Recruiting page on the company domain.

Weak sources:
- Search snippets.
- Aggregators.
- Reposted press releases.
- Unknown blogs.
- Blocked database pages where only title/snippet was observed.

## Automatic Publishing Gates

The system can automatically publish a new record into the dedicated US company store when all minimum conditions pass.

Suggested minimum requirements:
- English company name is clear.
- Website/domain is clear.
- At least 2 independent sources.
- At least 1 strong source.
- Funding event is clear.
- At least 2 of the following funding fields exist:
  - amount
  - round
  - date
  - investor
- Company positioning is clear.
- The candidate is a real operating company and the funding subject is clear. US headquarters is not required for the English/overseas radar.
- No high-confidence duplicate exists.
- Chinese one-liner and description generation succeeded.
- Overall confidence is above `autoPublishMinConfidence`.

Default threshold in `us-company/radar-config-service.js`:

```text
autoPublishMinConfidence=0.86
```

## Automatic Existing-Company Linking Gates

The system can automatically link a US candidate to an existing Chinese company entry when matching confidence is high.

Strong match:
- Website domain exactly matches.

Composite match:
- English name is highly similar.
- Industry is consistent.
- Funding event is consistent.
- Founder or investor overlaps.
- Source article points to the same domain.

Suggested default threshold:

```text
US_COMPANY_AUTO_LINK_MIN_CONFIDENCE=0.90
```

When linked, the system can update:
- Financing history.
- English aliases.
- Website.
- Industry tags.
- English source references.
- Chinese summary only if overwrite policy allows it.

## Field Overwrite Policy

Default policy should be conservative.

Rules:
- Do not overwrite high-confidence existing Chinese fields with lower-confidence English sources.
- Append new financing events rather than replacing existing financing history.
- Add English aliases when supported by evidence.
- Update website only on exact-domain confidence.
- Store generated Chinese summaries as a new version or candidate summary before replacing existing long descriptions.

## Chinese Description Generation

The system should not directly translate whole English pages.

Recommended process:

```text
English sources
  -> structured fact extraction
  -> fact merge
  -> Chinese one-liner and description generation
```

Generated fields:

```text
oneLinerZh
descriptionZh
fundingSummaryZh
industryTagsZh
translationConfidence
```

Generation rules:
- Use only extracted facts.
- Prefer conservative language when evidence is incomplete.
- Keep source evidence available.
- Do not invent customers, founders, investors, location, or product claims.

## Deduplication

Candidate deduplication should not rely on name only.

Identity signals:
- Normalized English name.
- Domain.
- Funding event source URL.
- Funding amount and date.
- Investor names.
- Founder names.
- Headquarters.
- Industry.

The dedupe key should prefer domain when available. If no domain exists, use a composite candidate key.

## Failure Handling

Failure categories:

```text
search_failed
crawl_failed
blocked_source
insufficient_sources
company_ambiguous
not_us_company
translation_failed
duplicate_uncertain
publish_gate_failed
```

Blocked source handling:
- Mark as `blocked`, `snippet_only`, or `api_required`.
- Do not retry more than the configured limit.
- Keep URL and snippet as weak evidence only.

Low-confidence handling:
- Retry enrichment later if new funding sources appear.
- Archive after configured age or retry count.
- Do not publish.

## Rate Limits And Crawling Policy

The system should be low-frequency and cache-heavy.

Suggested controls:
- Per-domain crawl delay.
- Per-company max search queries.
- Per-company max crawled pages.
- Daily max enrichments.
- Playwright disabled by default or restricted to selected domains.
- Store crawl result hashes to avoid repeated extraction.

Suggested default limits:

```text
maxSearchQueriesPerCompany=8
maxCrawledPagesPerCompany=6
maxEnrichmentsPerRun=10
maxPlaywrightPagesPerRun=2
```

## UI Requirements

US company radar management:
- Enable/disable schedule.
- Manual run.
- Run interval.
- Lookback days.
- Max candidates.
- Max enrichments.
- Source allowlist/blocklist.
- Confidence thresholds.
- Retry failed enrichments.
- Archive low-confidence candidates.

US company candidate directory:
- Status filters.
- Source filters.
- Confidence filter.
- Published/linked filters.
- Detail page.
- Decision log.

The UI should avoid labels such as "manual approval" if the product principle is automation. It should instead show:
- Automation decision.
- Confidence.
- Evidence.
- Reason for not publishing.
- Retry status.

## Current Modules

```text
us-company/
  admin-service.js
  admin-scan-config-service.js
  admin-enrichment-action-service.js
  candidate-workflow-service.js
  decision-service.js
  discovery-service.js
  enrichment-service.js
  existing-company-match-service.js
  ingest-service.js
  profile-*.js
  radar-automation-service.js
  radar-config-service.js
  radar-state-service.js
  routes.js
  source-classifier.js
  chinese-summary-service.js

scripts/
  us-company-radar-worker.mjs

frontend/us-company/
  radar-action-controller.js
  radar-view-model.js
  view-radar-*.js
```

## Open Questions

- Should the product label remain "US" now that the radar intentionally accepts overseas English-source companies?
- Should generated Chinese names be stored when no official Chinese name exists, or should the English name remain primary?
- Should investor portfolio pages be treated as strong or medium evidence?
- How long should archived low-confidence candidates be retained?
- Should browser capture be enabled for official websites that block plain HTTP, or only for selected domains?

## Current Baseline

The current baseline implements the smallest safe automatic loop:

```text
Discover from TechCrunch, Crunchbase News, and PRNewswire
  -> create US candidate
  -> enrich via search, official site, news, PR, YC page
  -> generate field-level evidence
  -> generate Chinese summary
  -> auto link if domain match is exact
  -> auto publish only if confidence gates pass
  -> otherwise retain in US candidate directory
```

Do not directly crawl Crunchbase company pages, PitchBook, LinkedIn, Dealroom, or Wellfound in the first version.
