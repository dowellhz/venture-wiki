"use strict";

const { SECTION_KEYS } = require("./meeting-prep-contract.js");
const { inspectIndustryReportDepth } = require("./meeting-prep-report-profile.js");
const {
  inspectSupplementalMaterialAnalysis
} = require("./meeting-prep-material-analysis-service.js");

function createMeetingPrepQualityGateService({
  minimumSourceCount = 2,
  minimumClaimCoverage = 0.6
} = {}) {
  function inspect(brief = {}) {
    const findings = [];
    const missingSections = SECTION_KEYS.filter((key) => brief.sections?.[key] === undefined);
    if (missingSections.length) findings.push(finding("missing_sections", "fatal", missingSections.join(", ")));
    if (!brief.companyId && !brief.companyName && !brief.subjectName) {
      findings.push(finding("missing_subject", "fatal", "研究对象缺失"));
    } else if (!brief.companyId && !brief.companyName) {
      findings.push(finding("unresolved_company", "warn", "公司名称和实体待会中确认"));
    }
    const sourceIds = new Set(brief.sourceIds || []);
    if (sourceIds.size < minimumSourceCount) findings.push(finding("weak_sources", "warn", `仅有 ${sourceIds.size} 个来源`));
    const claims = Array.isArray(brief.claims) ? brief.claims : [];
    const sourcedClaims = claims.filter((claim) => (claim.sourceIds || []).length > 0);
    const claimCoverage = claims.length ? sourcedClaims.length / claims.length : 0;
    if (claims.length && claimCoverage < minimumClaimCoverage) {
      findings.push(finding("low_claim_coverage", "warn", `关键结论来源覆盖率 ${claimCoverage.toFixed(2)}`));
    }
    const papers = Array.isArray(brief.sections?.papers)
      ? brief.sections.papers
      : brief.sections?.papers ? [brief.sections.papers] : [];
    const unverifiedPapers = papers.filter((paper) => paper?.attribution?.status === "unverified");
    if (unverifiedPapers.length) findings.push(finding("unverified_papers", "warn", `${unverifiedPapers.length} 篇论文归属待核实`));
    const researchDepth = inspectIndustryReportDepth(brief.researchReportMarkdown);
    const isAgentic = brief.researchTrace?.mode === "agentic";
    if (isAgentic && brief.researchTrace?.completion?.truncated) {
      findings.push(finding(
        "research_report_output_truncated",
        "fatal",
        `深度研究模型输出达到上限（${brief.researchTrace.completion.outputTokens || "未知"} tokens）`
      ));
    }
    if (isAgentic && researchDepth.fatallyShort) {
      findings.push(finding("research_report_too_short", "fatal", `深度研究正文仅 ${researchDepth.chars} 字符`));
    } else if (isAgentic && researchDepth.tooShort) {
      findings.push(finding("research_report_thin", "warn", `深度研究正文仅 ${researchDepth.chars} 字符`));
    }
    if (isAgentic && researchDepth.missingSections.length) {
      findings.push(finding(
        "research_required_sections_missing",
        "fatal",
        `深度研究缺少必要章节：${researchDepth.missingSections.join("、")}`
      ));
    }
    if (isAgentic && researchDepth.abruptlyTruncated) {
      findings.push(finding("research_report_abrupt_end", "fatal", "深度研究正文停在标题或未完成句子"));
    }
    if (isAgentic && researchDepth.structurallyThin) {
      findings.push(finding(
        "research_structure_incomplete",
        "warn",
        `行业研究标准章节仅命中 ${researchDepth.matchedSections.length} 个`
      ));
    }
    if (hasNoCurrentResearchEvidence(brief)) {
      findings.push(finding(
        "research_evidence_missing",
        "fatal",
        "人物与技术主题未形成可核验的持久化来源，深度研究计数不能替代实际证据"
      ));
    }
    const materialQuality = inspectSupplementalMaterialAnalysis(brief);
    findings.push(...materialQuality.findings);
    const personQuality = inspectPersonClaimQuality(brief);
    findings.push(...personQuality.findings);
    if (brief.researchTrace?.mode === "domain-fallback" && hasDeepResearchFailure(brief.gaps)) {
      findings.push(finding(
        "deep_research_degraded",
        "warn",
        "深度研究服务失败，报告使用领域检索与结构化材料分析降级生成"
      ));
    }
    const fatal = findings.some((item) => item.severity === "fatal");
    return {
      ok: !fatal,
      score: Math.max(0, 100 - findings.reduce((sum, item) => sum + (item.severity === "fatal" ? 35 : 8), 0)),
      claimCoverage,
      researchDepth,
      materialAnalysis: materialQuality,
      personClaims: personQuality,
      findings
    };
  }
  return { inspect };
}

function inspectPersonClaimQuality(brief = {}) {
  const evidence = brief.personEvidence || {};
  const people = Array.isArray(evidence.people) ? evidence.people : [];
  const requestedPeople = Array.isArray(evidence.requestedPeople)
    ? evidence.requestedPeople
    : Array.isArray(brief.attendeeNames) ? brief.attendeeNames : [];
  const findings = [];
  if (evidence.enabled && !evidence.attempted && requestedPeople.length) {
    const unresolvedPeople = requestedPeople.filter((name) => (
      !hasAuthoritativePersonEvidence(people, name)
    ));
    if (unresolvedPeople.length) {
      findings.push(finding(
        "person_research_unavailable",
        "fatal",
        `人物专项检索未完成且无替代权威来源：${unresolvedPeople.join("、")}`,
        { people: unresolvedPeople, error: evidence.error || evidence.warning || "" }
      ));
    } else {
      findings.push(finding(
        "person_research_degraded",
        "warn",
        "人物专项检索降级，但其他研究路径已取得对应权威来源",
        {
          people: requestedPeople,
          error: evidence.error || evidence.warning || "",
          evidencePaths: evidence.evidencePaths || []
        }
      ));
    }
  }
  if (!people.length) return { ok: !findings.length, claims: [], findings };

  const weakPeople = people.filter((person) => !(person.authoritySourceIds || []).length);
  if (weakPeople.length) {
    findings.push(finding(
      "person_authority_coverage_low",
      "warn",
      `以下人物尚无权威来源：${weakPeople.map((person) => person.name).join("、")}`,
      { people: weakPeople.map((person) => person.name) }
    ));
  }

  const audit = brief.personClaimAudit || {};
  if (!audit.attempted || audit.available === false) {
    findings.push(finding(
      "person_claim_audit_unavailable",
      "fatal",
      "人物事实与负面结论审计不可用",
      { error: audit.error || "" }
    ));
    return { ok: false, claims: [], findings };
  }
  const claims = Array.isArray(audit.claims) ? audit.claims : [];
  if (hasPaperResearchContent(brief.sections?.papers)) {
    const academicPeople = new Set(claims
      .filter((claim) => claim.claimType === "academic_output")
      .map((claim) => claim.personName)
      .filter(Boolean));
    const missingAcademicAudit = people.filter((person) => !academicPeople.has(person.name));
    if (missingAcademicAudit.length) {
      findings.push(finding(
        "person_academic_claim_coverage_missing",
        "fatal",
        `论文与研究成果审计未覆盖：${missingAcademicAudit.map((person) => person.name).join("、")}`,
        { people: missingAcademicAudit.map((person) => person.name) }
      ));
    }
  }
  const evidenceDowngrades = claims.filter((claim) => (
    claim.statusAdjustmentReason === "source_required_for_status"
  ));
  if (evidenceDowngrades.length) {
    findings.push(finding(
      "person_claim_evidence_downgraded",
      "warn",
      `${evidenceDowngrades.length} 条人物断言因缺少逐条来源已降级为公开证据不足`,
      { claims: evidenceDowngrades }
    ));
  }
  const auditedPeople = new Set(claims.map((claim) => claim.personName).filter(Boolean));
  const missingAuditPeople = people.filter((person) => !auditedPeople.has(person.name));
  if (missingAuditPeople.length) {
    findings.push(finding(
      "person_claim_coverage_missing",
      "fatal",
      `人物断言审计未覆盖：${missingAuditPeople.map((person) => person.name).join("、")}`,
      { people: missingAuditPeople.map((person) => person.name) }
    ));
  }
  const unsourcedFacts = claims.filter((claim) => (
    ["supported", "authoritative_conflict"].includes(claim.status)
    && !(claim.sourceUrls || []).length
  ));
  if (unsourcedFacts.length) {
    findings.push(finding(
      "person_claim_source_missing",
      "fatal",
      `人物已核实或权威冲突结论缺少逐条来源（${unsourcedFacts.length} 条）`,
      { claims: unsourcedFacts }
    ));
  }
  addClaimStatusFinding(findings, claims, "unsupported_negative", {
    code: "unsupported_negative_person_claim",
    severity: "fatal",
    message: "报告包含由“未搜到”错误升级的虚构、造假或严重风险结论"
  });
  addClaimStatusFinding(findings, claims, "authoritative_conflict", {
    code: "authoritative_person_evidence_conflict",
    severity: "fatal",
    message: "报告结论与已找到的权威人物来源相反"
  });
  const blockingConflicts = claims.filter((claim) => claim.status === "conflicting" && claim.blocking);
  if (blockingConflicts.length) {
    findings.push(finding(
      "person_authoritative_sources_conflicting",
      "fatal",
      "人物关键事实存在无法自动消解的权威来源冲突",
      { claims: blockingConflicts }
    ));
  }
  const unresolved = claims.filter((claim) => claim.status === "relationship_unresolved");
  if (unresolved.length) {
    findings.push(finding(
      "person_company_relationship_unresolved",
      "warn",
      `${unresolved.length} 条人物与目标公司关系待核实`,
      { claims: unresolved }
    ));
  }
  const fatal = findings.some((item) => item.severity === "fatal");
  return { ok: !fatal, claims, findings };
}

function hasAuthoritativePersonEvidence(people = [], requestedName = "") {
  const target = cleanPersonName(requestedName);
  return people.some((person) => (
    [person.name, ...(person.aliases || [])].some((name) => cleanPersonName(name) === target)
    && (person.authoritySourceIds || []).length
  ));
}

function cleanPersonName(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function addClaimStatusFinding(findings, claims, status, definition) {
  const matched = claims.filter((claim) => claim.status === status);
  if (!matched.length) return;
  findings.push(finding(
    definition.code,
    definition.severity,
    `${definition.message}（${matched.length} 条）`,
    { claims: matched }
  ));
}

function hasDeepResearchFailure(gaps = []) {
  return (Array.isArray(gaps) ? gaps : []).some((gap) => gap?.domain === "deepResearch");
}

function hasNoCurrentResearchEvidence(brief = {}) {
  const trace = brief.researchTrace || {};
  if (!["agentic", "domain-fallback"].includes(trace?.mode)) return false;
  const coverage = trace.resourceCoverage || {};
  const seeds = Array.isArray(coverage.seeds) ? coverage.seeds : [];
  const coveredSeeds = Array.isArray(coverage.coveredSeeds) ? coverage.coveredSeeds : [];
  return seeds.length > 0 && coveredSeeds.length === 0;
}

function hasPaperResearchContent(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === "object" && Object.keys(value).length);
}

function finding(code, severity, message, detail = null) {
  return { code, severity, message, ...(detail ? { detail } : {}) };
}

module.exports = {
  createMeetingPrepQualityGateService,
  inspectPersonClaimQuality
};
