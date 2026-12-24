"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyVersionRestoreService } = require("../us-company/version-restore-service.js");

test("US company version restore snapshots current state before restoring", async () => {
  const calls = [];
  const service = createUsCompanyVersionRestoreService({
    now: () => "2026-08-16T09:00:00.000Z",
    store: {
      readUsCompanyById: async () => ({ id: "us_1", title: "Current", status: "已发布" }),
      getUsCompanyVersion: async () => ({
        companyId: "us_1",
        snapshot: { id: "us_1", title: "Before", status: "已发布" }
      }),
      recordUsCompanyVersion: async ({ company, source }) => {
        calls.push(["version", company.title, source]);
        return { ok: true, id: "rollback_1" };
      },
      upsertUsCompanyRecord: async (company) => {
        calls.push(["write", company.title, company.updatedAt]);
        return { ok: true };
      }
    }
  });

  const result = await service.restore({ companyId: "us_1", versionId: "version_1", actor: "Codex" });

  assert.equal(result.ok, true);
  assert.equal(result.rollbackVersionId, "rollback_1");
  assert.deepEqual(calls, [
    ["version", "Current", "us_company_version_restore_before"],
    ["write", "Before", "2026-08-16T09:00:00.000Z"]
  ]);
});

test("US company version restore refuses a version from another company", async () => {
  const service = createUsCompanyVersionRestoreService({
    store: {
      readUsCompanyById: async () => ({ id: "us_1" }),
      getUsCompanyVersion: async () => ({ companyId: "us_2", snapshot: { id: "us_2" } }),
      recordUsCompanyVersion: async () => ({ ok: true }),
      upsertUsCompanyRecord: async () => ({ ok: true })
    }
  });

  const result = await service.restore({ companyId: "us_1", versionId: "version_2" });

  assert.equal(result.ok, false);
  assert.match(result.error, /another company/);
});
