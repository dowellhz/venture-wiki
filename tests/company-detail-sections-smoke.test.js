"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const CORE_SECTIONS = [
  "公司简介", "公司定位", "投资领域", "CEO", "创始团队", "核心业务", "产品与服务",
  "经营进展", "商业模式", "本轮融资", "融资历史", "财务与经营数据", "风险与问题",
  "观点", "竞争格局与差异化", "技术与产品壁垒"
];

test("company detail model exposes the canonical 16 domestic core sections", () => {
  const model = loadEntryDetailModel();

  assert.deepEqual(Array.from(model.getCompanyDetailCoreSections()), CORE_SECTIONS);
});

test("company detail sections smoke parses explicit section options", async () => {
  const { readOptions } = await import("../scripts/smoke-company-detail-sections.mjs");

  const options = readOptions([
    "--entry", "entry_company",
    "--sections", "公司简介,CEO,财务与经营数据",
    "--require-all",
    "--limit", "3"
  ], {
    WIKI_SMOKE_URL: "http://example.test/"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.entryId, "entry_company");
  assert.equal(options.candidateLimit, 3);
  assert.equal(options.requireAll, true);
  assert.deepEqual(options.expectedSections, ["公司简介", "CEO", "财务与经营数据"]);
});

test("company detail sections smoke accepts API coverage for all core sections", async () => {
  const { evaluateCompanyDetailApiSections } = await import("../scripts/smoke-company-detail-sections.mjs");
  const result = evaluateCompanyDetailApiSections(fullCompanyEntry());

  assert.equal(result.ok, true);
  assert.deepEqual(result.missingSections, []);
  assert.ok(result.introCoveredSections.includes("公司简介"));
  assert.ok(result.introCoveredSections.includes("CEO"));
});

test("company detail sections smoke flags missing API sections", async () => {
  const { evaluateCompanyDetailApiSections } = await import("../scripts/smoke-company-detail-sections.mjs");
  const entry = fullCompanyEntry();
  delete entry.sections["风险与问题"];
  delete entry.sections["经营进展"];

  const result = evaluateCompanyDetailApiSections(entry, { requireAll: true });

  assert.equal(result.ok, false);
  assert.deepEqual(result.missingSections, ["经营进展", "风险与问题"]);
  assert.ok(result.failures.some((failure) => /missing company detail sections/.test(failure)));
});

test("company detail sections smoke accepts rendered headings and intro-covered modules", async () => {
  const { evaluateCompanyDetailDomSnapshot } = await import("../scripts/smoke-company-detail-sections.mjs");
  const entry = fullCompanyEntry();
  const result = evaluateCompanyDetailDomSnapshot({
    detailFound: true,
    headings: ["公司介绍", "公司定位", "投资领域", "产品与服务", "技术与产品壁垒", "经营进展", "竞争格局与差异化", "本轮融资", "融资历史", "财务与经营数据", "风险与问题", "观点"],
    leadText: entry.companyIntro,
    pageText: `${entry.companyIntro} 公司定位 投资领域 产品与服务 技术与产品壁垒 经营进展 竞争格局与差异化 本轮融资 融资历史 财务与经营数据 风险与问题 观点`,
    loading: false,
    backendDisconnected: false
  }, entry);

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("company detail sections smoke follows the entry model when products are covered by company intro", async () => {
  const { evaluateCompanyDetailDomSnapshot } = await import("../scripts/smoke-company-detail-sections.mjs");
  const entry = fullCompanyEntry({
    companyIntro: [
      "1. 公司简介",
      "测试公司是企业知识库服务商。",
      "",
      "5. 产品与服务",
      "提供知识库产品。"
    ].join("\n")
  });
  const result = evaluateCompanyDetailDomSnapshot({
    detailFound: true,
    headings: ["公司介绍"],
    leadText: entry.companyIntro,
    pageText: entry.companyIntro,
    loading: false,
    backendDisconnected: false
  }, entry, { expectedSections: ["公司简介", "产品与服务"] });

  assert.equal(result.ok, true);
  assert.deepEqual(result.expectedRendered.headings, ["公司介绍"]);
  assert.deepEqual(result.expectedRendered.introModules, ["产品与服务"]);
});

test("company detail sections smoke ignores field-specific placeholder sections", async () => {
  const { evaluateCompanyDetailApiSections, evaluateCompanyDetailDomSnapshot } = await import("../scripts/smoke-company-detail-sections.mjs");
  const entry = fullCompanyEntry({
    companyIntro: "1. 公司简介\n测试公司是企业知识库服务商。",
    sections: {
      CEO: "当前来源未找到与「CEO」相关的可确认信息，",
      财务与经营数据: "当前来源未找到与「财务与经营数据」相关的可确认信息，",
      核心业务: "提供企业知识库产品。"
    }
  });

  const apiResult = evaluateCompanyDetailApiSections(entry, { expectedSections: ["CEO", "财务与经营数据", "核心业务"] });
  const domResult = evaluateCompanyDetailDomSnapshot({
    detailFound: true,
    headings: ["公司介绍", "核心业务"],
    leadText: entry.companyIntro,
    pageText: `${entry.companyIntro} 核心业务 提供企业知识库产品。`,
    loading: false,
    backendDisconnected: false
  }, entry, { expectedSections: ["CEO", "财务与经营数据", "核心业务"] });

  assert.equal(apiResult.ok, true);
  assert.deepEqual(apiResult.emptySections, ["CEO", "财务与经营数据"]);
  assert.deepEqual(domResult.expectedRendered.headings, ["核心业务"]);
  assert.equal(domResult.ok, true);
});

test("company detail sections smoke rejects missing rendered headings", async () => {
  const { evaluateCompanyDetailDomSnapshot } = await import("../scripts/smoke-company-detail-sections.mjs");
  const entry = fullCompanyEntry();
  const result = evaluateCompanyDetailDomSnapshot({
    detailFound: true,
    headings: ["公司介绍", "公司定位"],
    leadText: "公司简介 CEO 创始团队 核心业务 商业模式",
    pageText: "公司简介 CEO 创始团队 核心业务 商业模式 公司定位",
    loading: false,
    backendDisconnected: false
  }, entry);

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /rendered section heading missing: 投资领域/.test(failure)));
});

test("company detail sections smoke picks first directory company with complete core sections", async () => {
  const { pickCompanyDetailSectionsCandidate } = await import("../scripts/smoke-company-detail-sections.mjs");
  const requested = [];
  const context = {
    request: {
      get: async (route) => {
        requested.push(route);
        if (route.startsWith("/api/wiki-directory/entries?")) {
          return okJson({
            ok: true,
            page: {
              entries: [
                { id: "entry_incomplete", type: "公司", title: "缺栏" },
                { id: "entry_complete", type: "公司", title: "完整" }
              ]
            }
          });
        }
        if (route.includes("entry_incomplete")) {
          return okJson({
            ok: true,
            entry: { id: "entry_incomplete", type: "公司", title: "缺栏", sections: { 投资领域: "AI" } }
          });
        }
        return okJson({ ok: true, entry: fullCompanyEntry({ id: "entry_complete", title: "完整" }) });
      }
    }
  };

  const candidate = await pickCompanyDetailSectionsCandidate(context, { candidateLimit: 2, requireAll: true });

  assert.equal(candidate.id, "entry_complete");
  assert.equal(candidate.source, "directory");
  assert.equal(requested.length, 3);
});

test("company detail sections smoke surfaces directory auth failures", async () => {
  const { pickCompanyDetailSectionsCandidate } = await import("../scripts/smoke-company-detail-sections.mjs");
  const context = {
    request: {
      get: async () => ({
        ok: () => false,
        status: () => 403,
        json: async () => ({ ok: false, error: "forbidden" })
      })
    }
  };

  await assert.rejects(
    () => pickCompanyDetailSectionsCandidate(context, { candidateLimit: 2 }),
    /wiki directory entries requires authentication/
  );
});

function fullCompanyEntry(overrides = {}) {
  return {
    id: "entry_company",
    title: "测试公司",
    type: "公司",
    companyIntro: [
      "1. 公司简介",
      "测试公司是企业知识库服务商。",
      "",
      "4. CEO",
      "CEO 为张三。",
      "",
      "5. 创始团队",
      "创始团队来自企业软件行业。",
      "",
      "6. 核心业务",
      "核心业务为知识库。",
      "",
      "7. 商业模式",
      "按 SaaS 订阅收费。"
    ].join("\n"),
    sections: {
      公司定位: "企业知识库服务商。",
      投资领域: "企业服务 / AI",
      本轮融资: "2026 年完成 A 轮融资。",
      融资历史: "历史融资包括种子轮和 A 轮。",
      财务与经营数据: "客户数超过 100 家。",
      风险与问题: "竞争较激烈。",
      观点: "适合关注知识管理赛道。",
      产品与服务: "提供知识库产品。",
      技术与产品壁垒: "专有评测数据形成产品迭代闭环。",
      竞争格局与差异化: "直接竞品提供公有云产品，公司差异在私有化交付。",
      经营进展: "近期发布新版本。"
    },
    ...overrides
  };
}

function okJson(payload) {
  return {
    ok: () => true,
    json: async () => payload
  };
}

function loadEntryDetailModel() {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const context = {};
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../shared/company-detail-section-order.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../shared/company-section-responsibility.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../shared/company-detail-section-projection.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../entry/entry-detail-model.js"), "utf8"), context);
  return context.window.WikiEntryDetailModel;
}
