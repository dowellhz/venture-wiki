"use strict";

const { isFinancingFieldDump } = require("./company-financing-field-dump.js");
const { isCompanyIntroTemplateDump, inspectCompanyIntroSection } = require("./company-intro-section-quality.js");
const {
  inspectCompanyPublicationIntegrity,
  isBusinessModelOnlyFinancialSection
} = require("./company-publication-integrity.js");
const {
  buildDefinitionSuggestion,
  definitionSubjectMatchesCompany,
  inspectDefinitionFields,
  isCompanyDefinitionText
} = require("./rules/company-definition-quality-rules.js");
const {
  extractCeoCandidate,
  extractCeoName,
  inspectBasicInfoSync
} = require("./rules/company-people-quality-rules.js");
const {
  buildStructuredFinancingHistory,
  collectRounds,
  inspectFinancingContinuity
} = require("./rules/company-financing-quality-rules.js");
const {
  sanitizeUnsupportedFundingDates
} = require("./company-funding-source-integrity-service.js");
const {
  sanitizeUnsupportedLeadershipRoles
} = require("./company-leadership-source-integrity-service.js");
const {
  FINANCING_SECTIONS,
  financingDataToMarkdownText,
  hasValidFinancingData
} = require("../formatting/company-financing-data-service.js");
const {
  cleanGarbledFieldEvidence,
  inspectEvidenceHealth
} = require("./rules/company-evidence-quality-rules.js");
const {
  cleanPlaceholderOnlySections,
  inspectPlaceholderSections
} = require("./rules/company-placeholder-quality-rules.js");
const {
  buildChange,
  clean,
  cloneEntry
} = require("./rules/company-quality-utils.js");

function inspectCompanyQuality(entry = {}, { sources = [], profile = "" } = {}) {
  if (entry?.type && entry.type !== "公司") return { findings: [], suggestions: [] };
  const findings = [];
  const suggestions = [];
  inspectDefinitionFields(entry, findings, suggestions, { profile });
  findings.push(...inspectCompanyIntroSection(entry, { profile }));
  inspectBasicInfoSync(entry, findings, suggestions);
  inspectFinancingContinuity(entry, sources, findings, { profile });
  inspectEvidenceHealth(entry, findings);
  inspectPlaceholderSections(entry, findings, { profile });
  findings.push(...inspectCompanyPublicationIntegrity(entry, { sources, profile }));
  return { findings, suggestions };
}

function canonicalizeCompanyEntry(entry = {}, { sources = [], profile = "" } = {}) {
  if (entry?.type && entry.type !== "公司") {
    return { entry, changes: [], audit: inspectCompanyQuality(entry, { sources, profile }) };
  }
  const leadershipIntegrity = sanitizeUnsupportedLeadershipRoles(entry, sources);
  const fundingIntegrity = sanitizeUnsupportedFundingDates(leadershipIntegrity.entry, sources);
  const next = cloneEntry(fundingIntegrity.entry);
  const changes = [...leadershipIntegrity.changes, ...fundingIntegrity.changes];
  const replacement = buildDefinitionSuggestion(next);
  if (replacement) {
    if (clean(next.summary) && (!isCompanyDefinitionText(next.summary) || !definitionSubjectMatchesCompany(next.summary, next))) {
      next.summary = replacement;
      changes.push(buildChange("summary", "重建顶部摘要为公司定义式"));
    }
    const oneLine = clean(next.companyIntroData?.oneLine?.content);
    if (!oneLine) {
      next.companyIntroData = {
        ...(next.companyIntroData || {}),
        oneLine: {
          ...(next.companyIntroData?.oneLine || {}),
          content: replacement
        }
      };
      changes.push(buildChange("companyIntroData.oneLine.content", "补齐一句话简介为公司定义式"));
    }
    if (oneLine && (!isCompanyDefinitionText(oneLine) || !definitionSubjectMatchesCompany(oneLine, next))) {
      next.companyIntroData = {
        ...(next.companyIntroData || {}),
        oneLine: {
          ...(next.companyIntroData?.oneLine || {}),
          content: replacement
        }
      };
      changes.push(buildChange("companyIntroData.oneLine.content", "重建一句话简介为公司定义式"));
    }
    const introSection = clean(next.sections?.公司简介);
    if (introSection && (
      isCompanyIntroTemplateDump(introSection)
      || isFinancingFieldDump(introSection)
      || !isCompanyDefinitionText(introSection)
      || !definitionSubjectMatchesCompany(introSection, next)
    )) {
      next.sections = {
        ...(next.sections || {}),
        公司简介: replacement
      };
      changes.push(buildChange("sections.公司简介", "重建公司简介为公司定义式介绍"));
    }
  }
  const ceo = clean(next.companyIntroData?.basicInfo?.CEO);
  const ceoCandidate = extractCeoCandidate(next);
  if (!ceo && ceoCandidate) {
    next.companyIntroData = {
      ...(next.companyIntroData || {}),
      basicInfo: {
        ...(next.companyIntroData?.basicInfo || {}),
        CEO: ceoCandidate
      }
    };
    changes.push(buildChange("companyIntroData.basicInfo.CEO", "从 CEO/创始团队栏目回填公司基本信息"));
  }
  synchronizeStructuredFinancingSections(next, changes);
  const financingBackfill = buildStructuredFinancingHistory(next);
  if (financingBackfill?.changed) {
    next.sections = {
      ...(next.sections || {}),
      融资历史: financingBackfill.text
    };
    changes.push(buildChange("sections.融资历史", "从结构化融资轮次重建融资历史表"));
  }
  const cleanedEvidence = cleanGarbledFieldEvidence(next.fieldEvidence);
  if (cleanedEvidence.changed) {
    next.fieldEvidence = cleanedEvidence.items;
    changes.push(buildChange("fieldEvidence", "移除乱码证据摘录"));
  }
  const cleanedPlaceholders = cleanPlaceholderOnlySections(next.sections);
  if (cleanedPlaceholders.changed) {
    next.sections = cleanedPlaceholders.sections;
    changes.push(buildChange("sections", "移除无资料占位栏目"));
  }
  const misplacedBusinessModel = clean(next.sections?.财务与经营数据);
  if (isBusinessModelOnlyFinancialSection(
    misplacedBusinessModel,
    next.formattedSections?.财务与经营数据
  )) {
    const sections = { ...(next.sections || {}) };
    if (!clean(sections.商业模式)) sections.商业模式 = misplacedBusinessModel;
    delete sections.财务与经营数据;
    next.sections = sections;
    if (next.formattedSections?.财务与经营数据) {
      const formattedSections = { ...next.formattedSections };
      delete formattedSections.财务与经营数据;
      next.formattedSections = formattedSections;
    }
    changes.push(buildChange("sections.财务与经营数据", "将仅描述收入模式的内容移出财务栏目"));
  }
  return {
    entry: next,
    changes,
    audit: inspectCompanyQuality(next, { sources, profile })
  };
}

function synchronizeStructuredFinancingSections(entry, changes = []) {
  const sections = { ...(entry.sections || {}) };
  let changed = false;
  for (const section of FINANCING_SECTIONS) {
    const structured = entry.formattedSections?.[section];
    if (!hasValidFinancingData(structured, { section })) continue;
    const projected = financingDataToMarkdownText(structured, { section });
    if (!projected || sameContent(sections[section], projected)) continue;
    sections[section] = projected;
    changes.push(buildChange(`sections.${section}`, `从结构化${section}重建发布正文`));
    changed = true;
  }
  if (changed) entry.sections = sections;
  return entry;
}

function sameContent(left, right) {
  return clean(left).replace(/\s+/g, "") === clean(right).replace(/\s+/g, "");
}

module.exports = {
  inspectCompanyQuality,
  canonicalizeCompanyEntry,
  isCompanyDefinitionText,
  isFinancingFieldDump,
  extractCeoName,
  collectRounds,
  cleanPlaceholderOnlySections,
  synchronizeStructuredFinancingSections
};
