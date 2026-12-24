---
Status: Stale
Archived: 2026-07-03
ArchiveReason: Future radar idea with no active implementation track.
---

# Kickstarter Product Radar Plan

This document describes a possible future Kickstarter product radar. It is a design note only; no implementation is planned in this pass.

## Goal

Build a low-frequency product discovery radar for Kickstarter Technology projects.

The radar should find:
- Popular products with strong funding traction.
- Newly launched technology products.
- Products worth manually reviewing or adding to the wiki.

Target category:

```text
https://www.kickstarter.com/discover/categories/technology
```

## Feasibility Check

Direct HTTP requests are not reliable:

- `curl https://www.kickstarter.com/discover/categories/technology` returns `HTTP 403`.
- The response is a Cloudflare challenge page with `cf-mitigated: challenge`.
- `discover/advanced` URLs with sort parameters also return `HTTP 403` through plain HTTP requests.

Browser capture is currently viable:

- `node scripts/web-capture.mjs https://www.kickstarter.com/discover/categories/technology --site kickstarter --waitMs 8000`
- Playwright Chromium returned `HTTP 200`.
- Captured HTML included project cards and embedded `data-project` JSON.
- Captured text included visible project names, creators, days left, and percent funded.

Important constraint:

Playwright should be treated as low-frequency browser capture, not as a high-frequency crawler. Cloudflare behavior can change, and requests should be cached and rate-limited.

## RSS / Feed Findings

Kickstarter exposes a global Atom feed:

```text
https://www.kickstarter.com/projects/feed.atom
```

Observed feed characteristics:
- It is reachable with plain HTTP.
- It is titled `New Projects : Kickstarter`.
- It contains project title, link, image, published/updated timestamps, and a short blurb.

Limitations:
- It is not Technology-specific.
- It does not include backer count, pledged amount, funding percentage, days left, category, or hot/popular ranking.
- It is useful only as a supplemental new-project source.

Technology-specific feed checks:
- `https://www.kickstarter.com/discover/categories/technology.atom` returns HTML, not Atom.
- The Technology page advertises only the global `projects/feed.atom` feed.

Conclusion:

RSS is not sufficient for the product radar. The primary source should be Playwright capture of the Technology discover page, with RSS as an optional fallback for broad new-project discovery.

## Data Source

Primary source:

- Playwright-rendered HTML from the Technology discover page.
- Parse embedded `data-project` attributes from `.js-react-proj-card` elements.

Useful fields observed in `data-project`:

```js
{
  id,
  name,
  blurb,
  goal,
  pledged,
  state,
  slug,
  country,
  currency,
  deadline,
  created_at,
  launched_at,
  backers_count,
  usd_pledged,
  converted_pledged_amount,
  creator,
  location,
  category,
  photo,
  urls,
  percent_funded
}
```

## Proposed Data Model

```js
{
  id,
  source: "kickstarter",
  sourceProjectId,
  productName,
  creatorName,
  url,
  imageUrl,
  blurb,
  summaryZh,
  categoryName,
  categorySlug,
  locationName,
  country,
  currency,
  goalAmount,
  pledgedAmount,
  usdPledged,
  backersCount,
  percentFunded,
  launchedAt,
  deadline,
  daysLeft,
  state,
  score,
  scoreReason,
  firstSeenAt,
  lastSeenAt,
  snapshots: [
    {
      at,
      pledgedAmount,
      usdPledged,
      backersCount,
      percentFunded
    }
  ]
}
```

## Product Ranking

Suggested first-pass ranking groups:

### Popular

Rank by:
- `percentFunded`
- `backersCount`
- `usdPledged`
- Days remaining

### New

Rank by:
- `launchedAt` descending
- Require `state === "live"`

### Fast Growing

Requires at least two snapshots.

Rank by:
- `backersCount` delta
- `usdPledged` delta
- `percentFunded` delta

## Score Formula

First-pass score:

```js
score =
  normalize(backersCount) * 0.35 +
  normalize(percentFunded) * 0.25 +
  normalize(usdPledged) * 0.20 +
  recencyBonus(launchedAt) * 0.10 +
  urgencyBonus(daysLeft) * 0.10
```

Keep `scoreReason` human-readable, for example:

```text
高完成率 10434%，剩余 3 天，支持者增长较快。
```

## Summary Generation

Use Kickstarter `blurb` as the default summary source.

Optional Chinese summary generation can be added later:

Prompt target:
- What is the product?
- What problem does it solve?
- Who is it for?
- Why is it worth tracking?
- How is the campaign performing?

Output:

```text
80-120 Chinese characters.
```

## Architecture Proposal

Suggested modules:

```text
kickstarter/
  kickstarter-radar-service.js
  kickstarter-browser-capture-service.js
  kickstarter-product-extractor.js
  kickstarter-score-service.js
  kickstarter-store.js

scripts/
  kickstarter-radar-worker.mjs

frontend/
  kickstarter-radar-view.js
  kickstarter-radar-controller.js
```

Reuse existing browser capture patterns from:

```text
scripts/web-capture.mjs
```

## UI Proposal

Add a product radar view or a tab under the existing radar area:

```text
融资雷达 | Kickstarter 产品雷达
```

Initial controls:
- Scan Technology now.
- Sort by Popular / New / Fast Growing.
- Filter by subcategory.
- Refresh cached results.

Product card fields:
- Image
- Product name
- Creator
- Short Chinese summary
- Backers
- Pledged amount
- Percent funded
- Days left
- Category
- Score
- Open Kickstarter link
- Add to wiki

## Storage Strategy

Use a dedicated store/table rather than mixing products into financing radar candidates.

Possible Postgres table:

```sql
wiki_kickstarter_products (
  source_project_id text primary key,
  data jsonb not null,
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  updated_at timestamptz
)
```

Snapshots can be stored either inside `data.snapshots` or in a separate table if growth tracking becomes important.

## Operating Rules

- Low-frequency scan only.
- Cache captured HTML and parsed results.
- Do not run continuous high-frequency scraping.
- Detect Cloudflare challenge or empty captures and fail visibly.
- Preserve source URLs and timestamps for auditability.
- Do not auto-create wiki entries in the first version.

## MVP Scope

Recommended first implementation:

1. Manual scan button for Technology.
2. Playwright capture with timeout and cached storage state.
3. Parse first page project cards from `data-project`.
4. Store products and snapshots.
5. Render Popular and New lists.
6. Use `blurb` as summary.
7. Add tests for parser, scorer, store merge, and API action.

Do not include in MVP:
- Auto wiki entry creation.
- Continuous crawling.
- Detail page crawling.
- AI-generated summaries unless the parser and storage are stable.

## Suggested Tests

Parser:

```text
node --test tests/kickstarter-product-extractor.test.js
```

Score:

```text
node --test tests/kickstarter-score-service.test.js
```

Store merge:

```text
node --test tests/kickstarter-store.test.js
```

API/action:

```text
node --test tests/kickstarter-radar-service.test.js
```

Frontend:

```text
node --test tests/kickstarter-radar-view.test.js
```

Full syntax check:

```text
npm run check:syntax
```
