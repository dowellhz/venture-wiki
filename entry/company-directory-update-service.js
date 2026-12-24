"use strict";

const { Result } = require("../shared/result.js");
const { buildCompanyInvestmentFieldSync } = require("../company/entry-integration-public.js");
const { isSmokeFixtureEntry } = require("../shared/transient-entry-policy.js");

const DIRECTORY_EVIDENCE_KEYS = new Set([
  "title",
  "type",
  "summary",
  "companyIntro",
  "companyIntroData",
  "sections"
]);

function createCompanyDirectoryUpdateService({
  classifyCompanyDirectory,
  readCompanyDirectoryTaxonomy
} = {}) {
  async function refreshAfterPatch({ entry = {}, patch = {}, actor = "" } = {}) {
    if (entry.type !== "公司" || isSmokeFixtureEntry(entry) || !hasDirectoryEvidencePatch(patch)) {
      return Result.ok({ changed: false, skipped: true });
    }
    const taxonomy = await readCompanyDirectoryTaxonomy?.() || [];
    if (typeof classifyCompanyDirectory !== "function") {
      return Result.fail("公司主营分类服务不可用，已取消保存以避免目录分类错误");
    }
    const classification = await classifyCompanyDirectory(entry, taxonomy, {
      actor: actor || "公司内容编辑"
    });
    if (!classification?.categories?.length) {
      return Result.fail("公司主营分类更新失败，已取消保存以避免目录分类错误");
    }
    entry.directoryCategoryClassification = classification;
    const sync = buildCompanyInvestmentFieldSync(entry, taxonomy);
    if (!sync) return Result.fail("公司主营分类无法同步，已取消保存以避免投资领域错误");
    Object.assign(entry, sync.entry);
    return Result.ok({ changed: true, classification: entry.directoryCategoryClassification });
  }

  return { refreshAfterPatch };
}

function hasDirectoryEvidencePatch(patch = {}) {
  return Object.keys(patch || {}).some((key) => DIRECTORY_EVIDENCE_KEYS.has(key));
}

module.exports = {
  createCompanyDirectoryUpdateService,
  hasDirectoryEvidencePatch
};
