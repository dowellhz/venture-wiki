"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createUsCompanyAdminManualEvidenceActionService } = require("../us-company/admin-manual-evidence-action-service.js");
const { createUsCompanyEnrichmentService } = require("../us-company/enrichment-service.js");
const {
  createUsCompanyManualEvidenceUrlService,
  evaluateManualEvidenceUrls
} = require("../us-company/manual-evidence-url-service.js");

test("US manual evidence service records fetched and failed URLs", async () => {
  const fullText = `${"Acme builds enterprise software. ".repeat(300)}TAIL_FACT`;
  const service = createUsCompanyManualEvidenceUrlService({
    crawlerService: {
      fetchPublicPage: async (url) => url.endsWith("/good")
        ? { url, title: "Acme funding", text: fullText }
        : { url, error: "HTTP 404", text: "" }
    },
    now: () => "2026-07-17T00:00:00.000Z"
  });

  const result = await service.supplementCandidate({ id: "c1", nameEn: "Acme" }, {
    urlText: "https://example.com/good\ninvalid\nhttps://example.com/missing"
  });

  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 1);
  assert.equal(result.candidate.manualSourcePages[0].sourceOrigin, "manual");
  assert.equal(result.candidate.manualSourcePages[0].rawText.endsWith("TAIL_FACT"), true);
  assert.deepEqual(result.candidate.manualEvidenceUrls.map((item) => item.status), ["fetched", "failed"]);
});

test("US manual evidence evaluation distinguishes supporting, unrelated and blocked pages", () => {
  const evaluated = evaluateManualEvidenceUrls([
    { url: "https://example.com/acme", status: "fetched" },
    { url: "https://other.test/news", status: "fetched" },
    { url: "https://blocked.test/page", status: "fetched" }
  ], [
    { url: "https://example.com/acme", relevant: true, sourceType: "official_site", sourceStrength: "strong" },
    { url: "https://other.test/news", relevant: false },
    { url: "https://blocked.test/page", relevant: false, blocked: true }
  ]);

  assert.deepEqual(evaluated.map((item) => item.evaluationStatus), ["supporting", "rejected", "rejected"]);
  assert.equal(evaluated[0].sourceStrength, "strong");
  assert.match(evaluated[1].evaluationReason, /不匹配/);
  assert.match(evaluated[2].evaluationReason, /拦截/);
});

test("US enrichment uses relevant manual page text and rejects unrelated manual pages", async () => {
  const relevantUrl = "https://acme.test/about";
  const unrelatedUrl = "https://other.test/news";
  const service = createUsCompanyEnrichmentService({
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({ pages: [], urls: [], providers: [] })
    },
    aiNormalizer: async () => ({
      relevantSourceUrls: [relevantUrl],
      nameEn: "Acme AI",
      companyName: "Acme AI"
    }),
    now: () => "2026-07-17T00:00:00.000Z"
  });
  const result = await service.enrichCandidate({
    id: "c1",
    nameEn: "Acme AI",
    manualSourcePages: [
      { url: relevantUrl, title: "About Acme AI", rawText: `Acme AI builds software. ${"Acme AI platform. ".repeat(12)}` },
      { url: unrelatedUrl, title: "Other company", rawText: `Different Corp builds hardware. ${"Different Corp. ".repeat(12)}` }
    ],
    manualEvidenceUrls: [
      { url: relevantUrl, status: "fetched" },
      { url: unrelatedUrl, status: "fetched" }
    ]
  });

  assert.deepEqual(result.sourceUrls, [relevantUrl]);
  assert.equal(result.sourceMaterials.some((item) => item.sourceUrl === relevantUrl), true);
  assert.equal(result.sourceMaterials.some((item) => item.sourceUrl === unrelatedUrl), false);
  assert.deepEqual(result.manualEvidenceUrls.map((item) => item.evaluationStatus), ["supporting", "rejected"]);
});

test("US manual evidence action persists pages before rerunning enrichment", async () => {
  let radar = { candidates: [{ id: "c1", nameEn: "Acme" }] };
  let enrichmentCandidate = null;
  const audits = [];
  const service = createUsCompanyAdminManualEvidenceActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    manualEvidenceUrlService: {
      supplementCandidate: async (candidate) => ({
        ok: true,
        candidate: { ...candidate, manualSourcePages: [{ url: "https://acme.test", rawText: "Acme" }], updatedAt: "now" },
        urls: ["https://acme.test"],
        pages: [{ url: "https://acme.test" }],
        attempts: [{ status: "fetched" }]
      })
    },
    enrichCandidateAction: async () => {
      enrichmentCandidate = radar.candidates[0];
      return { ok: true, action: "enrich-candidate" };
    }
  });

  const result = await service.submitEvidenceUrls({ candidateId: "c1", urlText: "https://acme.test" });

  assert.equal(result.action, "submit-evidence-urls");
  assert.equal(enrichmentCandidate.manualSourcePages.length, 1);
  assert.equal(audits[0].type, "us_company.radar.manual_evidence_urls");
});
