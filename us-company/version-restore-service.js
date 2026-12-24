"use strict";

const { Result } = require("../shared/result.js");

function createUsCompanyVersionRestoreService({ store, now = () => new Date().toISOString() } = {}) {
  async function restore({ companyId = "", versionId = "", actor = "system", reason = "恢复 US 公司版本" } = {}) {
    const id = String(companyId || "").trim();
    const targetVersionId = String(versionId || "").trim();
    if (!id || !targetVersionId) return Result.fail("US company id and version id required");
    if (!store?.readUsCompanyById || !store?.getUsCompanyVersion) return Result.fail("US company version reader required");
    if (!store?.recordUsCompanyVersion || !store?.upsertUsCompanyRecord) return Result.fail("US company version writer required");
    const [current, version] = await Promise.all([
      store.readUsCompanyById(id),
      store.getUsCompanyVersion(targetVersionId)
    ]);
    if (!current) return Result.fail("US company not found");
    if (!version?.snapshot || String(version.companyId || version.company_id || "") !== id) {
      return Result.fail("US company version not found or belongs to another company");
    }
    const rollback = await store.recordUsCompanyVersion({
      company: current,
      actor,
      reason: `恢复版本前快照：${targetVersionId}`,
      source: "us_company_version_restore_before"
    });
    if (rollback?.ok !== true) return Result.fail(rollback?.error || "US company restore snapshot failed");
    const restoredAt = now();
    const next = {
      ...version.snapshot,
      id,
      updatedAt: restoredAt
    };
    const write = await store.upsertUsCompanyRecord(next, {
      companyId: id,
      updatedAt: restoredAt,
      status: next.status || current.status || "已发布"
    });
    if (write?.ok !== true) {
      return Result.fail(write?.error || "US company restore write failed", {
        rollbackVersionId: rollback.id || ""
      });
    }
    return Result.ok({
      companyId: id,
      restoredVersionId: targetVersionId,
      rollbackVersionId: rollback.id || "",
      restoredAt,
      reason
    });
  }

  return { restore };
}

module.exports = { createUsCompanyVersionRestoreService };
