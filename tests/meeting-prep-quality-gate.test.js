"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ensureSections } = require("../meeting-prep/meeting-prep-brief-builder-service.js");
const { createMeetingPrepQualityGateService } = require("../meeting-prep/meeting-prep-quality-gate-service.js");
const { INDUSTRY_REPORT_SECTIONS } = require("../meeting-prep/meeting-prep-report-profile.js");

function completeAgenticReport() {
  return INDUSTRY_REPORT_SECTIONS.map((section) => (
    `# ${section}\n\n${"完整研究内容、证据说明与核验结论。".repeat(40)}`
  )).join("\n\n");
}

test("meeting prep quality gate reports citation coverage and unverified papers", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyId: "company_1",
    sections: ensureSections({
      papers: [{ attribution: { status: "unverified" } }]
    }),
    sourceIds: ["s1", "s2"],
    claims: [
      { text: "cited", sourceIds: ["s1"] },
      { text: "uncited", sourceIds: [] }
    ]
  });
  assert.equal(quality.ok, true);
  assert.equal(quality.claimCoverage, 0.5);
  assert.deepEqual(quality.findings.map((item) => item.code), ["low_claim_coverage", "unverified_papers"]);
});

test("meeting prep quality gate blocks missing research subject or section contract", () => {
  const quality = createMeetingPrepQualityGateService().inspect({ sections: {} });
  assert.equal(quality.ok, false);
  assert.deepEqual(quality.findings.slice(0, 2).map((item) => item.code), ["missing_sections", "missing_subject"]);
});

test("meeting prep quality gate tolerates a sparse model paper explanation object", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    subjectName: "刘童璇 · xLLM",
    sections: ensureSections({ papers: { summary: "暂无公开论文" } }),
    claims: [],
    sourceIds: []
  });
  assert.equal(quality.ok, true);
  assert.ok(quality.findings.some((item) => item.code === "unresolved_company"));
});

test("meeting prep quality gate blocks an agentic report with no substantive body", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    researchTrace: { mode: "agentic" },
    researchReportMarkdown: "# 执行摘要与核心结论\n\n太短。",
    sections: ensureSections({}),
    claims: [],
    sourceIds: ["s1", "s2"]
  });
  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_report_too_short"));
  assert.ok(quality.findings.some((item) => item.code === "research_structure_incomplete"));
});

test("meeting prep quality gate rejects long agentic prose with no relevant search evidence", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    researchTrace: {
      mode: "agentic",
      resourceCoverage: {
        seeds: ["刘童璇", "xLLM"],
        coveredSeeds: [],
        uncoveredSeeds: ["刘童璇", "xLLM"]
      },
      deepResearchProgress: { discoveredSources: 0 }
    },
    researchReportMarkdown: "# 执行摘要与核心结论\n\n" + "缺少可靠资料。".repeat(800),
    sections: ensureSections({}),
    claims: [],
    sourceIds: ["wrong-name-source"]
  });
  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_evidence_missing"));
});

test("meeting prep quality gate does not treat heartbeat URL counts as persisted evidence", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "无尽前沿",
    attendeeNames: ["陈思衡"],
    researchTrace: {
      mode: "agentic",
      resourceCoverage: {
        seeds: ["陈思衡"],
        coveredSeeds: [],
        uncoveredSeeds: ["陈思衡"]
      },
      deepResearchProgress: { discoveredSources: 47 }
    },
    researchReportMarkdown: completeAgenticReport(),
    sections: ensureSections({}),
    claims: [],
    sourceIds: []
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_evidence_missing"));
});

test("meeting prep quality gate blocks an empty domain fallback after incomplete agent research", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "无尽前沿",
    researchTrace: {
      mode: "domain-fallback",
      resourceCoverage: {
        seeds: ["陈思衡"],
        coveredSeeds: [],
        uncoveredSeeds: ["陈思衡"]
      }
    },
    sections: ensureSections({}),
    claims: [],
    sourceIds: []
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_evidence_missing"));
});

test("meeting prep quality gate does not treat an uploaded PDF as independent public evidence", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    sourceIds: ["deck-1"],
    sections: {
      executiveSummary: "用户材料声称公司已有收入，但尚无公开来源核实。",
      company: {},
      leadership: [],
      industry: {},
      papers: [],
      recentDevelopments: [],
      keyJudgments: {},
      questions: {},
      sources: [{ id: "deck-1", sourceType: "user_document", title: "RedX BP.pdf" }]
    },
    researchTrace: {
      mode: "domain-fallback",
      resourceCoverage: { seeds: ["RedX"], coveredSeeds: [] }
    }
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_evidence_missing"));
});

test("meeting prep quality gate blocks an extracted PDF that was not analyzed", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "Copula",
    researchTrace: {
      mode: "domain-fallback",
      supplementalMaterials: [{
        id: "deck-1",
        filename: "Copula BP.pdf",
        textChars: 12000
      }]
    },
    sections: ensureSections({
      sources: [{ id: "deck-1", sourceType: "user_document", title: "Copula BP.pdf" }]
    }),
    claims: [],
    sourceIds: ["deck-1"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "supplemental_material_analysis_missing"));
  assert.ok(quality.findings.some((item) => item.code === "supplemental_material_claims_missing"));
});

test("meeting prep quality gate accepts a complete agentic report", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    researchTrace: {
      mode: "agentic",
      completion: { finishReason: "stop", outputTokens: 18000, truncated: false }
    },
    researchReportMarkdown: completeAgenticReport(),
    sections: ensureSections({}),
    claims: [],
    sourceIds: ["s1", "s2"]
  });
  assert.equal(quality.ok, true);
  assert.equal(quality.researchDepth.missingSections.length, 0);
});

test("meeting prep quality gate blocks a report stopped by the model token limit", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    researchTrace: {
      mode: "agentic",
      completion: { finishReason: "length", outputTokens: 10000, truncated: true }
    },
    researchReportMarkdown: completeAgenticReport(),
    sections: ensureSections({}),
    claims: [],
    sourceIds: ["s1", "s2"]
  });
  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_report_output_truncated"));
});

test("meeting prep quality gate blocks missing tail sections and an abrupt heading", () => {
  const report = INDUSTRY_REPORT_SECTIONS.slice(0, -2).map((section) => (
    `# ${section}\n\n${"研究内容。".repeat(100)}`
  )).join("\n\n") + "\n\n### 商业模式";
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "RedX",
    researchTrace: { mode: "agentic" },
    researchReportMarkdown: report,
    sections: ensureSections({}),
    claims: [],
    sourceIds: ["s1", "s2"]
  });
  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => item.code === "research_required_sections_missing"));
  assert.ok(quality.findings.some((item) => item.code === "research_report_abrupt_end"));
});

test("meeting prep quality gate blocks unsupported negative person conclusions", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "三项纪元",
    attendeeNames: ["余沛源"],
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{
        name: "余沛源",
        authoritySourceIds: ["sustech", "patent"]
      }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "余沛源",
        claimType: "academic_profile",
        text: "报告称其学术履历和专利可能虚构",
        status: "unsupported_negative",
        sourceUrls: ["https://sustech.edu.cn/zh/faculties/yupeiyuan.html"]
      }]
    },
    sections: ensureSections({}),
    sourceIds: ["sustech", "patent"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some(
    (item) => item.code === "unsupported_negative_person_claim"
  ));
});

test("meeting prep quality gate keeps unresolved company relationships nonblocking", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "三项纪元",
    attendeeNames: ["余沛源"],
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{ name: "余沛源", authoritySourceIds: ["sustech"] }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "余沛源",
        claimType: "company_relationship",
        text: "尚未核实余沛源与三项纪元的正式关系",
        status: "relationship_unresolved",
        sourceUrls: []
      }]
    },
    sections: ensureSections({}),
    sourceIds: ["sustech", "patent"]
  });

  assert.equal(quality.ok, true);
  assert.ok(quality.findings.some(
    (item) => item.code === "person_company_relationship_unresolved"
      && item.severity === "warn"
  ));
});

test("meeting prep quality gate keeps source-missing status downgrades visible but nonblocking", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "无尽前沿",
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{ name: "陈思衡", authoritySourceIds: [] }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "陈思衡",
        claimType: "education",
        text: "材料称其为 CMU 博士，公开证据不足",
        status: "public_evidence_insufficient",
        sourceUrls: [],
        statusAdjustedFrom: "supported",
        statusAdjustmentReason: "source_required_for_status"
      }]
    },
    sections: ensureSections({}),
    sourceIds: ["deck", "web"]
  });

  assert.equal(quality.ok, true);
  assert.ok(quality.findings.some((item) => (
    item.code === "person_claim_evidence_downgraded"
      && item.severity === "warn"
  )));
  assert.ok(!quality.findings.some((item) => item.code === "person_claim_source_missing"));
});

test("meeting prep quality gate fails closed when person claim audit is unavailable", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "三项纪元",
    attendeeNames: ["余沛源"],
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{ name: "余沛源", authoritySourceIds: ["sustech"] }]
    },
    personClaimAudit: {
      attempted: true,
      available: false,
      error: "model timeout"
    },
    sections: ensureSections({}),
    sourceIds: ["sustech", "patent"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some(
    (item) => item.code === "person_claim_audit_unavailable"
  ));
});

test("meeting prep quality gate accepts ODR authority when dedicated person search degrades", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    subjectName: "张牧涵",
    attendeeNames: ["张牧涵"],
    personEvidence: {
      enabled: true,
      attempted: false,
      requestedPeople: ["张牧涵"],
      evidencePaths: ["open_deep_research"],
      warning: "Chromium Search timed out after 12000ms",
      people: [{
        name: "张牧涵",
        authoritySourceIds: ["pku-profile"],
        sourceIds: ["pku-profile"]
      }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "张牧涵",
        claimType: "identity_and_employment",
        text: "张牧涵任职于北京大学人工智能研究院",
        status: "supported",
        sourceUrls: ["https://www.ai.pku.edu.cn/info/1009/1772.htm"]
      }]
    },
    sections: ensureSections({}),
    sourceIds: ["pku-profile", "homepage"]
  });

  assert.equal(quality.ok, true);
  assert.ok(quality.findings.some((item) => (
    item.code === "person_research_degraded"
      && item.severity === "warn"
  )));
  assert.ok(!quality.findings.some((item) => item.code === "person_research_unavailable"));
});

test("meeting prep quality gate still blocks when dedicated and ODR person evidence are both absent", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    subjectName: "张牧涵",
    attendeeNames: ["张牧涵"],
    personEvidence: {
      enabled: true,
      attempted: false,
      requestedPeople: ["张牧涵"],
      error: "search unavailable",
      people: []
    },
    sections: ensureSections({}),
    sourceIds: ["generic-1", "generic-2"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some((item) => (
    item.code === "person_research_unavailable"
      && item.severity === "fatal"
  )));
});

test("meeting prep quality gate blocks paper sections without per-person academic audit coverage", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "无尽前沿",
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{ name: "陈思衡", authoritySourceIds: [] }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "陈思衡",
        claimType: "identity_and_employment",
        text: "公开身份待核实",
        status: "public_evidence_insufficient",
        sourceUrls: []
      }]
    },
    sections: ensureSections({
      papers: [{ summary: "报告讨论了团队论文与研究成果。" }]
    }),
    sourceIds: ["deck", "web"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some(
    (item) => item.code === "person_academic_claim_coverage_missing"
  ));
});

test("meeting prep quality gate blocks unsupported no-publications conclusions", () => {
  const quality = createMeetingPrepQualityGateService().inspect({
    companyName: "无尽前沿",
    personEvidence: {
      enabled: true,
      attempted: true,
      people: [{ name: "陈思衡", authoritySourceIds: [] }]
    },
    personClaimAudit: {
      attempted: true,
      available: true,
      claims: [{
        personName: "陈思衡",
        claimType: "academic_output",
        text: "报告仅因检索失败便声称陈思衡没有任何论文",
        status: "unsupported_negative",
        sourceUrls: [],
        blocking: true
      }]
    },
    sections: ensureSections({
      papers: [{ summary: "陈思衡没有任何论文。" }]
    }),
    sourceIds: ["deck", "web"]
  });

  assert.equal(quality.ok, false);
  assert.ok(quality.findings.some(
    (item) => item.code === "unsupported_negative_person_claim"
  ));
});
