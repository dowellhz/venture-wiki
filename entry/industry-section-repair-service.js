"use strict";
const { isDeepStrictEqual } = require("node:util");
const { normalizeReportForStorage } = require("../shared/markdown-report-normalization-service.js");
const { Result } = require("../shared/result.js");
const { templates } = require("../shared/shared-config.js");
const { sourceRecordVersion } = require("../shared/source-record-version.js");
const { extractMarkdownSectionsByHeadings } = require("../shared/markdown-entry-sections.js");

function createIndustrySectionRepairService({ readEntry, readSource, sourceContentStore, writeSource, writeEntry,
  now = () => new Date().toISOString() }) {
  async function repair({ entryId, sourceId, apply = false } = {}) {
    let retainedSourceRef;
    try {
      const plan = await prepare(entryId, sourceId);
      if (!plan.ok) return plan;
      const { entry, source, field, sourceText, markdown, sections } = plan;
      const changed = entry.companyIntro !== markdown || !isDeepStrictEqual(entry.sections, sections);
      const summary = { entryId, sourceId, changed, sections: Object.keys(sections), sectionCount: Object.keys(sections).length };
      if (apply !== true || !changed) return Result.ok({ ...summary, applied: false, dryRun: apply !== true });
      let version = sourceRecordVersion(source);
      // Adopt legacy external bytes first. A failed later entry commit leaves a complete source.
      if (source[`${field}Ref`]) {
        const snapshot = await sourceContentStore.writeContent(source.id, `${field}.txt`, sourceText);
        retainedSourceRef = snapshot.ref;
        if (snapshot.ref !== source[`${field}Ref`]) {
          const migrated = { ...source, [`${field}Ref`]: snapshot.ref, [`${field}Bytes`]: snapshot.bytes, lintSourceVersion: version };
          await writeSource(migrated);
          version = migrated.lintSourceVersion;
        }
      }
      const next = { ...entry, companyIntro: markdown, sections, updatedAt: now() };
      next.versions = [{ at: next.updatedAt, by: "系统修复", reason: "修复行业报告分节结构", sourceId }, ...(entry.versions || [])];
      await writeEntry(next, { expectedSourceVersions: [{ id: source.id, version }] });
      return Result.ok({ ...summary, applied: true, dryRun: false, entryRevision: next.entryRevision, retainedSourceRef });
    } catch (error) {
      return Result.fail(error, { code: error.code || "INDUSTRY_SECTION_REPAIR_FAILED", ...(retainedSourceRef ? { retainedSourceRef } : {}) });
    }
  }

  async function prepare(entryId, sourceId) {
    if (typeof entryId !== "string" || !entryId.trim() || typeof sourceId !== "string" || !sourceId.trim()) {
      return Result.fail("必须指定条目和来源 ID", { code: "INDUSTRY_SECTION_REPAIR_ID_REQUIRED" });
    }
    const entry = await readEntry(entryId);
    if (!entry || entry.id !== entryId || entry.type !== "行业" || !Number.isSafeInteger(entry.entryRevision) || entry.entryRevision < 0) {
      return Result.fail("行业条目不存在或缺少权威版本", { code: "INDUSTRY_SECTION_REPAIR_ENTRY_INVALID" });
    }
    if (!Array.isArray(entry.sourceIds) || !entry.sourceIds.includes(sourceId)) {
      return Result.fail("指定来源不属于此条目", { code: "INDUSTRY_SECTION_REPAIR_SOURCE_INVALID" });
    }
    const source = await readSource(sourceId);
    if (!source || source.id !== sourceId) return Result.fail("来源不存在", { code: "INDUSTRY_SECTION_REPAIR_SOURCE_INVALID" });
    const field = source.parsedTextRef || source.parsedText ? "parsedText" : "rawText";
    const ref = source[`${field}Ref`];
    if (!ref && source[`${field}Truncated`] === true) return Result.fail("来源仅剩预览，不能用于修复", { code: "INDUSTRY_SECTION_REPAIR_SOURCE_INCOMPLETE" });
    const sourceText = String(ref ? await sourceContentStore.readContent(ref) : source[field] || "");
    if (!sourceText.trim() || Buffer.byteLength(sourceText) > 128 * 1024 * 1024) {
      return Result.fail("来源正文为空或超过限额", { code: "INDUSTRY_SECTION_REPAIR_SOURCE_INCOMPLETE" });
    }
    const markdown = normalizeReportForStorage(sourceText).trim();
    const sections = extractMarkdownSectionsByHeadings(markdown, templates.行业);
    if (Object.keys(sections).length < 6) return Result.fail("可解析行业章节不足 6 个", { code: "INDUSTRY_SECTION_REPAIR_SECTIONS_INCOMPLETE" });
    return Result.ok({ entry: structuredClone(entry), source: structuredClone(source), field, sourceText, markdown, sections });
  }
  return { repair };
}
module.exports = { createIndustrySectionRepairService };
