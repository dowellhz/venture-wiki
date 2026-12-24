"use strict";

const { Result } = require("../shared/result.js");

const REPORT_REPAIRABLE_CODES = new Set([
  "research_report_too_short",
  "research_required_sections_missing",
  "research_report_abrupt_end",
  "unsupported_negative_person_claim",
  "authoritative_person_evidence_conflict",
  "person_academic_claim_coverage_missing",
  "person_claim_coverage_missing",
  "person_claim_source_missing"
]);
const MATERIAL_REPAIRABLE_CODES = new Set([
  "supplemental_material_analysis_missing",
  "supplemental_material_claims_missing"
]);
const REPAIRABLE_CODES = new Set([
  ...REPORT_REPAIRABLE_CODES,
  ...MATERIAL_REPAIRABLE_CODES
]);

function createMeetingPrepQualityRemediationService({ modelService } = {}) {
  function canRepair(quality = {}) {
    const codes = findingCodes(quality);
    return (
      typeof modelService?.repairResearchReport === "function"
      && hasMatchingCode(codes, REPORT_REPAIRABLE_CODES)
    ) || (
      typeof modelService?.extractSupplementalMaterialClaims === "function"
      && hasMatchingCode(codes, MATERIAL_REPAIRABLE_CODES)
    );
  }

  async function repair(brief = {}, context = {}, quality = {}) {
    if (!canRepair(quality)) return Result.fail("没有可自动修复的质量问题");
    const codes = findingCodes(quality);
    const repairedCodes = [...codes].filter((code) => REPAIRABLE_CODES.has(code));
    let repairedBrief = { ...brief };
    if (hasMatchingCode(codes, REPORT_REPAIRABLE_CODES)) {
      const repaired = await modelService.repairResearchReport({
        request: context.request,
        currentBrief: repairedBrief,
        findings: quality.findings.filter((finding) => REPORT_REPAIRABLE_CODES.has(finding?.code)),
        evidence: context.evidence,
        resources: context.resourceBundle?.resources || [],
        supplementalMaterials: context.request?.supplementalMaterials || []
      }, context);
      const report = String(repaired?.researchReportMarkdown || "").trim();
      if (!report) return Result.fail("模型未返回修复后的研究正文");
      repairedBrief.researchReportMarkdown = report;
    }
    if (hasMatchingCode(codes, MATERIAL_REPAIRABLE_CODES)) {
      const materialRepair = await modelService.extractSupplementalMaterialClaims({
        request: context.request,
        currentBrief: repairedBrief,
        supplementalMaterials: context.request?.supplementalMaterials || [],
        sources: context.resourceBundle?.resources || context.evidence?.sources || []
      }, context);
      const requiredClaims = quality.materialAnalysis?.requiredClaimCount || 1;
      if ((materialRepair?.claims || []).length < requiredClaims) {
        return Result.fail(`补充材料修复只返回 ${materialRepair?.claims?.length || 0} 条陈述`);
      }
      repairedBrief = mergeMaterialRepair(repairedBrief, materialRepair);
    }
    repairedBrief.researchTrace = {
      ...brief.researchTrace,
      qualityRepair: {
        attempted: true,
        repairedCodes
      }
    };
    if (repairedBrief.personEvidence?.people?.length
      && typeof modelService?.auditPersonClaims === "function") {
      const audit = await modelService.auditPersonClaims({
        request: context.request,
        currentBrief: repairedBrief,
        personEvidence: repairedBrief.personEvidence,
        sources: context.resourceBundle?.resources || context.evidence?.sources || []
      }, context);
      repairedBrief = {
        ...repairedBrief,
        personClaimAudit: {
          attempted: true,
          available: audit.available !== false,
          claims: audit.claims || []
        }
      };
    }
    return Result.ok({ brief: repairedBrief });
  }

  return { canRepair, repair };
}

function mergeMaterialRepair(brief, materialRepair) {
  const claims = [...(brief.claims || []), ...(materialRepair.claims || [])];
  return {
    ...brief,
    sections: {
      ...brief.sections,
      materialAnalysis: { documents: materialRepair.documents || [] }
    },
    claims: [...new Map(claims.map((claim) => [
      `${claim.domain || ""}:${claim.text || ""}`,
      claim
    ])).values()]
  };
}

function findingCodes(quality = {}) {
  return new Set((quality.findings || []).map((finding) => finding?.code).filter(Boolean));
}

function hasMatchingCode(codes, allowed) {
  return [...codes].some((code) => allowed.has(code));
}

module.exports = {
  MATERIAL_REPAIRABLE_CODES,
  REPAIRABLE_CODES,
  REPORT_REPAIRABLE_CODES,
  createMeetingPrepQualityRemediationService
};
