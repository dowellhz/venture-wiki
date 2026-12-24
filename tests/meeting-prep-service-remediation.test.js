"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { createMeetingPrepService } = require("../meeting-prep/meeting-prep-service.js");
const { INDUSTRY_REPORT_SECTIONS } = require("../meeting-prep/meeting-prep-report-profile.js");

const NOW = "2026-07-20T00:00:00.000Z";

test("meeting prep service automatically repairs missing PDF analysis before the quality gate", async () => {
  let synthesisCalls = 0;
  const progress = [];
  const materialId = "pdf-1";
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "Copula", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    synthesizer: {
      synthesize: async (input) => {
        synthesisCalls += 1;
        if (synthesisCalls === 1) return { sections: {}, claims: [] };
        assert.ok(input.repairFindings.some(
          (finding) => finding.code === "supplemental_material_analysis_missing"
        ));
        return {
          sections: {
            materialAnalysis: {
              documents: [{
                filename: "Copula BP.pdf",
                summary: "覆盖团队、产品、客户、融资与收入预测。",
                keyClaims: ["团队来自 MiniMax", "产品为评测与 RL 环境", "客户尚待核实"],
                keyMetrics: ["融资 300 万美元", "收入预测 1000 万元"],
                assumptions: ["客户转化节奏待验证"],
                verificationItems: ["团队履历待公开核实"],
                questions: ["已有多少签约订单？"]
              }]
            }
          },
          claims: Array.from({ length: 5 }, (_, index) => ({
            text: `PDF 陈述 ${index + 1}`,
            domain: "company",
            confidence: 0.7,
            sourceIds: [materialId]
          }))
        };
      }
    },
    repository: { save: async () => Result.ok({ version: 1 }) }
  });

  const result = await service.generate({
    companyName: "Copula",
    supplementalMaterials: [{
      id: materialId,
      filename: "Copula BP.pdf",
      text: "商业计划材料。".repeat(1000),
      sourceType: "user_document",
      path: "feishu-file://copula"
    }]
  }, {
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true, result.error);
  assert.equal(synthesisCalls, 2);
  assert.equal(result.brief.quality.materialAnalysis.ok, true);
  assert.ok(progress.some((event) => event.status === "repairing"));
});

test("meeting prep service reconstructs PDF provenance when brief repair still omits source ids", async () => {
  let synthesisCalls = 0;
  let extractionCalls = 0;
  const materialId = "pdf-1";
  const materialAnalysis = {
    documents: [{
      filename: "无尽前沿_BP.pdf",
      summary: "材料系统描述了创始团队背景、核心产品路线、目标客户、融资计划与市场进入策略，相关内容均作为用户陈述等待公开核验。",
      keyClaims: [
        "材料称核心团队具有相关研发经历",
        "材料称产品面向企业级客户",
        "材料称已开始客户验证",
        "材料提出下一轮融资计划",
        "材料给出目标市场测算"
      ],
      keyMetrics: ["材料计划融资 1000 万元，具体口径待核实"],
      assumptions: ["客户转化速度与付费意愿仍需通过订单验证"],
      verificationItems: ["团队履历、客户名单和融资口径需要公开来源交叉核实"],
      questions: ["现有客户名单、合同金额和实际回款分别是什么？"]
    }]
  };
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "无尽前沿", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    synthesizer: {
      synthesize: async () => {
        synthesisCalls += 1;
        return { sections: { materialAnalysis }, claims: [] };
      },
      extractSupplementalMaterialClaims: async () => {
        extractionCalls += 1;
        return {
          documents: materialAnalysis.documents,
          claims: Array.from({ length: 5 }, (_, index) => ({
            text: `材料可追溯陈述 ${index + 1}`,
            domain: "materialAnalysis",
            confidence: 0.7,
            sourceIds: [materialId],
            inference: false
          }))
        };
      }
    },
    repository: { save: async () => Result.ok({ version: 2 }) }
  });

  const result = await service.generate({
    companyName: "无尽前沿",
    supplementalMaterials: [{
      id: materialId,
      filename: "无尽前沿_BP.pdf",
      text: "商业计划材料。".repeat(1000),
      sourceType: "user_document",
      path: "feishu-file://endless"
    }]
  });

  assert.equal(result.ok, true, result.error);
  assert.equal(synthesisCalls, 2);
  assert.equal(extractionCalls, 1);
  assert.equal(result.brief.quality.materialAnalysis.ok, true);
  assert.equal(result.brief.claims.filter(
    (claim) => claim.sourceIds.includes(materialId)
  ).length, 5);
  assert.deepEqual(result.brief.researchTrace.qualityRepair.repairedCodes, [
    "supplemental_material_claims_missing"
  ]);
});

test("meeting prep service automatically revises a report blocked by the final quality gate", async () => {
  let repairCalls = 0;
  const progress = [];
  const incompleteReport = INDUSTRY_REPORT_SECTIONS
    .filter((section) => ![
      "公司、产品与商业模式",
      "产业链、客户需求与价值捕获"
    ].includes(section))
    .map((section) => `# ${section}\n\n${"有来源的研究内容。".repeat(50)}`)
    .join("\n\n");
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "Copula", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    deepResearchService: {
      isEnabled: () => true,
      research: async () => Result.ok({
        value: {
          report: incompleteReport,
          sources: [{ id: "s1", url: "https://example.com/copula" }],
          claims: [],
          researchProgress: { discoveredSources: 1 }
        }
      })
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [{ url: "https://example.com/copula", excerpt: "Copula" }],
          sources: [{ id: "s1", url: "https://example.com/copula" }],
          claims: [],
          queries: [],
          coverage: { seeds: ["Copula"], coveredSeeds: ["Copula"], uncoveredSeeds: [] }
        }
      })
    },
    synthesizer: {
      synthesize: async () => ({ sections: {}, claims: [] }),
      repairResearchReport: async ({ findings, currentBrief }) => {
        repairCalls += 1;
        assert.ok(findings.some(
          (finding) => finding.code === "research_required_sections_missing"
        ));
        assert.equal(currentBrief.researchReportMarkdown, incompleteReport);
        return {
          researchReportMarkdown: INDUSTRY_REPORT_SECTIONS
            .map((section) => `# ${section}\n\n${"有来源的研究内容。".repeat(50)}`)
            .join("\n\n")
        };
      }
    },
    repository: { save: async () => Result.ok({ version: 2 }) }
  });

  const result = await service.generate({ companyName: "Copula" }, {
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(repairCalls, 1);
  assert.equal(result.brief.version, 2);
  assert.equal(result.brief.quality.ok, true);
  assert.deepEqual(result.brief.researchTrace.qualityRepair.repairedCodes, [
    "research_required_sections_missing"
  ]);
  assert.ok(progress.some((event) => (
    event.stage === "quality-gate" && event.status === "repairing"
  )));
});

test("meeting prep service automatically removes an unsupported person fabrication conclusion", async () => {
  const sourceUrl = "https://sustech.edu.cn/zh/faculties/yupeiyuan.html";
  const completeReport = (teamText) => INDUSTRY_REPORT_SECTIONS.map((section) => (
    `# ${section}\n\n${section === "创始人与核心团队" ? teamText : "有来源的研究内容。".repeat(50)}`
  )).join("\n\n");
  let auditCalls = 0;
  const service = createMeetingPrepService({
    now: () => NOW,
    knowledgeSource: {
      load: async () => ({
        company: { title: "三项纪元", dataStatus: "external-research-only" },
        leadership: [],
        industry: [],
        papers: [],
        recentDevelopments: []
      })
    },
    deepResearchService: {
      isEnabled: () => true,
      research: async () => Result.ok({
        value: {
          report: completeReport("余沛源的学术履历和专利可能虚构。"),
          sources: [{ id: "sustech", url: sourceUrl }],
          claims: [],
          researchProgress: { discoveredSources: 2 },
          completion: { finishReason: "stop", truncated: false }
        }
      })
    },
    resourceCollector: {
      isEnabled: () => true,
      collect: async () => Result.ok({
        value: {
          resources: [{
            id: "sustech",
            url: sourceUrl,
            excerpt: "余沛源，2017年 UCLA 博士，曾在 LBNL 从事博士后研究。",
            authority: { kind: "official_institution", level: "primary", score: 4 }
          }],
          sources: [{ id: "sustech", url: sourceUrl }],
          claims: [],
          queries: [],
          coverage: {
            seeds: ["余沛源"],
            coveredSeeds: ["余沛源"],
            uncoveredSeeds: []
          },
          personEvidence: {
            enabled: true,
            attempted: true,
            people: [{
              name: "余沛源",
              authoritySourceIds: ["sustech"],
              status: "authority_evidence_found"
            }],
            rounds: []
          }
        }
      })
    },
    synthesizer: {
      synthesize: async () => ({ sections: {}, claims: [] }),
      auditPersonClaims: async ({ currentBrief }) => {
        auditCalls += 1;
        if (/可能虚构/.test(currentBrief.researchReportMarkdown)) {
          return {
            available: true,
            claims: [{
              personName: "余沛源",
              claimType: "academic_profile",
              text: "学术履历和专利可能虚构",
              status: "authoritative_conflict",
              sourceUrls: [sourceUrl],
              blocking: true
            }]
          };
        }
        return {
          available: true,
          claims: [{
            personName: "余沛源",
            claimType: "company_relationship",
            text: "与三项纪元的正式关系仍待核实",
            status: "relationship_unresolved",
            sourceUrls: []
          }]
        };
      },
      repairResearchReport: async () => ({
        researchReportMarkdown: completeReport(
          "南方科技大学官方主页支持余沛源的公开学术履历；其与三项纪元的正式关系仍待核实。"
        )
      })
    },
    repository: { save: async () => Result.ok({ version: 3 }) }
  });

  const result = await service.generate({
    companyName: "三项纪元",
    attendeeNames: ["余沛源"]
  });

  assert.equal(result.ok, true);
  assert.equal(auditCalls, 2);
  assert.doesNotMatch(result.brief.researchReportMarkdown, /可能虚构/);
  assert.match(result.brief.researchReportMarkdown, /官方主页支持/);
  assert.equal(result.brief.quality.ok, true);
  assert.ok(result.brief.quality.findings.some(
    (item) => item.code === "person_company_relationship_unresolved"
  ));
});
