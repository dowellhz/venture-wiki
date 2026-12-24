"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMeetingSumQualityGateService
} = require("../meeting-sum/meeting-sum-quality-gate-service.js");
const {
  createMeetingSumReportBuilderService
} = require("../meeting-sum/meeting-sum-report-builder-service.js");

test("meeting-sum report builder removes synthesis without claim references", () => {
  const builder = createMeetingSumReportBuilderService({ now: () => "2026-07-29T00:00:00.000Z" });
  const report = builder.build({
    request: { requestId: "req", requestedAt: "2026-07-29T00:00:00.000Z" },
    document: { id: "pdf", sha256: "hash", filename: "m.pdf", source: { id: "pdf" } },
    identity: { canonicalName: "星河科技", confidence: 0.9, ambiguous: false },
    evidence: {
      sources: [{ id: "pdf", sourceType: "user_pdf" }],
      sourceIds: ["pdf"],
      coverage: []
    },
    verification: {
      claims: [{
        id: "c1",
        text: "公司销售企业软件",
        domain: "products",
        sourceRefs: ["pdf"],
        claimType: "reported",
        verificationStatus: "unverified"
      }],
      conflicts: [],
      findings: []
    },
    synthesizedSections: {
      products: [
        { text: "公司销售企业软件", claimIds: ["c1"], kind: "fact" },
        { text: "公司拥有百亿元市场", claimIds: [], kind: "fact" }
      ]
    }
  });

  assert.equal(report.sections.products.length, 1);
  assert.equal(report.sections.products[0].text, "公司销售企业软件");
  assert.match(report.sectionNotes.products, /尚未获得独立核实/);
  assert.doesNotMatch(JSON.stringify(report.sections), /材料称|未获外部核实/);
  assert.doesNotMatch(JSON.stringify(report.sections), /百亿元市场/);
});

test("meeting-sum report builder retains every extracted material claim even when synthesis omits one", () => {
  const builder = createMeetingSumReportBuilderService();
  const report = builder.build({
    request: { requestId: "req-all", requestedAt: "2026-07-29T00:00:00.000Z" },
    document: { id: "pdf", sha256: "hash-all", filename: "m.pdf" },
    identity: { canonicalName: "无涯智远", confidence: 0.9, ambiguous: false },
    evidence: {
      sources: [{ id: "pdf", sourceType: "user_pdf" }],
      sourceIds: ["pdf"],
      coverage: []
    },
    verification: {
      claims: [
        {
          id: "team",
          text: "张牧涵为核心团队成员",
          domain: "leadership",
          sourceRefs: ["pdf"],
          claimType: "reported",
          verificationStatus: "unverified"
        },
        {
          id: "strategy",
          text: "中长期计划拓展 AI for Science",
          domain: "strategy",
          sourceRefs: ["pdf"],
          claimType: "reported",
          verificationStatus: "unverified"
        }
      ],
      conflicts: [],
      findings: []
    },
    synthesizedSections: {
      leadership: [{
        text: "张牧涵为核心团队成员",
        claimIds: ["team"],
        kind: "fact"
      }]
    }
  });

  assert.equal(report.sections.leadership[0].claimIds[0], "team");
  assert.equal(report.sections.strategy[0].claimIds[0], "strategy");
});

test("meeting-sum quality gate allows empty sections but blocks ambiguous identity", () => {
  const gate = createMeetingSumQualityGateService();
  const base = {
    identity: { canonicalName: "星河科技", confidence: 0.9, ambiguous: false },
    claims: [{
      id: "c1",
      text: "公司提供企业软件",
      domain: "products",
      sourceRefs: ["s1"],
      claimType: "reported",
      verificationStatus: "unverified"
    }],
    sources: [{ id: "s1" }],
    sourceDocument: { id: "s1" },
    materialDigest: {
      items: [{ id: "n1", page: 1, text: "会议讨论内容", sourceRef: "s1" }],
      coverage: { expectedPages: [1], coveredPages: [1], fallbackPages: [] }
    },
    sections: { products: [{ text: "材料称公司提供企业软件", claimIds: ["c1"], kind: "fact" }] },
    coverage: [{ domain: "financials", status: "not_found" }],
    conflicts: [],
    verificationFindings: []
  };

  assert.equal(gate.inspect(base).passed, true);
  assert.equal(gate.inspect({ ...base, identity: { ...base.identity, ambiguous: true } }).passed, false);
});

test("meeting-sum quality keeps first-pass content visible when the second material audit degrades", () => {
  const gate = createMeetingSumQualityGateService();
  const report = {
    identity: { canonicalName: "星河科技", confidence: 0.9, ambiguous: false },
    claims: [{
      id: "c1",
      text: "公司提供企业软件",
      domain: "products",
      sourceRefs: ["s1"],
      claimType: "reported",
      verificationStatus: "unverified"
    }],
    sources: [{ id: "s1" }],
    sourceDocument: { id: "s1" },
    materialDigest: {
      items: [{ id: "n1", page: 1, text: "会议讨论内容", sourceRef: "s1" }],
      coverage: { expectedPages: [1], coveredPages: [1], fallbackPages: [] }
    },
    sections: { products: [{ text: "公司提供企业软件", claimIds: ["c1"], kind: "fact" }] },
    coverage: [],
    conflicts: [],
    verificationFindings: [],
    researchTrace: {
      materialExtraction: {
        attemptedBatches: 2,
        completedBatches: 1,
        failures: [{ batch: 2, error: "model unavailable" }]
      }
    }
  };

  const quality = gate.inspect(report);
  assert.equal(quality.passed, true);
  assert.ok(quality.findings.some((finding) => (
    finding.code === "material_coverage_audit_degraded"
    && finding.blocking === false
  )));
});

test("meeting-sum quality aggregates repeated metric context warnings before scoring", () => {
  const gate = createMeetingSumQualityGateService();
  const claims = [
    { id: "m1", domain: "technology", text: "性能为 2 倍", value: 2 },
    { id: "m2", domain: "technology", text: "支持 7 款芯片", value: 7 },
    { id: "m3", domain: "financials", text: "收入为 1000 万元", value: 1000 }
  ].map((claim) => ({
    ...claim,
    sourceRefs: ["pdf"],
    claimType: "reported",
    verificationStatus: "unverified"
  }));
  const report = {
    identity: { canonicalName: "星河科技", confidence: 0.9, ambiguous: false },
    claims,
    sources: [{ id: "pdf" }],
    sourceDocument: { id: "pdf" },
    materialDigest: {
      items: [{ id: "n1", page: 1, text: "会议讨论内容", sourceRef: "pdf" }],
      coverage: { expectedPages: [1], coveredPages: [1], fallbackPages: [] }
    },
    sections: {
      technology: claims.slice(0, 2).map((claim) => ({
        text: claim.text,
        claimIds: [claim.id],
        kind: "fact"
      })),
      financials: [{ text: claims[2].text, claimIds: ["m3"], kind: "fact" }]
    },
    coverage: [],
    conflicts: [],
    verificationFindings: []
  };

  const quality = gate.inspect(report);
  const metricFindings = quality.findings.filter((item) => item.code === "metric_context_incomplete");

  assert.equal(metricFindings.length, 1);
  assert.equal(metricFindings[0].occurrenceCount, 3);
  assert.deepEqual(metricFindings[0].domains, ["technology", "financials"]);
});

test("meeting-sum quality blocks omitted PDF pages but permits explicit fallback excerpts", () => {
  const gate = createMeetingSumQualityGateService();
  const base = {
    identity: { canonicalName: "星河科技", confidence: 0.9, ambiguous: false },
    claims: [{
      id: "c1",
      text: "公司提供企业软件",
      domain: "products",
      sourceRefs: ["pdf"],
      claimType: "reported",
      verificationStatus: "unverified"
    }],
    sources: [{ id: "pdf" }],
    sourceDocument: { id: "pdf" },
    sections: { products: [{ text: "公司提供企业软件", claimIds: ["c1"], kind: "fact" }] },
    coverage: [],
    conflicts: [],
    verificationFindings: []
  };
  const missing = gate.inspect({
    ...base,
    materialDigest: {
      items: [{ id: "n1", page: 1, text: "第一页", sourceRef: "pdf" }],
      coverage: { expectedPages: [1, 2], coveredPages: [1], fallbackPages: [] }
    }
  });
  assert.equal(missing.passed, false);
  assert.ok(missing.blockingFindings.some((item) => item.code === "material_pages_missing"));

  const fallback = gate.inspect({
    ...base,
    materialDigest: {
      items: [
        { id: "n1", page: 1, text: "第一页", sourceRef: "pdf" },
        { id: "n2", page: 2, text: "第二页原文", sourceRef: "pdf", fallback: true }
      ],
      coverage: { expectedPages: [1, 2], coveredPages: [1, 2], fallbackPages: [2] }
    }
  });
  assert.equal(fallback.passed, true);
  assert.ok(fallback.findings.some((item) => item.code === "material_digest_fallback_used"));
});
