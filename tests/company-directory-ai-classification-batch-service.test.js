"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  persistCompanyDirectoryAiClassification,
  selectCompanyDirectoryClassificationTargets
} = require("../company/company-directory-ai-classification-batch-service.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");

const taxonomy = [
  { level1: "企业服务", level2: ["SaaS"] },
  { level1: "其他", level2: ["未明确领域"] }
];

test("AI classification batch selects only entries without a current authoritative classification", () => {
  const missing = {
    id: "entry_missing",
    title: "待分类公司",
    type: "公司",
    sections: { 投资领域: "企业服务 / SaaS" }
  };
  const current = {
    id: "entry_current",
    title: "已分类公司",
    type: "公司",
    sections: { 投资领域: "企业服务 / SaaS" }
  };
  current.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
      method: "ai",
      categories: [{ level1: "企业服务", level2: "SaaS" }]
  }, current, taxonomy, { refreshSignatures: true });
  const targets = selectCompanyDirectoryClassificationTargets(
    [missing, current],
    taxonomy,
    { missingOnly: true }
  );

  assert.deepEqual(targets.map((entry) => entry.id), ["entry_missing"]);
});

test("AI classification batch excludes disposable smoke fixtures", () => {
  const targets = selectCompanyDirectoryClassificationTargets([{
    id: "entry_smoke_directory",
    title: "Smoke Fixture directory",
    type: "公司",
    tags: ["公司", "smoke-fixture"]
  }, {
    id: "entry_real_directory",
    title: "真实待分类公司",
    type: "公司"
  }], taxonomy, { missingOnly: true });

  assert.deepEqual(targets.map((entry) => entry.id), ["entry_real_directory"]);
});

test("AI classification batch selects missing and explicitly unclassified companies for repair", () => {
  const missing = {
    id: "entry_missing",
    title: "待分类公司",
    type: "公司"
  };
  const unresolved = {
    id: "entry_unresolved",
    title: "未明确公司",
    type: "公司"
  };
  unresolved.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "unclassified",
    categories: [{ level1: "其他", level2: "未明确领域" }]
  }, unresolved, taxonomy, { refreshSignatures: true });
  const current = {
    id: "entry_current",
    title: "已分类公司",
    type: "公司"
  };
  current.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "ai",
    categories: [{ level1: "企业服务", level2: "SaaS" }]
  }, current, taxonomy, { refreshSignatures: true });

  const targets = selectCompanyDirectoryClassificationTargets(
    [missing, unresolved, current],
    taxonomy,
    { unclassifiedOnly: true }
  );

  assert.deepEqual(targets.map((entry) => entry.id), ["entry_missing", "entry_unresolved"]);
});

test("AI classification batch delegates version, write, outbox and audit to one command", async () => {
  const calls = [];
  const store = {
    applyCompanyDirectoryClassification: async (command) => {
      calls.push(command);
      return { ok: true, id: "entry_1", versionId: "version_1", versionNo: 4, entry: { id: "entry_1" } };
    }
  };
  const result = await persistCompanyDirectoryAiClassification({
    store,
    entry: {
      id: "entry_1",
      title: "示例公司",
      type: "公司",
      entryRevision: 3,
      sections: { 投资领域: "其他 / 未明确领域" }
    },
    classification: {
      method: "ai",
      sourceSignature: "signature_1",
      categories: [{ level1: "企业服务", level2: "SaaS" }]
    },
    taxonomy,
    now: () => "2026-07-26T04:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].expectedRevision, 3);
  assert.equal(calls[0].auditType, "company.directory_category_classification.ai_applied");
  assert.equal(calls[0].source, "company_directory_ai_classification");
  assert.equal(result.versionId, "version_1");
});

test("AI classification batch fails closed when the atomic command fails", async () => {
  const result = await persistCompanyDirectoryAiClassification({
    store: {
      applyCompanyDirectoryClassification: async () => ({ ok: false, error: "version failed" })
    },
    entry: {
      id: "entry_1",
      title: "示例公司",
      type: "公司",
      entryRevision: 2,
      sections: {}
    },
    classification: {
      method: "ai",
      categories: [{ level1: "企业服务", level2: "SaaS" }]
    },
    taxonomy
  });

  assert.equal(result.ok, false);
});

test("AI classification batch treats atomic audit failure as an uncommitted command", async () => {
  const result = await persistCompanyDirectoryAiClassification({
    store: {
      applyCompanyDirectoryClassification: async () => ({ ok: false, error: "audit unavailable" })
    },
    entry: {
      id: "entry_2",
      title: "审计告警公司",
      type: "公司",
      entryRevision: 4,
      sections: {}
    },
    classification: {
      method: "ai",
      categories: [{ level1: "企业服务", level2: "SaaS" }]
    },
    taxonomy
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /audit unavailable/);
});

test("leased classification carries original snapshot and ownership and refuses unfenced fallback", async () => {
  const entry = { id: "entry", type: "公司", status: "已发布", title: "Company" };
  const executionLease = { jobId: "job", leaseId: "lease" };
  const classification = { method: "ai", categories: [{ level1: "企业服务", level2: "SaaS" }] };
  let calls = 0;
  const store = { recordEntryVersion: async () => ({ ok: true, id: "version", versionNo: 1 }),
    applyCompanyDirectoryClassification: async payload => {
      calls++;
      assert.equal(payload.expectedEntry, entry);
      assert.equal(payload.expectedTaxonomy, taxonomy);
      assert.equal(payload.executionLease, executionLease);
      return { ok: false, code: "JOB_EXECUTION_LEASE_LOST", error: "expired" };
    } };
  const result = await persistCompanyDirectoryAiClassification({ store, entry, classification, taxonomy, executionLease });
  assert.equal(result.code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(result.versionRecorded, false);
  assert.equal(calls, 1);
  assert.equal((await persistCompanyDirectoryAiClassification({ entry, classification, taxonomy, executionLease,
    store: { recordEntryVersion: async () => assert.fail("cannot snapshot then fall back to unfenced write"),
      writeEntryRecord: async () => assert.fail("cannot bypass the transactional guard") }
  })).code, "CLASSIFICATION_EXECUTION_UNAVAILABLE");
});
