"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  auditId,
  createHistoricalFundingReviewRuntime,
  loadEvidencePages,
  parseArgs,
  reviewCompany,
  selectTargets
} = require("../scripts/review-us-company-funding-history.js");

test("historical funding review CLI requires explicit scope", () => {
  assert.match(auditId(), /^audit_us_funding_review_/);
  assert.throws(() => parseArgs([]), /Choose --all/);
  assert.deepEqual(parseArgs(["--dry-run", "--name", "Acme", "--limit", "2"]), {
    execute: false,
    all: false,
    ids: [],
    names: ["Acme"],
    limit: 2,
    expectedCommit: "",
    maxBatchMs: 600000,
    maxCompanyMs: 120000,
    maxCompanyAttempts: 2
  });
  const budgeted = parseArgs([
    "--dry-run", "--name", "Acme", "--max-batch-seconds", "20",
    "--max-company-seconds", "5", "--max-company-attempts", "3"
  ]);
  assert.equal(budgeted.maxBatchMs, 20000);
  assert.equal(budgeted.maxCompanyMs, 5000);
  assert.equal(budgeted.maxCompanyAttempts, 3);
  assert.throws(() => parseArgs(["--execute", "--name", "Acme"]), /expected-commit/);
  assert.equal(parseArgs([
    "--execute", "--name", "Acme", "--expected-commit", "a".repeat(40)
  ]).expectedCommit, "a".repeat(40));
});

test("historical funding review target selection matches ids and names", () => {
  const companies = [{ id: "one", title: "Acme" }, { id: "two", title: "Other" }];
  assert.deepEqual(selectTargets(companies, { all: false, ids: [], names: ["acme"], limit: 0 }), [companies[0]]);
});

test("historical funding review runtime injects the shared store", () => {
  const composed = createHistoricalFundingReviewRuntime({
    appendAuditEvent: async () => {},
    store: {
      ensureSchema: async () => {},
      query: async () => ({ rows: [] })
    }
  });
  assert.equal(typeof composed.runtime.crawlerService.fetchPublicPage, "function");
  assert.equal(typeof composed.reviewService.reviewCompanyFunding, "function");
  assert.equal(typeof composed.fundingService.build, "function");
});

test("historical funding review refreshes HTTP evidence and merges stored text", async () => {
  let fetched = 0;
  const pages = await loadEvidencePages([{ sourceRefs: [{ url: "https://example.com/funding?ref=1" }] }], [{
    url: "https://example.com/funding", title: "Funding", text: "This is stored funding evidence text."
  }], {
    fetchPublicPage: async () => {
      fetched += 1;
      return { url: "https://example.com/funding", text: "This is refreshed funding evidence text." };
    }
  });
  assert.equal(fetched, 1);
  assert.equal(pages.length, 1);
  assert.match(pages[0].text, /refreshed funding evidence/);
  assert.match(pages[0].text, /stored funding evidence/);
  assert.equal(pages[0].fetchStatus, "refreshed");
});

test("historical funding review keeps stored evidence when refresh fails", async () => {
  const pages = await loadEvidencePages([{ sourceUrl: "https://example.com/funding" }], [{
    url: "https://example.com/funding",
    text: "July 9, 2026. Stored evidence confirms the funding round."
  }], {
    fetchPublicPage: async () => {
      const error = new Error("This operation was aborted");
      error.name = "AbortError";
      throw error;
    }
  });
  assert.equal(pages.length, 1);
  assert.equal(pages[0].fetchStatus, "stored_fallback");
  assert.match(pages[0].fetchError, /aborted/);
  assert.match(pages[0].text, /Stored evidence/);
});

test("historical funding review propagates an explicit outer cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => loadEvidencePages([{ sourceUrl: "https://example.com/funding" }], [], {
    fetchPublicPage: async () => {
      const error = new Error("cancelled");
      error.name = "AbortError";
      throw error;
    }
  }, { signal: controller.signal }), /cancelled/);
});

test("historical funding review includes fetched raw markdown date evidence", async () => {
  const pages = await loadEvidencePages([{ sourceRefs: [{ url: "https://example.com/funding" }] }], [], {
    fetchPublicPage: async () => ({
      url: "https://example.com/funding",
      title: "Funding",
      text: "Company raised a Series H.",
      rawMarkdown: "# Funding announcement\n\nMay 28, 2026\n\nCompany raised a Series H."
    })
  });
  assert.match(pages[0].text, /May 28, 2026/);
  assert.match(pages[0].text, /Company raised a Series H/);
});

test("historical funding review writes the company and funding bundle atomically", async () => {
  const event = {
    id: "event_1",
    date: "",
    round: "Series A",
    amount: "$20M",
    sourceRefs: [{ url: "https://example.com/funding" }]
  };
  let publication = null;
  const result = await reviewCompany({ id: "us_1", title: "Acme" }, {
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme", fundingEvents: [event] }),
      readUsCompanySources: async () => [{
        id: "source_1",
        url: "https://example.com/funding",
        text: "July 9, 2026. Acme raised a $20M Series A round."
      }],
      commitUsCompanyFundingCorrection: async (value) => {
        publication = value;
        return { ok: true, versionId: "version_1" };
      }
    },
    runtime: {
      crawlerService: { fetchPublicPage: async () => null }
    },
    reviewService: {
      reviewCompanyFunding: async () => ({
        ok: true,
        reviews: [{ eventId: "event_1", decision: "repair", event: { ...event, date: "2026-07-09" } }]
      })
    },
    fundingService: {
      build: () => ({ canonicalEvents: [event] }),
      apply: (company) => ({
        ...company,
        canonicalFundingEvents: [company.fundingEvents[0]],
        fundingProjection: { sourceRevision: "funding:3:test" }
      })
    },
    options: { execute: true },
    appendAuditEvent: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(result.written, true);
  assert.equal(publication.company.canonicalFundingEvents[0].date, "2026-07-09");
  assert.equal(publication.version.source, "us_company_historical_funding_review");
});

test("historical funding review checkpoints model output and reuses it before writing", async () => {
  const event = {
    id: "event_1",
    date: "2026-07-09",
    round: "Series A",
    sourceRefs: [{ url: "https://example.com/funding" }]
  };
  const stages = [];
  let modelCalls = 0;
  let writes = 0;
  const deps = {
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme", fundingEvents: [event] }),
      readUsCompanySources: async () => [{
        url: "https://example.com/funding",
        text: "July 9, 2026. Acme raised a Series A financing round."
      }],
      commitUsCompanyFundingCorrection: async () => {
        writes += 1;
        return { ok: true, versionId: "version_1" };
      }
    },
    runtime: { crawlerService: { fetchPublicPage: async () => null } },
    reviewService: {
      reviewCompanyFunding: async () => {
        modelCalls += 1;
        return { ok: true, reviews: [{ eventId: event.id, decision: "accept", event }] };
      }
    },
    fundingService: {
      build: () => ({ canonicalEvents: [event] }),
      apply: (company) => ({
        ...company,
        canonicalFundingEvents: company.fundingEvents,
        fundingProjection: { sourceRevision: "funding:test" }
      })
    },
    options: { execute: true },
    appendAuditEvent: async () => {},
    onStageCheckpoint: async (checkpoint) => stages.push(checkpoint)
  };
  const first = await reviewCompany({ id: "us_1", title: "Acme" }, deps);
  const modelReview = stages.find((stage) => stage.modelReview)?.modelReview;
  const writeCompleted = stages.find((stage) => stage.writeCompleted)?.writeCompleted;
  assert.equal(first.ok, true);
  assert.equal(modelCalls, 1);
  assert.equal(writes, 1);

  const resumed = await reviewCompany({ id: "us_1", title: "Acme" }, {
    ...deps,
    resumeCheckpoint: { modelReview, writeCompleted }
  });
  assert.equal(resumed.ok, true);
  assert.equal(modelCalls, 1);
  assert.equal(writes, 1);
});

test("historical funding review never writes after cancellation", async () => {
  const controller = new AbortController();
  let writes = 0;
  await assert.rejects(() => reviewCompany({ id: "us_1", title: "Acme" }, {
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Acme", fundingEvents: [] }),
      readUsCompanySources: async () => [],
      commitUsCompanyFundingCorrection: async () => { writes += 1; }
    },
    runtime: {
      crawlerService: { fetchPublicPage: async () => null }
    },
    reviewService: { reviewCompanyFunding: async () => ({ ok: true, reviews: [] }) },
    fundingService: {
      build: () => {
        controller.abort();
        return { canonicalEvents: [] };
      },
      apply: (company) => company
    },
    options: { execute: true },
    appendAuditEvent: async () => {},
    signal: controller.signal
  }), /aborted/i);
  assert.equal(writes, 0);
});
