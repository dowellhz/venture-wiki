"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyAdminEnrichmentActionService } = require("../us-company/admin-enrichment-action-service.js");

function createFixture({ candidates = [], enrichCandidate, automation, entries = [] } = {}) {
  let radar = { config: { maxCandidates: 10, autoPublish: false }, candidates };
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminEnrichmentActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; writes.push(next); },
    getStatus: async () => ({ ok: true, candidateCount: radar.candidates.length }),
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    enrichmentService: { enrichCandidate: enrichCandidate || (async (candidate) => ({ ...candidate, status: "enriched", enrichmentStatus: "completed", confidence: 0.9, sourceEvidence: [{}] })) },
    readEntriesForMatching: async () => entries,
    applyAutomation: automation || (async (items) => ({ candidates: items, linked: 0, published: 0, archived: 0, changed: false })),
    log() {}
  });
  return { service, writes, audits, getRadar: () => radar };
}

test("US admin enrichment skips expensive enrichment for an already-owned source and closes the candidate", async () => {
  let enrichmentCalls = 0;
  const fixture = createFixture({
    candidates: [{
      id: "event-2",
      nameEn: "Hadrian",
      status: "evidence_pending",
      enrichmentStatus: "pending",
      sourceUrl: "https://news.example/hadrian-round"
    }],
    entries: [{
      id: "hadrian",
      type: "US公司",
      title: "Hadrian",
      sourceUrls: ["https://news.example/hadrian-round"]
    }],
    enrichCandidate: async (candidate) => {
      enrichmentCalls += 1;
      return candidate;
    }
  });

  await fixture.service.enrichPendingCandidates({ actor: "worker" });
  const candidate = fixture.getRadar().candidates[0];
  assert.equal(enrichmentCalls, 0);
  assert.equal(candidate.status, "linked_existing");
  assert.equal(candidate.linkedEntryId, "hadrian");
  assert.equal(candidate.enrichmentStatus, "skipped_existing_source");
});

test("US admin enrichment validates manual names and avoids published duplicates", async () => {
  let fixture = createFixture();
  assert.match((await fixture.service.addManualCompany({ companyName: " " })).error, /公司名称/);
  fixture = createFixture({ candidates: [{ id: "c1", nameEn: "Acme", status: "published_new" }] });
  const duplicate = await fixture.service.addManualCompany({ companyName: " acme " });
  assert.match(duplicate.message, /无需重复/);
  assert.equal(fixture.writes.length, 0);
});

test("US admin enrichment adds, enriches and persists a manual company", async () => {
  const fixture = createFixture({
    candidates: [{ id: "old", nameEn: "Old" }],
    automation: async (items) => ({ candidates: items, linked: 1, published: 2, archived: 0, changed: true })
  });
  const result = await fixture.service.addManualCompany({ companyName: "Acme", actor: "admin" });
  assert.match(result.message, /自动链接 1 条/);
  assert.equal(fixture.getRadar().candidates[0].nameEn, "Acme");
  assert.equal(fixture.audits[0].type, "us_company.radar.manual_add");
});

test("US admin enrichment marks manual enrichment failures", async () => {
  const fixture = createFixture({ enrichCandidate: async () => { throw new Error("search down"); } });
  await fixture.service.addManualCompany({ companyName: "Broken" });
  assert.equal(fixture.getRadar().candidates[0].status, "enrichment_pending");
  assert.equal(fixture.getRadar().candidates[0].enrichmentAttempts, 1);
  assert.equal(fixture.getRadar().candidates[0].enrichmentError, "search down");
});

test("US admin enrichment handles missing and successful candidate actions", async () => {
  let fixture = createFixture();
  assert.match((await fixture.service.enrichCandidateAction({ candidateId: "missing" })).error, /未找到/);
  fixture = createFixture({
    candidates: [{ id: "c1", nameEn: "Acme", status: "discovered", enrichmentStatus: "pending" }],
    automation: async (items) => ({ candidates: items, linked: 1, published: 1, archived: 1, changed: true })
  });
  const result = await fixture.service.enrichCandidateAction({ candidateId: "c1" });
  assert.match(result.message, /自动忽略 1 条/);
  assert.equal(fixture.audits[0].type, "us_company.radar.enrich");
});

test("US admin enrichment processes candidate lists and isolates failures", async () => {
  let calls = 0;
  const fixture = createFixture({ enrichCandidate: async (candidate) => {
    calls += 1;
    if (candidate.id === "bad") throw new Error("bad candidate");
    return { ...candidate, status: "enriched", enrichmentStatus: "completed" };
  } });
  const result = await fixture.service.enrichCandidateList([
    { id: "ok", status: "discovered", enrichmentStatus: "pending" },
    { id: "bad", status: "discovered", enrichmentStatus: "pending" },
    { id: "done", status: "published_new", enrichmentStatus: "completed" }
  ], { maxEnrichments: 10 });
  assert.equal(calls, 2);
  assert.equal(result.find(({ id }) => id === "bad").status, "enrichment_pending");
  assert.equal(result.find(({ id }) => id === "done").status, "published_new");
});

test("US admin enrichment automates empty pending batches", async () => {
  const fixture = createFixture({
    candidates: [{ id: "done", status: "published_new", enrichmentStatus: "completed" }],
    automation: async (items) => ({ candidates: items, linked: 1, published: 0, archived: 1, changed: true })
  });
  const result = await fixture.service.enrichPendingCandidates({ limit: 0 });
  assert.match(result.message, /没有待处理候选/);
  assert.equal(fixture.writes.length, 1);
});

test("US admin enrichment replaces an existing unpublished manual candidate", async () => {
  const fixture = createFixture({ candidates: [{
    id: "existing",
    nameEn: "Acme",
    companyName: "Acme",
    status: "failed",
    sourceUrl: "https://old.test",
    sourcePublishedAt: "2026-01-01",
    discoveredAt: "2026-01-01",
    firstSeenAt: "2026-01-01"
  }] });
  const result = await fixture.service.addManualCompany({ name: "Acme" });
  assert.equal(result.ok, true);
  assert.equal(fixture.getRadar().candidates.length, 1);
  assert.equal(fixture.getRadar().candidates[0].id, "existing");
  assert.equal(fixture.getRadar().candidates[0].sourceUrl, "https://old.test");
  assert.equal(fixture.getRadar().candidates[0].sourceType, "manual");
});

test("US admin pending enrichment processes successes and failures incrementally", async () => {
  const logs = [];
  let automationCall = 0;
  let radar = {
    config: {},
    candidates: [
      { id: "ok", nameEn: "Acme", status: "discovered", enrichmentStatus: "pending" },
      { id: "bad", companyName: "Broken", status: "discovered", enrichmentStatus: "pending" },
      { id: "running", title: "Running", status: "discovered", enrichmentStatus: "running" }
    ]
  };
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminEnrichmentActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; writes.push(next); },
    getStatus: async () => ({ ok: true }),
    audit: { record: async (...args) => audits.push(args) },
    enrichmentService: { enrichCandidate: async (candidate) => {
      if (candidate.id === "bad") throw "broken";
      return { ...candidate, status: "enriched", enrichmentStatus: "completed", confidence: 0.8, enrichmentSummary: { sourceCount: 2 } };
    } },
    readEntriesForMatching: async () => [],
    applyAutomation: async (items) => {
      automationCall += 1;
      return { candidates: items, linked: automationCall === 1 ? 1 : 0, published: 0, archived: automationCall === 2 ? 1 : 0, changed: automationCall === 1 };
    },
    log: (message) => logs.push(message)
  });
  const result = await service.enrichPendingCandidates({ limit: 20, actor: "worker" });
  assert.match(result.message, /处理 2 条候选/);
  assert.match(result.message, /自动链接 1 条/);
  assert.match(result.message, /自动忽略 1 条/);
  const failedCandidate = radar.candidates.find(({ id }) => id === "bad");
  assert.equal(failedCandidate.status, "enrichment_pending");
  assert.equal(failedCandidate.enrichmentStatus, "failed");
  assert.equal(failedCandidate.enrichmentAttempts, 1);
  assert.match(failedCandidate.enrichmentNextRetryAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(writes.length, 5);
  assert.equal(audits[0][0], "us_company.radar.enrich_pending");
  assert.equal(logs.some((message) => message.includes("enrich-target-error")), true);
});

test("US admin enrichment handles unchanged empty automation and no list targets", async () => {
  const fixture = createFixture({
    candidates: [{ id: "done", status: "published_new", enrichmentStatus: "completed" }],
    automation: async (items) => ({ candidates: items, linked: 0, published: 0, archived: 0, changed: false })
  });
  const pending = await fixture.service.enrichPendingCandidates({ actor: "" });
  assert.equal(pending.message, "没有待处理候选。");
  assert.equal(fixture.writes.length, 0);
  const list = await fixture.service.enrichCandidateList([{ id: "done", status: "published_new" }], { maxEnrichments: 0 });
  assert.deepEqual(list, [{ id: "done", status: "published_new" }]);
});

test("US admin candidate action uses company-name and evidence defaults", async () => {
  const fixture = createFixture({
    candidates: [{ id: "c1", companyName: "Fallback", status: "discovered", enrichmentStatus: "pending" }],
    enrichCandidate: async (candidate) => ({ ...candidate, status: "enriched", enrichmentStatus: "completed", sourceEvidence: null }),
    automation: async (items) => ({ candidates: items, linked: 0, published: 0, archived: undefined, changed: false })
  });
  const result = await fixture.service.enrichCandidateAction({ candidateId: " c1 ", actor: "" });
  assert.match(result.message, /Fallback/);
  assert.match(result.message, /自动忽略 0 条/);
  assert.equal(fixture.audits[0].detail.evidenceCount, 0);
});

test("pending enrichment retires persisted same-source duplicate before any model call", async () => {
  const fixture = createFixture({
    candidates: [
      { id: "done", nameEn: "Cloverleaf AI", status: "published_new", publishedUsCompanyId: "company1", workflowRevision: 2, sourceUrl: "https://example.com/funding" },
      { id: "orphan", nameEn: "Cloverleaf AI", status: "enrichment_pending", sourceUrl: "https://example.com/funding" }
    ],
    enrichCandidate: async () => { throw new Error("duplicate must never call model"); }
  });
  await fixture.service.enrichPendingCandidates();
  const orphan = fixture.getRadar().candidates.find(x => x.id === "orphan");
  assert.equal(orphan.status, "archived_low_confidence");
  assert.equal(orphan.mergedIntoCandidateId, "done");
  assert.equal(fixture.writes.length, 1);
});
