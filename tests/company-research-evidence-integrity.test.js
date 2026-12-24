"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyResearchEvidenceCoverageService
} = require("../company/research/company-research-evidence-coverage-service.js");
const {
  createCompanyResearchIdentityContextService
} = require("../company/research/company-research-identity-context-service.js");
const {
  createCompanyResearchQueryPolicyService
} = require("../company/research/company-research-query-policy-service.js");
const {
  createCompanyFieldContentValidationService
} = require("../company/quality/company-field-content-validation-service.js");
const {
  buildCompanyIdentityProfile
} = require("../shared-company/company-identity-profile.js");
const {
  filterCompanySourcePages
} = require("../shared-company/company-source-identity-service.js");

test("Mirendil zero-body pages are withheld even when the URL is on the official domain", () => {
  const result = filterCompanySourcePages({
    identity: buildCompanyIdentityProfile({
      title: "Mirendil",
      website: "https://mirendil.example"
    }),
    pages: [{
      url: "https://mirendil.example/news",
      title: "Mirendil funding news",
      searchSummary: "Mirendil announced a financing event."
    }],
    assessments: [{
      index: 0,
      sameEntity: true,
      confidence: 0.99,
      evidenceQuote: "Mirendil announced a financing event."
    }],
    requireReadableBody: true,
    requireBodyEvidenceQuote: true
  });

  assert.equal(result.pages.length, 0);
  assert.equal(result.withheldSourceAttempts.length, 1);
  assert.equal(result.withheldSourceAttempts[0].evidenceState, "withheld_unreadable");
});

test("strict source identity review separates accepted, ambiguous and mismatched bodies", () => {
  const semanticBody = "Acme AI develops enterprise search software for regulated companies.";
  const result = filterCompanySourcePages({
    identity: buildCompanyIdentityProfile({
      title: "Acme AI",
      website: "https://acme.example"
    }),
    pages: [{
      url: "https://acme.example/about",
      rawText: "Acme AI is the official enterprise search software company."
    }, {
      url: "https://news.example/acme",
      rawText: semanticBody
    }, {
      url: "https://directory.example/acme",
      rawText: "Acme AI appears in an enterprise software directory."
    }, {
      url: "https://collision.example/acme",
      rawText: "This Acme is a consumer appliance manufacturer."
    }],
    assessments: [{
      index: 1,
      sameEntity: true,
      confidence: 0.92,
      evidenceQuote: "Acme AI develops enterprise search software"
    }, {
      index: 2,
      sameEntity: true,
      confidence: 0.9
    }, {
      index: 3,
      sameEntity: false,
      confidence: 0.96,
      matchedEntity: "Acme Appliances"
    }],
    requireReadableBody: true,
    requireBodyEvidenceQuote: true
  });

  assert.deepEqual(
    result.pages.map((page) => page.entityRelevance.reasonCode),
    ["official_domain_match", "semantic_entity_match"]
  );
  assert.equal(result.withheldSourceAttempts[0].reasonCode, "missing_body_identity_basis");
  assert.equal(result.rejectedSourceAttempts[0].reasonCode, "explicit_entity_mismatch");
});

test("FiSee AI hypothesis terms cannot enter normal evidence-gap queries", () => {
  const identityService = createCompanyResearchIdentityContextService();
  const queryPolicy = createCompanyResearchQueryPolicyService();
  const identity = identityService.buildIdentityContext({
    companyName: "FiSee AI",
    material: {
      identityAnchors: [{
        value: "林川创投",
        kind: "investor",
        status: "hypothesis"
      }]
    }
  });
  const query = queryPolicy.normalizeQuery({
    group: "financing_history",
    intendedFields: ["融资历史"],
    mode: "evidence_gap",
    queryTerms: [
      { value: "FiSee AI", status: "company", kind: "canonical_name" },
      { value: "林川创投", status: "hypothesis", kind: "investor" }
    ]
  }, identity);

  assert.doesNotMatch(query.query, /林川创投/);
  assert.match(query.query, /FiSee AI/);
  assert.match(query.query, /融资历史/);
});

test("hypothesis terms are restricted to explicit conflict-resolution queries", () => {
  const identityService = createCompanyResearchIdentityContextService();
  const queryPolicy = createCompanyResearchQueryPolicyService();
  const identity = identityService.buildIdentityContext({
    companyName: "FiSee AI",
    material: {
      identityAnchors: [{
        value: "林川创投",
        kind: "investor",
        status: "hypothesis"
      }]
    }
  });
  const query = queryPolicy.normalizeQuery({
    group: "financing_history",
    mode: "conflict_resolution",
    queryTerms: [
      { value: "FiSee AI", status: "company", kind: "canonical_name" },
      { value: "林川创投", status: "hypothesis", kind: "investor" }
    ]
  }, identity);

  assert.match(query.query, /林川创投/);
  assert.equal(query.provenanceComplete, true);
});

test("StartupResearch moat queries retain capability validation and comparison intent", () => {
  const queryPolicy = createCompanyResearchQueryPolicyService();
  const query = queryPolicy.normalizeQuery({
    group: "moat_competition",
    intendedFields: ["技术与产品壁垒", "竞争格局与差异化"],
    queryTerms: []
  }, { canonicalName: "示例科技" });

  assert.match(query.query, /核心产品 技术验证/);
  assert.match(query.query, /客户案例 产品对比/);
  assert.match(query.query, /竞争对手 替代方案/);
});

test("Biota initial identity search prioritizes verified PFAS business anchors", () => {
  const identityService = createCompanyResearchIdentityContextService();
  const queryPolicy = createCompanyResearchQueryPolicyService();
  const identity = identityService.buildIdentityContext({
    companyName: "Biota",
    material: {
      businessKeywords: [{
        value: "PFAS environmental testing",
        status: "verified",
        sourceUrl: "https://biota.example/about",
        evidenceQuote: "Biota provides PFAS environmental testing."
      }]
    }
  });
  const queries = queryPolicy.buildInitialQueries("Biota", [{
    key: "综合",
    query: "{company}"
  }, {
    key: "产品",
    query: "{company} 产品 业务"
  }], identity);

  assert.equal(queries[0].key, "身份发现");
  assert.match(queries[0].query, /PFAS environmental testing/);
  assert.equal(queries[0].priority, 120);
  assert.equal(queries.at(-1).priority < queries[0].priority, true);
});

test("Biota update search reuses a source-backed published business anchor", () => {
  const identityService = createCompanyResearchIdentityContextService();
  const queryPolicy = createCompanyResearchQueryPolicyService();
  const existingEntry = {
    id: "entry_biota",
    title: "Biota",
    type: "公司",
    status: "已发布",
    companyProfile: {
      business: {
        coreBusiness: {
          value: "Biota 是一家环境诊断科技研发商，专注于 PFAS 永久化学品快速检测技术。",
          confidence: 0.86,
          sourceRefs: [{
            url: "https://example.com/biota-pfas",
            quote: "Biota develops rapid PFAS testing technologies."
          }]
        }
      }
    }
  };
  const identity = identityService.buildIdentityContext({
    companyName: "Biota",
    material: { existingEntry },
    existingEntry
  });
  const queries = queryPolicy.buildInitialQueries("Biota", [{
    key: "综合",
    query: "{company}"
  }], identity);

  assert.match(queries[0].query, /PFAS 永久化学品快速检测/);
  assert.doesNotMatch(queries[0].query, /["“”]/);
  assert.equal(identity.verifiedBusinessAnchors[0].value.length <= 60, true);
  assert.equal(identity.verifiedBusinessAnchors[0].sourceUrl, "https://example.com/biota-pfas");
});

test("Mirendil financing-only content cannot be stored as financial data", () => {
  const validator = createCompanyFieldContentValidationService();
  const first = validator.validate({
    field: { name: "财务与经营数据" },
    result: {
      text: "Mirendil 宣布完成 2000 万美元 A 轮融资，并出席行业活动。"
    },
    sourceText: "Mirendil 宣布完成 2000 万美元 A 轮融资，并出席行业活动。",
    attempt: 1
  });
  const final = validator.validate({
    field: { name: "财务与经营数据" },
    result: {
      text: "Mirendil 宣布完成 2000 万美元 A 轮融资，并出席行业活动。"
    },
    sourceText: "Mirendil 宣布完成 2000 万美元 A 轮融资，并出席行业活动。",
    attempt: 2
  });

  assert.equal(first.action, "retry");
  assert.equal(final.action, "clear");
});

test("Mirendil business model prose cannot be stored as financial data", () => {
  const validator = createCompanyFieldContentValidationService();
  const text = "计划通过向科研实验室和企业科学家提供AI平台和工具获取收入，具体定价和付费方式尚未明确。";
  const first = validator.validate({
    field: { name: "财务与经营数据" },
    result: { text },
    sourceText: text,
    attempt: 1
  });
  const final = validator.validate({
    field: { name: "财务与经营数据" },
    result: { text },
    sourceText: text,
    attempt: 2
  });

  assert.equal(first.action, "retry");
  assert.equal(final.action, "clear");
});

test("field validation accepts source-backed identities and valid structured business facts", () => {
  const validator = createCompanyFieldContentValidationService();
  const sourceText = [
    "张三为测试公司 CEO。",
    "测试公司在 2025 年完成 A 轮融资。"
  ].join(" ");
  const ceo = validator.validate({
    field: { name: "CEO" },
    result: {
      text: "张三为测试公司 CEO。",
      evidenceQuotes: ["张三为测试公司 CEO。"],
      semanticValidation: {
        supported: true,
        fieldAligned: true,
        usesConflictedFacts: false
      }
    },
    sourceText
  });
  const financial = validator.validate({
    field: { name: "财务与经营数据" },
    result: {
      text: "2025 年客户数为 535 家。",
      formatted: {
        kind: "financialData",
        tables: [{
          title: "经营指标",
          headers: ["指标", "2025年"],
          rows: [["客户数", "535"]]
        }]
      }
    },
    sourceText
  });
  const financing = validator.validate({
    field: { name: "融资历史" },
    result: {
      text: "测试公司在 2025 年完成 A 轮融资。",
      formatted: {
        kind: "financingData",
        section: "融资历史",
        events: [{
          type: "financing_round",
          date: "2025年",
          round: "A轮",
          amount: "1亿元",
          investors: "示例资本"
        }]
      }
    },
    sourceText
  });

  assert.equal(ceo.action, "accept");
  assert.equal(financial.action, "accept");
  assert.equal(financing.action, "accept");
});

test("field validation retries unsupported, conflicted and unlocatable claims", () => {
  const validator = createCompanyFieldContentValidationService();
  const unsupported = validator.validate({
    field: { name: "公司定位" },
    result: {
      text: "错误定位",
      semanticValidation: { supported: false, reason: "来源不支持" }
    },
    sourceText: "有效来源正文",
    attempt: 2
  });
  const conflicted = validator.validate({
    field: { name: "本轮融资" },
    result: {
      text: "完成 A 轮融资",
      semanticValidation: { usesConflictedFacts: true }
    },
    sourceText: "来源之间仍有冲突"
  });
  const unlocatable = validator.validate({
    field: { name: "CEO" },
    result: {
      text: "李四为 CEO",
      evidenceQuotes: ["李四已被任命为公司首席执行官"]
    },
    sourceText: "正文只说明张三为公司首席执行官"
  });

  assert.equal(unsupported.action, "clear");
  assert.equal(conflicted.action, "retry");
  assert.equal(unlocatable.action, "retry");
});

test("StartupResearch-style decision fields require locatable evidence and explicit alignment", () => {
  const validator = createCompanyFieldContentValidationService();
  const sourceText = [
    "公司自研芯片通过客户现场测试，端到端时延为 5.4ms。",
    "客户也可以采购通用芯片方案，但该方案需要额外集成。"
  ].join("\n");
  const missingEvidence = validator.validate({
    field: { name: "技术与产品壁垒" },
    result: {
      text: "公司的自研芯片已通过客户现场测试。",
      semanticValidation: { supported: true, fieldAligned: true }
    },
    sourceText
  });
  const aligned = validator.validate({
    field: { name: "竞争格局与差异化" },
    result: {
      text: "客户可选择通用芯片方案，但需要额外集成。",
      evidenceQuotes: ["客户也可以采购通用芯片方案，但该方案需要额外集成。"],
      semanticValidation: { supported: true, fieldAligned: true }
    },
    sourceText
  });
  const missingAlignment = validator.validate({
    field: { name: "技术与产品壁垒" },
    result: {
      text: "公司的自研芯片已通过客户现场测试。",
      evidenceQuotes: ["公司自研芯片通过客户现场测试，端到端时延为 5.4ms。"]
    },
    sourceText
  });

  assert.equal(missingEvidence.action, "retry");
  assert.match(missingEvidence.reason, /缺少可定位的正文证据摘录/);
  assert.equal(aligned.action, "accept");
  assert.equal(missingAlignment.action, "retry");
  assert.match(missingAlignment.reason, /栏目对齐自检/);
});

test("research stop metrics reject accepted zero-body pages and expose the count", () => {
  const coverage = createCompanyResearchEvidenceCoverageService().summarize({
    pages: [{
      url: "https://mirendil.example/news",
      entityRelevance: {
        decision: "accepted",
        evidenceState: "accepted_evidence"
      },
      searchSummary: "search hint only"
    }]
  });

  assert.equal(coverage.acceptedZeroBodySources, 1);
  assert.equal(coverage.verifiedEvidenceCount, 0);
  assert.equal(coverage.canStop, false);
});

test("research stop metrics allow readable accepted evidence without conflicts", () => {
  const coverage = createCompanyResearchEvidenceCoverageService().summarize({
    pages: [{
      url: "https://news.example/acme",
      rawText: "Acme AI develops enterprise search software for regulated companies.",
      entityRelevance: {
        decision: "accepted",
        evidenceState: "accepted_evidence"
      }
    }]
  });

  assert.equal(coverage.acceptedZeroBodySources, 0);
  assert.equal(coverage.readableBodyCoverage, 1);
  assert.deepEqual(coverage.evidenceUrls, ["https://news.example/acme"]);
  assert.equal(coverage.canStop, true);
});
