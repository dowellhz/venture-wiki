"use strict";

const {
  classifyCompanyEvidenceSource
} = require("../../shared-company/evidence/company-evidence-source-trust.js");

const ROLE_PATTERNS = Object.freeze({
  CEO: /CEO|首席执行官/i,
  创始团队: /联合创始人|共同创始人|创始人|创办人|创办者|创立者/i
});
const PENDING_ROLE_PATTERN = /未[^。；]{0,16}(?:明确|公开|披露|确认|找到)|无法确认|不详|未知|待核验/;

function sanitizeUnsupportedLeadershipRoles(entry = {}, sources = []) {
  if (entry?.type && entry.type !== "公司") return unchanged(entry);
  const evidenceTexts = collectIndependentLeadershipTexts(sources);
  if (!evidenceTexts.length) return unchanged(entry);
  const next = cloneEntry(entry);
  const changes = [];

  sanitizeLeadershipSection(next, "CEO", evidenceTexts, changes);
  sanitizeLeadershipSection(next, "创始团队", evidenceTexts, changes);
  sanitizeBasicInfoCeo(next, evidenceTexts, changes);

  return changes.length
    ? { entry: next, changed: true, changes }
    : unchanged(entry);
}

function sanitizeBasicInfoCeo(entry, evidenceTexts, changes) {
  const value = cleanText(entry.companyIntroData?.basicInfo?.CEO);
  if (!value) return;
  const names = extractLeadershipNames(value);
  if (names.length && hasExplicitLeadershipEvidence(names, ROLE_PATTERNS.CEO, evidenceTexts)) return;
  entry.companyIntroData.basicInfo.CEO = "";
  changes.push({
    field: "companyIntroData.basicInfo.CEO",
    reason: "CEO 身份未在独立来源中以 CEO 或首席执行官职务明确出现，已清空该字段"
  });
}

function sanitizeLeadershipSection(entry, section, evidenceTexts, changes) {
  const value = cleanText(entry.sections?.[section]);
  if (!value) return;
  const names = extractLeadershipNames(value);
  const explicitEvidence = names.length
    ? findExplicitLeadershipEvidence(names, ROLE_PATTERNS[section], evidenceTexts)
    : null;
  if (explicitEvidence) {
    if (PENDING_ROLE_PATTERN.test(value)) {
      replaceContradictoryLeadershipSection(entry, section, explicitEvidence.statement, changes);
    }
    return;
  }
  entry.sections[section] = "";
  if (section === "CEO" && entry.companyIntroData?.basicInfo) {
    entry.companyIntroData.basicInfo.CEO = "";
  }
  if (section === "创始团队" && entry.companyIntroData) {
    entry.companyIntroData.foundingTeam = { ...(entry.companyIntroData.foundingTeam || {}), content: "" };
  }
  changes.push({
    field: `sections.${section}`,
    reason: `${section}身份未在独立来源中以对应职务明确出现，已清空该字段，其他栏目保持不变`
  });
}

function hasExplicitLeadershipEvidence(names = [], rolePattern, evidenceTexts = []) {
  return Boolean(findExplicitLeadershipEvidence(names, rolePattern, evidenceTexts));
}

function findExplicitLeadershipEvidence(names = [], rolePattern, evidenceTexts = []) {
  for (const text of evidenceTexts) {
    for (const statement of splitLeadershipStatements(text)) {
      const name = names.find((candidate) => hasPositiveRoleAssociation(statement, candidate, rolePattern));
      if (name) return { name, statement };
    }
  }
  return null;
}

function replaceContradictoryLeadershipSection(entry, section, statement, changes) {
  const replacement = cleanText(statement).slice(0, 500);
  if (!replacement) return;
  entry.sections[section] = replacement;
  if (section === "CEO" && entry.companyIntroData?.basicInfo) {
    entry.companyIntroData.basicInfo.CEO = replacement;
  }
  if (section === "创始团队" && entry.companyIntroData) {
    entry.companyIntroData.foundingTeam = {
      ...(entry.companyIntroData.foundingTeam || {}),
      content: replacement
    };
  }
  changes.push({
    field: `sections.${section}`,
    reason: `${section}字段同时包含“身份未明确”和来源中的明确职务，已改为独立来源中的明确陈述`
  });
}

function splitLeadershipStatements(text = "") {
  return String(text || "")
    .split(/[。！？!?；;\n]+/)
    .map(cleanText)
    .filter(Boolean);
}

function hasPositiveRoleAssociation(statement, name, rolePattern) {
  const normalizedName = String(name || "").toLowerCase();
  const normalizedStatement = String(statement || "");
  const nameIndex = normalizedStatement.toLowerCase().indexOf(normalizedName);
  if (nameIndex < 0) return false;
  const pattern = new RegExp(rolePattern.source, rolePattern.flags.replace("g", ""));
  const match = pattern.exec(normalizedStatement);
  if (!match) return false;
  if (Math.abs(match.index - nameIndex) > 48) return false;
  const roleContext = normalizedStatement.slice(
    Math.max(0, match.index - 18),
    match.index + match[0].length + 24
  );
  return !/未(?:明确|公开|披露|确认|找到)|无法确认|不详|未知|不是|并非|非创始人|待核验/.test(roleContext);
}

function extractLeadershipNames(value = "") {
  const text = cleanText(value)
    .replace(/^(?:CEO|首席执行官|创始团队|创始人|联合创始人)\s*[:：]\s*/i, "");
  const names = [
    ...(text.match(/[\u4e00-\u9fa5·]{2,8}/g) || []),
    ...(text.match(/[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}/g) || [])
  ];
  return Array.from(new Set(names
    .map(cleanText)
    .filter((name) => !/法定代表人|执行董事|董事长|总经理|负责人|首席执行官|联合创始人|创始团队|创始人/.test(name))
    .filter((name) => name.length >= 2)))
    .slice(0, 6);
}

function collectIndependentLeadershipTexts(sources = []) {
  return (Array.isArray(sources) ? sources : [])
    .filter((source) => classifyCompanyEvidenceSource(source) !== "current_snapshot")
    .filter(hasAuditableSourceIdentity)
    .flatMap((source) => [
      source.parsedText,
      source.extractedMarkdown,
      source.summary,
      ...(Array.isArray(source.publicPages) ? source.publicPages.flatMap((page) => [
        page.rawText,
        page.rawMarkdown,
        page.text,
        page.markdown,
        page.searchSummary,
        page.searchSnippet
      ]) : [])
    ])
    .map((value) => String(value || ""))
    .filter((value) => value.trim());
}

function hasAuditableSourceIdentity(source = {}) {
  if (cleanText(source.id || source.sourceId || source.url || source.sourceUrl)) return true;
  return (Array.isArray(source.publicPages) ? source.publicPages : [])
    .some((page) => cleanText(page?.url || page?.sourceUrl));
}

function cloneEntry(entry) {
  return {
    ...entry,
    sections: { ...(entry.sections || {}) },
    companyIntroData: {
      ...(entry.companyIntroData || {}),
      basicInfo: { ...(entry.companyIntroData?.basicInfo || {}) },
      foundingTeam: entry.companyIntroData?.foundingTeam
        ? { ...entry.companyIntroData.foundingTeam }
        : undefined
    }
  };
}

function unchanged(entry) {
  return { entry, changed: false, changes: [] };
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  collectIndependentLeadershipTexts,
  extractLeadershipNames,
  findExplicitLeadershipEvidence,
  hasAuditableSourceIdentity,
  hasExplicitLeadershipEvidence,
  hasPositiveRoleAssociation,
  sanitizeUnsupportedLeadershipRoles
};
