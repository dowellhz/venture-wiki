"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyDirectoryClassificationReconciliationRuntime
} = require("../company/company-directory-classification-reconciliation-runtime.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");

test("company classification reconciliation runtime uses the public Postgres taxonomy contract", async () => {
  const reads = [];
  const jobs = [];
  const runtime = createCompanyDirectoryClassificationReconciliationRuntime({
    postgresWikiStore: {
      readEntriesByType: async (type) => {
        reads.push(["entries", type]);
        return [{ id: "company_1", type: "公司", title: "示例公司", summary: "企业软件" }];
      },
      readCompanyDirectoryTaxonomy: async () => {
        reads.push(["taxonomy"]);
        return [
          { level1: "企业服务", level2: ["SaaS"] },
          { level1: "其他", level2: ["未明确领域"] }
        ];
      }
    },
    enqueuePersistedJob: async (jobId, job) => {
      jobs.push({ jobId, job });
      return { ok: true, status: "queued" };
    },
    intervalMs: 60_000,
    batchSize: 20
  });

  const result = await runtime.scheduler.runIfDue();

  assert.equal(result.ok, true);
  assert.equal(result.queued, 1);
  assert.deepEqual(reads, [["entries", "公司"], ["taxonomy"]]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].job.type, "company-directory-classification");
  assert.equal(jobs[0].job.payload.entryId, "company_1");
});

test("classification daily cycles share durable queue identity and report exhausted work separately", async () => {
  const ids = [];
  const runtime = createCompanyDirectoryClassificationReconciliationRuntime({
    postgresWikiStore: {
      readEntriesByType: async () => [{ id: "e", type: "公司", title: "公司" }],
      readCompanyDirectoryTaxonomy: async () => [],
      enqueueClassificationJob: async requested => {
        ids.push(requested.id);
        return { ok: true, allowed: false, status: "retry_exhausted" };
      }
    },
    enqueuePersistedJob: async () => assert.fail("daily reconciliation cannot bypass durable identity")
  });
  const first = await runtime.reconciler.reconcile({ cycleKey: "2026-09-29" });
  const next = await runtime.reconciler.reconcile({ cycleKey: "2026-09-30" });
  assert.equal(ids[0], ids[1]);
  assert.equal(first.exhausted, 1);
  assert.equal(next.queued, 0);
});

test("classification reconciliation runtime restores an exhausted checkpoint through the Postgres command boundary", async () => {
  const entry = { id: "recovery", type: "公司", title: "恢复公司", summary: "企业软件", entryRevision: 4 };
  const taxonomy = [{ level1: "企业服务", level2: ["SaaS"] }];
  const classification = {
    method: "ai",
    model: "model",
    classifiedAt: "2026-10-01T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(entry),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9, reason: "主营企业软件" }]
  };
  const writes = [];
  const runtime = createCompanyDirectoryClassificationReconciliationRuntime({
    postgresWikiStore: {
      readEntriesByType: async () => [entry],
      readCompanyDirectoryTaxonomy: async () => taxonomy,
      enqueueClassificationJob: async () => ({
        ok: true,
        allowed: false,
        status: "retry_exhausted",
        job: {
          id: "classification_head",
          checkpoint: { companyDirectoryClassification: { artifactsByStage: { classified: { classification } } } }
        }
      }),
      applyCompanyDirectoryClassification: async (payload) => {
        writes.push(payload);
        return { ok: true, versionId: "version_5", entry: { ...entry, directoryCategoryClassification: payload.classification } };
      }
    },
    enqueuePersistedJob: async () => assert.fail("durable classification queue must be used")
  });

  const result = await runtime.reconciler.reconcile({ cycleKey: "recovery" });

  assert.equal(result.ok, true);
  assert.equal(result.recovered, 1);
  assert.equal(result.exhausted, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].entryId, entry.id);
  assert.equal(writes[0].expectedRevision, 4);
  assert.equal(writes[0].classification.categories[0].level2, "SaaS");
});
