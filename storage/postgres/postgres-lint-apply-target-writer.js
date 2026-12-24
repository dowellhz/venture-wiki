const { validateSourceVersions, checkSourceVersions } = require("../../shared/source-record-version.js");
const { lintSourceVersion, sourceWithoutLintProjection } = require("./postgres-lint-source-writer.js");
const { lockLintRemediationFinding, saveLintRemediationOutcome } = require("./quality/postgres-lint-remediation-outcome.js");
const { lockSourceIdsWithClient, lockSourceLinkWritesWithClient } = require("./postgres-source-link-query.js");
const { Result } = require("../../shared/result.js");
const { withTransaction } = require("../../shared/unit-of-work.js");
const { normalizeLintState } = require("./postgres-lint-utils.js");

function createPostgresLintApplyTargetWriter({
  withClient,
  upsertSourceWithClient,
  upsertEntryWithClient,
  upsertIndustryReportWithClient,
  replaceLintStateWithClient,
  prepareEntryForStorage,
  stableHash,
  dateOrNull
} = {}) {
  async function commitLintApplyTarget({ finding = {}, state = {}, lintState, expectedRevision, expectedSourceVersion, expectedSourceVersions, expectedFinding, remediationOutcome, entryChanged = true } = {}) {
    const targetType = String(finding.targetType || "");
    const targetId = String(finding.targetId || "");
    if (!targetType || !targetId) return Result.fail("lint target required");
    if (expectedFinding && (expectedRevision === undefined || !remediationOutcome || lintState !== undefined || targetType !== "entry")) {
      return Result.fail("Invalid conditional remediation command", { code: "LINT_REPAIR_VERSION_REQUIRED" });
    }
    if (targetType === "source" && !/^[a-f0-9]{64}$/.test(expectedSourceVersion || "")) return Result.fail("Source version required", { code: "LINT_SOURCE_VERSION_REQUIRED" });
    const dependencies = expectedSourceVersions === undefined ? null : validateSourceVersions(expectedSourceVersions);
    if (dependencies && (!dependencies.ok || targetType !== "entry" || expectedRevision === undefined)) {
      return dependencies.ok ? Result.fail("来源依赖校验需要条目版本", { code: "LINT_REPAIR_VERSION_REQUIRED" }) : dependencies;
    }
    const nextLintState = normalizeLintState(lintState);
    return withClient((client) => (
      withTransaction(client, async (tx, { rollback }) => {
        let sourceVersion;
        if (targetType === "source") {
          const source = (state.sources || []).find((item) => String(item?.id || "") === targetId);
          if (!source) throw new Error("Source not found");
          if (expectedSourceVersion !== undefined) {
            if (!/^[a-f0-9]{64}$/.test(expectedSourceVersion || "")) return Result.fail("Invalid source version", { code: "LINT_SOURCE_VERSION_REQUIRED" });
            await lockSourceLinkWritesWithClient(tx);
            await lockSourceIdsWithClient(tx, [targetId]);
            const current = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=$1 FOR UPDATE", [targetId])).rows?.[0]?.data;
            if (!current || lintSourceVersion(current) !== expectedSourceVersion) return Result.fail("来源已变化或删除，请重新扫描", { code: "LINT_SOURCE_INPUT_CONFLICT" });
          }
          const data = sourceWithoutLintProjection(source);
          await upsertSourceWithClient(tx, data, { stableHash, dateOrNull });
          if (expectedSourceVersion !== undefined) {
            const saved = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=$1", [targetId])).rows?.[0]?.data;
            if (!saved || lintSourceVersion(saved) !== lintSourceVersion(data)) throw new Error("Source write not confirmed");
            sourceVersion = lintSourceVersion(saved);
          }
        } else if (targetType === "entry") {
          const entry = (state.entries || []).find((item) => String(item?.id || "") === targetId);
          if (!entry) throw new Error("Entry not found");
          if (expectedRevision !== undefined) {
            if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return Result.fail("Invalid repair version", { code: "LINT_REPAIR_VERSION_REQUIRED" });
            await lockSourceLinkWritesWithClient(tx);
            await lockSourceIdsWithClient(tx, [...(entry.sourceIds || []), ...(dependencies?.sourceVersions || []).map(item => item.id)]);
            const current = (await tx.query("SELECT revision FROM wiki_entries WHERE id=$1 FOR UPDATE", [targetId])).rows?.[0];
            if (!current || Number(current.revision) !== expectedRevision) return Result.fail("条目已变化或删除，请重新读取修复目标", { code: "LINT_REPAIR_INPUT_CONFLICT" });
          }
          if (dependencies?.sourceVersions.length) {
            const rows = (await tx.query("SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE",
              [dependencies.sourceVersions.map(item => item.id)])).rows || [];
            const checked = checkSourceVersions(dependencies.sourceVersions, rows.map(row => row.data));
            if (!checked.ok) return checked;
          }
          if (expectedFinding) {
            const locked = await lockLintRemediationFinding(tx, expectedFinding, targetId);
            if (!locked.ok) return locked;
          }
          if (entryChanged) {
            const prepared = await prepareEntryForStorage(entry);
            await upsertEntryWithClient(tx, prepared.entry);
            if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
          }
          if (expectedFinding) {
            const outcome = await saveLintRemediationOutcome(tx, remediationOutcome, expectedFinding);
            if (!outcome.ok) return rollback(outcome);
          }
        } else {
          throw new Error(`Unsupported lint target: ${targetType}`);
        }
        if (lintState !== undefined) await replaceLintStateWithClient(tx, nextLintState);
        const entryRevision = expectedRevision === undefined ? undefined
          : Number((await tx.query("SELECT revision FROM wiki_entries WHERE id=$1", [targetId])).rows?.[0]?.revision);
        if (expectedRevision !== undefined && (!Number.isSafeInteger(entryRevision) || (entryChanged ? entryRevision <= expectedRevision : entryRevision !== expectedRevision))) throw new Error("Repair version write not confirmed");
        return { ok: true, targetType, targetId, lintStateCommitted: lintState !== undefined || Boolean(expectedFinding), entryRevision, ...(sourceVersion ? { sourceVersion } : {}) };
      })
    ));
  }

  return {
    commitLintApplyTarget
  };
}

module.exports = {
  createPostgresLintApplyTargetWriter
};
