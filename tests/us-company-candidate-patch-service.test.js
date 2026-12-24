"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createCandidatePatchService } = require("../us-company/enrichment/candidate-patch-service.js");
const { createUsCompanyFieldEvidenceArbitrationService } = require("../us-company/field-evidence-arbitration-service.js");

const service = createCandidatePatchService({
  normalizeText: (value) => String(value || "").replace(/\s+/g, " ").trim(),
  fieldEvidenceArbitrationService: createUsCompanyFieldEvidenceArbitrationService()
});

test("US candidate patch clears stale identity rejection after current structured confirmation", () => {
  const patched = service.applyAiCandidatePatch({
    nameEn: "Recursive Superintelligence",
    verificationIssues: [
      "来源中存在名称混淆，无法确认是否为同一家公司。",
      "融资事件仍需补充来源。"
    ]
  }, {
    nameEn: "Recursive Superintelligence",
    isTargetOperatingCompany: true,
    sourceIdentityAssessments: [{
      url: "https://techcrunch.com/recursive-superintelligence",
      sameEntity: true,
      confidence: 0.95,
      reason: "The article identifies Richard Socher's company."
    }],
    verificationIssues: ["当前来源只说明算力协议，未证明新融资事件。"]
  });

  assert.deepEqual(patched.verificationIssues, ["当前来源只说明算力协议，未证明新融资事件。"]);
});

test("US candidate patch preserves identity rejection without strong current confirmation", () => {
  const issue = "来源中存在名称混淆，无法确认是否为同一家公司。";
  const patched = service.applyAiCandidatePatch({ verificationIssues: [issue] }, {
    isTargetOperatingCompany: true,
    sourceIdentityAssessments: [{
      url: "https://example.com/ambiguous",
      sameEntity: true,
      confidence: 0.6
    }]
  });

  assert.deepEqual(patched.verificationIssues, [issue]);
});

test("US candidate patch clears stale funding after a complete enrichment finds only a contract", () => {
  const sourceUrl = "https://techcrunch.com/recursive-superintelligence-compute-deal";
  const patched = service.applyAiCandidatePatch({
    nameEn: "Recursive Superintelligence",
    fundingAmount: "$650M",
    verificationIssues: ["来源中存在名称混淆，无法确认是否为同一家公司。"]
  }, {
    nameEn: "Recursive Superintelligence",
    isTargetOperatingCompany: true,
    fundingAmount: "",
    fundingRound: "",
    investors: "",
    oneLinerEn: "Recursive Superintelligence develops enterprise AI systems.",
    sourceIdentityAssessments: [{
      url: sourceUrl,
      sameEntity: true,
      confidence: 0.95
    }],
    verificationIssues: ["当前来源只说明算力协议，未证明新融资事件。"]
  });
  assert.equal(patched.fundingAmount, "");
});

test("US candidate patch applies a stronger source-backed funding correction", () => {
  const patched = service.applyAiCandidatePatch({
    fundingAmount: "$312M",
    fundingRound: "Series C",
    sourceEvidence: [{
      field: "fundingRound",
      sourceUrl: "https://news.example/olix",
      sourceStrength: "medium"
    }]
  }, {
    fundingAmount: "$312M",
    fundingRound: "Series B",
    investors: "Arm",
    fundingEvents: [{
      round: "Series B",
      amount: "$312M",
      sourceUrl: "https://olix.example/press/series-b"
    }],
    strongSourceUrls: ["https://olix.example/press/series-b"]
  });

  assert.equal(patched.fundingAmount, "$312M");
  assert.equal(patched.fundingRound, "Series B");
  assert.equal(patched.investors, "Arm");
});

test("US candidate patch treats current AI verification issues as a snapshot", () => {
  const patched = service.applyAiCandidatePatch({
    verificationIssues: ["仅有一条摘要，融资轮次未知。"]
  }, {
    isTargetOperatingCompany: true,
    verificationIssues: []
  });

  assert.deepEqual(patched.verificationIssues, []);
});

test("US candidate patch replaces website and domain only with stronger identity evidence", () => {
  const patched = service.applyAiCandidatePatch({
    website: "https://studio-obsidian.com",
    domain: "studio-obsidian.com"
  }, {
    isTargetOperatingCompany: true,
    website: "https://www.obsidiansecurity.com/",
    strongSourceUrls: ["https://www.obsidiansecurity.com/company"],
    sourceIdentityAssessments: [{
      url: "https://www.obsidiansecurity.com/company",
      sameEntity: true,
      confidence: 0.98
    }]
  });

  assert.equal(patched.website, "https://www.obsidiansecurity.com/");
  assert.equal(patched.domain, "obsidiansecurity.com");
});
