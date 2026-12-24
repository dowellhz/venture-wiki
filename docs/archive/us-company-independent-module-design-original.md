---
Status: Superseded
Archived: 2026-07-19
Replacement: ../us-company-independent-module-design.md
---

# US Company Independent Module Design

Last updated: 2026-07-01

## Goal

Make `US` and `US Radar` a fully independent business module.

The US module should support its own directory, radar, search, candidate workflow, storage, detail schema, sources, references, and generation rules. It can reuse shared infrastructure, but it should not depend on the ordinary company module as a business implementation detail.

This is necessary because US companies and the ordinary company directory are expected to diverge more over time.

## Core Principle

Business logic should be independent. Infrastructure can be shared.

The US module may reuse:
- PostgreSQL pool and low-level storage utilities.
- Auth and permission checks.
- Audit logging.
- Job manager and worker runtime.
- AI model client.
- Crawler provider and HTTP fetch utilities.
- Source archive and vector indexing infrastructure where useful.
- Text cleaning and generic URL/domain helpers.

The US module should not directly depend on:
- Ordinary company directory behavior.
- Ordinary company taxonomy.
- Ordinary company search configuration.
- Ordinary company duplicate-match rules.
- Ordinary company field inference.
- `entry_type = '公司'` as the identity model for US companies.
- `wiki_app_state.usCompanyRadar` as long-term radar storage.

If company-name, website-domain, or funding-round helpers are useful to both ordinary companies and US companies, move them into a neutral shared module instead of importing from `company/`.

Suggested shared location:

```text
shared-company/
  name-normalizer.js
  domain-utils.js
  funding-normalizer.js
```

## Target Module Layout

```text
us-company/
  index.js
  routes.js
  worker.js

  schema.sql
  store.js

  directory-service.js
  detail-service.js
  radar-service.js
  radar-config-service.js
  discovery-service.js
  enrichment-service.js
  search-service.js
  decision-service.js
  ingest-service.js
  source-service.js
  match-service.js

  view/
    page-view.js
    view-model.js
    action-controller.js
```

`server.mjs` and `routes/api-router.js` should only mount this module. They should not contain US business logic.

The app shell should only route to the US module. It should not know how US candidates, directory rows, search settings, or radar automation work.

## Target API

Use US-owned API paths:

```text
GET  /api/us-company/status
GET  /api/us-company/directory
GET  /api/us-company/detail
POST /api/us-company/detail/action

GET  /api/us-company/radar/status
POST /api/us-company/radar/action

GET  /api/us-company/config
POST /api/us-company/config
```

The existing `/api/us-company-radar/*` paths can remain temporarily as compatibility wrappers, but new code should use `/api/us-company/*`.

## Target Database

Long term, US should not store new company entities in `wiki_entries`.

Target tables:

```sql
wiki_us_companies (
  id text primary key,
  title text not null,
  status text not null,
  summary text,
  website text,
  data jsonb not null,
  created_at timestamptz,
  updated_at timestamptz
);

wiki_us_company_sources (
  id text primary key,
  company_id text not null,
  title text,
  url text,
  source_type text,
  content_hash text,
  data jsonb not null,
  created_at timestamptz
);

wiki_us_company_versions (
  id text primary key,
  company_id text not null,
  version_no integer not null,
  snapshot jsonb not null,
  diff jsonb,
  reason text,
  actor text,
  created_at timestamptz
);

wiki_us_company_radar_candidates (
  id text primary key,
  company_name text not null,
  status text not null,
  confidence numeric,
  source_url text,
  data jsonb not null,
  created_at timestamptz,
  updated_at timestamptz
);

wiki_us_company_radar_runs (
  id text primary key,
  status text not null,
  started_at timestamptz,
  finished_at timestamptz,
  data jsonb not null
);

wiki_us_company_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz
);
```

The current `wiki_us_company_entries` table is a transition table. It maps old US entries in `wiki_entries` into the US directory during migration. It should be removed after US entities are fully migrated to `wiki_us_companies`.

## Module Responsibilities

### `directory-service.js`

Owns `view=us`.

Responsibilities:
- Read from US company storage.
- Search, filter, sort, and paginate US companies.
- Never query the ordinary company directory as the primary data source.

### `detail-service.js`

Owns US company detail.

Responsibilities:
- Read, update, delete, and render US company detail records.
- During migration, optionally read legacy US entries from `wiki_entries`.
- After migration, read only `wiki_us_companies`.
- Keep US breadcrumb and navigation inside the US module.

### `radar-service.js`

Owns candidate lifecycle.

Responsibilities:
- Scan sources.
- Store candidates.
- Enrich candidates.
- Decide publish/readiness state.
- Run automation.
- Reconcile ingest or generation jobs.
- Store runs, events, and decision records in US-owned tables.

It should not store operational state in `wiki_app_state.usCompanyRadar` long term.

### `search-service.js`

Owns US search.

Responsibilities:
- Use US-specific search configuration.
- Build English queries.
- Avoid Chinese query terms and ordinary company search intents.
- Treat the crawler as a low-level provider, not as ordinary company search logic.

### `enrichment-service.js`

Owns US candidate enrichment.

Responsibilities:
- Classify English sources.
- Identify official websites, funding news, press releases, accelerator pages, company blogs, and jobs pages.
- Use AI structured extraction for company name, relevance, website, one-line description, funding fields, source usefulness, and verification issues.
- Use deterministic rules as validation and fallback only.

### `ingest-service.js`

Owns US publishing.

Phase 1 responsibility:
- Act as an adapter from US candidate to the existing generic ingest job.
- Ensure completed jobs are recorded in US storage.

Long-term responsibility:
- Generate and write directly to `wiki_us_companies`, `wiki_us_company_sources`, and `wiki_us_company_versions`.
- Stop writing new US companies to `wiki_entries`.

### `match-service.js`

Owns US duplicate matching.

Responsibilities:
- Match only within US company storage by default.
- If cross-library matching against ordinary companies is needed, mark it as an explicit cross-library candidate.
- Do not automatically merge US companies into ordinary company entries.

## Frontend Boundary

Target frontend layout:

```text
frontend/us-company/
  directory-view.js
  radar-view.js
  detail-view.js
  view-model.js
  action-controller.js
```

Routes:
- `view=us`: US company directory.
- `view=us-radar`: US radar.
- US detail should be owned by the US module. It may temporarily open legacy `entry` records during migration, but the destination should be a US detail route.

The ordinary `company-directory-model.js` should not contain US-specific filtering long term. After migration, ordinary company data and US company data are physically separate, so filtering should not be necessary.

## Migration Plan

### Phase 1: Code Module Boundary

Goal: make US code owned by `us-company/`.

Tasks:
- Create `us-company/`.
- Move current `us-company-radar/` services into the new module.
- Move US routes, worker, frontend view model, action controller, and view renderer into the US module.
- Keep current data compatibility.
- Make `server.mjs` and `api-router` only mount the module.

Exit criteria:
- New US code lives under `us-company/`.
- Ordinary company files do not gain new US business logic.

### Phase 2: Radar Storage Independence

Goal: move radar state out of global app state.

Tasks:
- Add `wiki_us_company_radar_candidates`.
- Add `wiki_us_company_radar_runs`.
- Add `wiki_us_company_config`.
- Migrate existing `wiki_app_state.usCompanyRadar`.
- Make `radar-service.js` and `store.js` the only code paths that read/write radar state.

Exit criteria:
- US radar no longer depends on `wiki_app_state.usCompanyRadar`.

### Phase 3: US Entity Independence

Goal: stop storing new US companies as ordinary company entries.

Tasks:
- Add `wiki_us_companies`.
- Add `wiki_us_company_sources`.
- Add `wiki_us_company_versions`.
- Migrate legacy US companies from `wiki_entries`.
- Make `view=us` read only US company storage.
- Make new US publishing write only US company storage.

Exit criteria:
- New US companies do not enter `wiki_entries`.
- Ordinary company directory does not need US-specific exclusion rules.

### Phase 4: US Detail Generation Independence

Goal: make US detail output independent from ordinary company prompts and field assumptions.

Tasks:
- Add US-specific detail schema.
- Add US-specific prompts.
- Add US-specific source/reference model.
- Preserve Chinese output, but organize extraction around English sources.
- Separate US financing, founders, investors, market, risk, and source-evidence rules.

Exit criteria:
- US details are generated by US-owned logic.
- Ordinary company generation changes cannot affect US output.

### Phase 5: Remove Compatibility Layer

Goal: finish physical and logical separation.

Tasks:
- Remove `wiki_us_company_entries` after migration.
- Remove legacy reads from `wiki_entries`.
- Remove compatibility `/api/us-company-radar/*` paths or keep only redirects if needed.
- Remove ordinary directory US filters.
- Remove US-specific checks from ordinary company frontend and backend.

Exit criteria:
- Ordinary company and US company modules are separate business systems sharing only infrastructure.

## Target Data Flows

US radar discovery:

```text
English source feed/search
  -> us-company/discovery-service
  -> wiki_us_company_radar_candidates
```

US candidate enrichment:

```text
candidate
  -> us-company/search-service
  -> us-company/enrichment-service
  -> source evidence and field confidence
```

US publishing:

```text
candidate
  -> us-company/ingest-service
  -> wiki_us_companies
  -> wiki_us_company_sources
  -> wiki_us_company_versions
```

US directory:

```text
view=us
  -> /api/us-company/directory
  -> wiki_us_companies
```

Ordinary company directory:

```text
view=wiki&type=公司
  -> ordinary company module
  -> wiki_entries
```

## Risks

### Duplicate Records During Migration

The same company may temporarily exist in both `wiki_entries` and `wiki_us_companies`.

Mitigation:
- Use migration markers.
- Make one source of truth per route.
- Do not auto-merge across modules.

### Detail Route Ambiguity

Legacy US entries may still use ordinary entry detail routes.

Mitigation:
- Add a US-owned detail route.
- Redirect legacy US entries to US detail when possible.

### Source And Reference Mismatch

US references are English-source oriented and should not inherit ordinary company reference assumptions.

Mitigation:
- Add US-specific source and reference tables.
- Store per-field evidence in US storage.

### Search Configuration Leakage

US search must not inherit Chinese or ordinary company query configuration.

Mitigation:
- Keep US search config in `wiki_us_company_config`.
- Route all US search through `us-company/search-service.js`.

## Final Target

```text
ordinary company module        US company module
        |                             |
        v                             v
   ordinary company tables       US company tables
   ordinary directory            US directory
   ordinary radar                US radar
   ordinary generation           US generation
        \                             /
         \                           /
          shared infrastructure only
```

The final result should allow US logic to evolve independently without polluting or depending on the ordinary company module.
