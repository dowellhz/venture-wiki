"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMeetingPrepQualityRemediationService
} = require("../meeting-prep/meeting-prep-quality-remediation-service.js");

test("meeting prep quality remediation revises only repairable content findings", async () => {
  let input;
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async (value) => {
        input = value;
        return { researchReportMarkdown: "# 修复后的完整报告\n\n正文" };
      }
    }
  });
  const quality = {
    findings: [
      { code: "research_required_sections_missing", severity: "fatal" },
      { code: "research_evidence_missing", severity: "fatal" }
    ]
  };
  const repaired = await service.repair({
    researchReportMarkdown: "# 原报告",
    researchTrace: { mode: "agentic" }
  }, {
    request: { companyName: "Copula" },
    evidence: { sources: [] }
  }, quality);

  assert.equal(repaired.ok, true);
  assert.deepEqual(input.findings.map((finding) => finding.code), [
    "research_required_sections_missing"
  ]);
  assert.equal(repaired.brief.researchReportMarkdown, "# 修复后的完整报告\n\n正文");
  assert.deepEqual(repaired.brief.researchTrace.qualityRepair.repairedCodes, [
    "research_required_sections_missing"
  ]);
});

test("meeting prep quality remediation rewrites unsupported person risk and reruns the audit", async () => {
  const calls = [];
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async (input) => {
        calls.push(["repair", input]);
        return {
          researchReportMarkdown: [
            "# 创始人与核心团队",
            "",
            "南方科技大学官方主页支持余沛源的公开学术履历；",
            "其与三项纪元的正式关系仍待核实。"
          ].join("\n")
        };
      },
      auditPersonClaims: async (input) => {
        calls.push(["audit", input]);
        return {
          available: true,
          claims: [{
            personName: "余沛源",
            claimType: "company_relationship",
            text: "其与三项纪元的正式关系仍待核实",
            status: "relationship_unresolved",
            sourceUrls: []
          }]
        };
      }
    }
  });

  const repaired = await service.repair({
    researchReportMarkdown: "余沛源的学术履历存在虚构风险。",
    researchTrace: { mode: "agentic" },
    personEvidence: {
      people: [{ name: "余沛源", authoritySourceIds: ["sustech"] }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{ status: "unsupported_negative" }]
    }
  }, {
    request: { companyName: "三项纪元", attendeeNames: ["余沛源"] },
    resourceBundle: {
      resources: [{
        id: "sustech",
        url: "https://sustech.edu.cn/zh/faculties/yupeiyuan.html"
      }]
    },
    evidence: { sources: [] }
  }, {
    findings: [{
      code: "unsupported_negative_person_claim",
      severity: "fatal"
    }]
  });

  assert.equal(repaired.ok, true);
  assert.deepEqual(calls.map(([name]) => name), ["repair", "audit"]);
  assert.match(repaired.brief.researchReportMarkdown, /官方主页支持/);
  assert.equal(repaired.brief.personClaimAudit.claims[0].status, "relationship_unresolved");
});

test("meeting prep quality remediation rejects nonrepairable and empty model output", async () => {
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async () => ({ researchReportMarkdown: "  " })
    }
  });
  assert.equal(service.canRepair({
    findings: [{ code: "research_evidence_missing" }]
  }), false);
  assert.equal((await service.repair({}, {}, {
    findings: [{ code: "research_evidence_missing" }]
  })).ok, false);
  assert.equal((await service.repair({}, {}, {
    findings: [{ code: "research_report_too_short" }]
  })).ok, false);
});

test("meeting prep quality remediation treats missing academic audit coverage as repairable", () => {
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async () => ({ researchReportMarkdown: "修复后的论文核验说明" })
    }
  });

  assert.equal(service.canRepair({
    findings: [{
      code: "person_academic_claim_coverage_missing",
      severity: "fatal"
    }]
  }), true);
});

test("meeting prep quality remediation can repair person coverage without an audit method", async () => {
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async () => ({
        researchReportMarkdown: "# 完整报告\n\n已补齐人物核验段落"
      })
    }
  });
  const repaired = await service.repair({
    personEvidence: { people: [{ name: "张三" }] }
  }, {
    request: { attendeeNames: ["张三"] }
  }, {
    findings: [{ code: "person_claim_coverage_missing" }]
  });

  assert.equal(repaired.ok, true);
  assert.equal(repaired.brief.personClaimAudit, undefined);
  assert.deepEqual(repaired.brief.researchTrace.qualityRepair.repairedCodes, [
    "person_claim_coverage_missing"
  ]);
});

test("meeting prep quality remediation rebuilds traceable claims from a retained PDF", async () => {
  let input;
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      extractSupplementalMaterialClaims: async (value) => {
        input = value;
        return {
          documents: [{
            filename: "无尽前沿_BP.pdf",
            summary: "结构化材料分析",
            keyClaims: ["团队", "产品", "客户"],
            keyMetrics: [],
            assumptions: [],
            verificationItems: [],
            questions: []
          }],
          claims: Array.from({ length: 3 }, (_, index) => ({
            text: `材料陈述 ${index + 1}`,
            domain: "materialAnalysis",
            confidence: 0.7,
            sourceIds: ["pdf-1"],
            inference: false,
            verificationStatus: "user_claim"
          }))
        };
      }
    }
  });
  const repaired = await service.repair({
    researchReportMarkdown: "# 已合格正文",
    sections: { materialAnalysis: {} },
    claims: [{ text: "公开陈述", domain: "company", sourceIds: ["web-1"] }]
  }, {
    request: {
      supplementalMaterials: [{
        id: "pdf-1",
        filename: "无尽前沿_BP.pdf",
        text: "材料正文"
      }]
    },
    evidence: { sources: [{ id: "web-1" }] }
  }, {
    materialAnalysis: { requiredClaimCount: 3 },
    findings: [{
      code: "supplemental_material_claims_missing",
      severity: "fatal"
    }]
  });

  assert.equal(repaired.ok, true);
  assert.equal(repaired.brief.researchReportMarkdown, "# 已合格正文");
  assert.equal(repaired.brief.sections.materialAnalysis.documents.length, 1);
  assert.equal(repaired.brief.claims.filter((claim) => claim.sourceIds.includes("pdf-1")).length, 3);
  assert.equal(input.supplementalMaterials[0].id, "pdf-1");
});

test("meeting prep quality remediation keeps a material gate blocked when extraction is insufficient", async () => {
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      extractSupplementalMaterialClaims: async () => ({ documents: [], claims: [] })
    }
  });
  const result = await service.repair({}, {
    request: { supplementalMaterials: [{ id: "pdf-1", text: "材料" }] }
  }, {
    materialAnalysis: { requiredClaimCount: 3 },
    findings: [{ code: "supplemental_material_claims_missing" }]
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /只返回 0 条陈述/);
});

test("meeting prep quality remediation can repair report and material findings together", async () => {
  const calls = [];
  const service = createMeetingPrepQualityRemediationService({
    modelService: {
      repairResearchReport: async () => {
        calls.push("report");
        return { researchReportMarkdown: "# 修复正文" };
      },
      extractSupplementalMaterialClaims: async () => {
        calls.push("material");
        return {
          documents: [{ filename: "BP.pdf", summary: "材料分析" }],
          claims: [{
            text: "材料陈述",
            sourceIds: ["pdf-1"],
            domain: "materialAnalysis"
          }]
        };
      }
    }
  });
  const result = await service.repair({
    sections: {},
    claims: []
  }, {
    request: { supplementalMaterials: [{ id: "pdf-1", text: "材料" }] },
    resourceBundle: { resources: [{ url: "https://example.com" }] }
  }, {
    findings: [
      { code: "research_report_too_short" },
      { code: "supplemental_material_claims_missing" }
    ]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["report", "material"]);
  assert.equal(result.brief.researchReportMarkdown, "# 修复正文");
  assert.deepEqual(result.brief.researchTrace.qualityRepair.repairedCodes, [
    "research_report_too_short",
    "supplemental_material_claims_missing"
  ]);
});
