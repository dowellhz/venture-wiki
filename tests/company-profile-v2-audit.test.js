"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fixtures = require("./fixtures/company-profile-v2/quality-cases.js");
const {
  auditCompanyProfileRecords,
  buildWriteEligibility,
  companyProfileCoreSectionsForLibrary,
  inspectCompanyProfileRecord,
  selectRecentRecords
} = require("../shared-company/company-profile-audit-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");

test("company profile audit uses the shared 16-section company contract", () => {
  assert.equal(companyProfileCoreSectionsForLibrary("company").length, 16);
  assert.equal(companyProfileCoreSectionsForLibrary("overseas").length, 16);
  assert.equal(buildWriteEligibility([]).coreSectionKeyCoverage.total, 0);
});

test("company profile audit counts the two domestic analysis fields and their evidence", () => {
  const item = inspectCompanyProfileRecord({
    id: "domestic-analysis",
    title: "示例科技",
    type: "公司",
    sections: {
      技术与产品壁垒: "专有评测数据形成持续优化闭环。",
      竞争格局与差异化: "直接竞品提供公有云服务，公司差异在私有化交付。"
    },
    fieldEvidence: [{
      fieldLabel: "技术与产品壁垒",
      status: "verified",
      sources: [{ sourceId: "source-moat" }]
    }, {
      fieldLabel: "竞争格局与差异化",
      status: "verified",
      sources: [{ sourceId: "source-competition" }]
    }]
  });

  assert.equal(item.profileFieldCount, 2);
  assert.equal(item.evidencedProfileFieldCount, 2);
});

test("company profile v2 audit reports current and shadow coverage without mutating fixtures", () => {
  const before = JSON.stringify(fixtures);
  const report = auditCompanyProfileRecords(fixtures, {
    library: "company",
    limit: 7
  });

  assert.equal(report.total, 7);
  assert.equal(report.profileV2Coverage.count, 1);
  assert.equal(report.fundingProjectionDriftCount, 1);
  assert.ok(report.unresolvedWarningCount > 6);
  assert.ok(report.shadowCoreSectionContentCoverage.count > report.coreSectionContentCoverage.count);
  assert.ok(report.items.find((item) => item.title === "BusinessNext").sectionProjectionChanges.includes("产品与服务"));
  assert.ok(report.items.find((item) => item.title === "Arrakis").sectionProjectionChanges.includes("公司定位"));
  assert.ok(report.items.find((item) => item.title === "Imagi").qualityWarningCodes.includes("missing_identity_domain"));
  assert.ok(report.items.find((item) => item.title === "Reformed").qualityWarningCodes.includes("weak_field_evidence"));
  assert.ok(report.qualityWarningCounts.some((item) => item.code === "missing_identity_domain"));
  assert.ok(report.remediationIntentCount > 0);
  assert.equal(JSON.stringify(fixtures), before);
});

test("company profile v2 audit selection is recent-first and limit-aware", () => {
  const selected = selectRecentRecords(fixtures, 2);

  assert.deepEqual(selected.map((item) => item.title), ["Reformed", "Imagi"]);
});

test("company profile v2 audit uses the write projection to report idempotent shadow state", () => {
  const source = fixtures.find((item) => item.title === "Reformed");
  const projected = applyCompanyProfileProjection(source, {
    mode: "write",
    generatedAt: source.updatedAt
  });
  const report = auditCompanyProfileRecords([projected], {
    library: "company",
    limit: 1,
    projectRecord: applyCompanyProfileProjection
  });

  assert.equal(report.profileV2Coverage.count, 1);
  assert.equal(report.shadowChangedCount, 0);
  assert.equal(report.items[0].storedProfileRevision, report.items[0].sourceRevision);
  assert.deepEqual(report.items[0].sectionProjectionChanges, []);
});

test("company profile v2 audit excludes explicitly isolated records from write convergence", () => {
  const source = fixtures.find((item) => item.title === "Reformed");
  const projected = applyCompanyProfileProjection(source, {
    mode: "write",
    generatedAt: source.updatedAt
  });
  const isolated = {
    ...projected,
    sections: {
      ...projected.sections
    },
    companyProfileQuality: {
      ...projected.companyProfileQuality,
      blocking: true,
      isolation: {
        schemaVersion: 1,
        status: "active",
        code: "entity_identity_conflict",
        reason: "关键来源指向不同主体。",
        severity: "high",
        actor: "test",
        isolatedAt: "2026-07-26T00:00:00.000Z",
        retryable: true,
        evidenceRefs: []
      }
    }
  };
  delete isolated.sections["产品与服务"];
  const report = auditCompanyProfileRecords([isolated], {
    library: "company",
    projectRecord: applyCompanyProfileProjection
  });

  assert.equal(report.isolatedRecordCount, 1);
  assert.equal(report.shadowChangedCount, 1);
  assert.equal(report.writeEligibility.total, 0);
  assert.equal(report.writeEligibility.shadowChangedCount, 0);
  assert.equal(report.isolatedItems[0].id, isolated.id);
  assert.ok(report.items[0].qualityWarningCodes.includes("entity_identity_conflict"));
});

test("company profile v2 audit script exposes read-only library selection", async () => {
  const {
    parseArgs,
    runAudit,
    shouldFailWriteReadiness
  } = await import("../scripts/audit-company-profile-v2.mjs");
  const options = parseArgs(["--library", "company", "--limit", "1"]);
  const calls = [];
  const result = await runAudit({
    readEntriesByType: async (type) => {
      calls.push(type);
      return fixtures;
    },
    readUsCompanyRecords: async () => {
      throw new Error("overseas reader must not run");
    }
  }, options);

  assert.deepEqual(options, {
    library: "company",
    limit: 1,
    requireWriteReady: false,
    help: false
  });
  assert.deepEqual(calls, ["公司"]);
  assert.equal(result.mode, "read-only-shadow");
  assert.equal(result.writeReadiness.ready, false);
  assert.ok(result.writeReadiness.blockingIssues.some((item) => item.code === "incomplete_audit_scope"));
  assert.equal(result.reports.company.total, 1);
  assert.equal(result.reports.overseas, undefined);
  assert.equal(shouldFailWriteReadiness(result, options), false);
  assert.equal(shouldFailWriteReadiness(result, {
    ...options,
    requireWriteReady: true
  }), true);
});

test("company profile v2 audit parses the enforced write-readiness gate", async () => {
  const { parseArgs } = await import("../scripts/audit-company-profile-v2.mjs");

  assert.deepEqual(
    parseArgs(["--library", "all", "--limit", "0", "--require-write-ready"]),
    {
      library: "all",
      limit: 0,
      requireWriteReady: true,
      help: false
    }
  );
});
