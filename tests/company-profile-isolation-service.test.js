"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  applyCompanyProfileQualityIsolation,
  buildCompanyProfileIsolation,
  isCompanyProfileRecordIsolated
} = require("../shared-company/company-profile-isolation-service.js");
const {
  createCompanyProfileIsolationCommandService
} = require("../company/company-profile-isolation-command-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");

test("active high-risk isolation survives Profile V2 reprojection", () => {
  const isolation = buildCompanyProfileIsolation({
    code: "entity_identity_conflict",
    reason: "公开来源指向两个无法可靠合并的同名主体。",
    actor: "test",
    isolatedAt: "2026-07-26T00:00:00.000Z"
  });
  const source = {
    id: "entry_isolated",
    type: "公司",
    title: "AegisAI",
    updatedAt: "2026-07-26T00:00:00.000Z",
    sections: { 公司简介: "存在同名主体，当前内容保留待核验。" },
    companyProfileQuality: applyCompanyProfileQualityIsolation({}, { isolation })
  };

  const projected = applyCompanyProfileProjection(source, {
    mode: "write",
    generatedAt: source.updatedAt
  });

  assert.equal(projected.companyProfileQuality.blocking, true);
  assert.deepEqual(projected.companyProfileQuality.isolation, isolation);
  assert.equal(isCompanyProfileRecordIsolated(projected), true);
  assert.ok(projected.companyProfileQuality.warnings.some((warning) => (
    warning.code === "entity_identity_conflict"
    && warning.severity === "high"
    && warning.blocking === true
  )));
});

test("isolation command preserves content and records a recoverable version", async () => {
  const writes = [];
  const entry = {
    id: "entry_company",
    type: "公司",
    title: "Acme",
    status: "已发布",
    entryRevision: 2,
    sections: { 公司简介: "原有正文" },
    companyProfileQuality: { warnings: [] }
  };
  const service = createCompanyProfileIsolationCommandService({
    readEntry: async () => entry,
    updateCompanyProfileIsolation: async (entryId, patch, options) => {
      writes.push({ entryId, patch, options });
      return { ok: true, versionId: "version_before" };
    },
    now: () => "2026-07-26T00:00:00.000Z"
  });

  const result = await service.isolateEntry({
    entryId: entry.id,
    code: "entity_identity_conflict",
    reason: "关键来源指向不同主体。",
    actor: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "isolated");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].entryId, entry.id);
  assert.equal(writes[0].patch.companyProfileQuality.blocking, true);
  assert.equal(writes[0].options.expectedRevision, 2);
  assert.equal(writes[0].options.source, "company_profile_isolation");
  assert.equal(result.versionId, "version_before");
});

test("isolation command can persist through the narrow profile isolation command", async () => {
  const calls = [];
  const service = createCompanyProfileIsolationCommandService({
    readEntry: async () => ({
      id: "entry_company",
      type: "公司",
      title: "Acme",
      entryRevision: 4,
      companyProfileQuality: {}
    }),
    updateCompanyProfileIsolation: async (...args) => {
      calls.push(args);
      return { ok: true, versionId: "version_before" };
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });

  const result = await service.isolateEntry({
    entryId: "entry_company",
    code: "entity_identity_conflict",
    reason: "关键来源冲突。"
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "entry_company");
  assert.equal(calls[0][1].companyProfileQuality.blocking, true);
  assert.equal(calls[0][2].expectedRevision, 4);
});

test("isolation CLI defaults to dry-run and requires an exact commit for writes", async () => {
  const {
    parseArgs,
    validateOptions
  } = await import("../scripts/isolate-company-profile-entry.mjs");
  const preview = parseArgs([
    "--entry-id", "entry_company",
    "--code", "entity_identity_conflict",
    "--reason", "关键来源指向不同主体。"
  ]);

  assert.equal(preview.execute, false);
  assert.doesNotThrow(() => validateOptions(preview));
  assert.throws(() => validateOptions({
    ...preview,
    execute: true
  }), /--expected-commit/);
});
