"use strict";

const {
  extractPdfTextWithPdfParse
} = require("../ingest/material/pdf-text-extraction-service.js");
const { Result } = require("../shared/result.js");

function createMeetingSumPdfCoverageService({
  pdfTextExtractor = extractPdfTextWithPdfParse
} = {}) {
  async function inspect({ buffer, report = {} } = {}) {
    const extracted = await pdfTextExtractor(buffer, { preservePages: true });
    if (!extracted?.ok) {
      return Result.fail(extracted?.error || "生成后的 PDF 无法执行文本覆盖检查");
    }
    const renderedText = normalizeCoverageText(extracted.markdown);
    const requirements = collectCoverageRequirements(report);
    const missing = requirements.filter((requirement) => (
      requirement.anchors.some((anchor) => !renderedText.includes(anchor))
    ));
    const blankPages = (extracted.pages || [])
      .filter((page) => !normalizeCoverageText(page?.text))
      .map((page) => Number(page?.page || 0))
      .filter(Boolean);
    if (missing.length || blankPages.length) {
      const missingSummary = missing.slice(0, 5)
        .map((item) => item.label)
        .join("、");
      const blankSummary = blankPages.length ? `；空白页：${blankPages.join("、")}` : "";
      return Result.fail(
        `PDF 内容覆盖检查失败${missingSummary ? `：缺少 ${missingSummary}` : ""}${blankSummary}`,
        {
          details: {
            checkedCount: requirements.length,
            missing: missing.map((item) => item.label),
            blankPages
          }
        }
      );
    }
    return Result.ok({
      checkedCount: requirements.length,
      pageCount: Number(extracted.pageCount || extracted.pages?.length || 0),
      blankPages: []
    });
  }

  return { inspect };
}

function collectCoverageRequirements(report = {}) {
  const values = [];
  for (const [section, items] of Object.entries(report.sections || {})) {
    for (const [index, item] of (Array.isArray(items) ? items : []).entries()) {
      values.push({
        label: `栏目 ${section} 第 ${index + 1} 条`,
        text: item?.text
      });
    }
  }
  return values.flatMap((value) => {
    const normalized = normalizeCoverageText(stripInternalClaimMarkers(value.text));
    if (!normalized) return [];
    return [{
      label: value.label,
      anchors: coverageAnchors(normalized)
    }];
  });
}

function coverageAnchors(value = "") {
  if (value.length <= 64) return [value];
  return [value.slice(0, 32), value.slice(-32)];
}

function stripInternalClaimMarkers(value = "") {
  return String(value || "")
    .replace(
      /\s*[（(]\s*claim-[\w-]+(?:\s*[,，、]\s*claim-[\w-]+)*\s*[）)]/giu,
      ""
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

function normalizeCoverageText(value = "") {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

module.exports = {
  collectCoverageRequirements,
  coverageAnchors,
  createMeetingSumPdfCoverageService,
  normalizeCoverageText,
  stripInternalClaimMarkers
};
