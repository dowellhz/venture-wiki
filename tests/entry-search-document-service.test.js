"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  SEARCH_DOCUMENT_MAX_CHARS,
  attachDistilledSearchDocument,
  attachEntrySearchDocument,
  buildEntrySearchDocument,
  buildSearchDocumentSourceHash,
  shouldAiDistillSearchDocument
} = require("../entry/entry-search-document-service.js");

test("company search document projects structured positioning products financing and tags", () => {
  const entry = {
    id: "company_1",
    title: "蓝海智能",
    type: "公司",
    summary: "面向工业客户的具身智能平台。",
    aliases: ["Blue Ocean AI"],
    tags: ["具身智能", "机器人"],
    companyIntroData: {
      basicInfo: { 所属行业: "人工智能", 公司阶段: "成长期" },
      products: { content: "机器人基础模型与训练平台" },
      technology: { content: "多模态强化学习" },
      financing: { rounds: [{ round: "B轮", amount: "2亿元" }] }
    }
  };

  const document = buildEntrySearchDocument(entry);

  assert.match(document, /标题：蓝海智能/);
  assert.match(document, /别名：Blue Ocean AI/);
  assert.match(document, /核心产品：content 机器人基础模型与训练平台/);
  assert.match(document, /融资阶段：round B轮；amount 2亿元/);
  assert.match(document, /标签：具身智能；机器人/);
});

test("person search document uses structured facts and company relations", () => {
  const document = buildEntrySearchDocument({
    id: "person_1",
    title: "张三",
    type: "人物",
    personProfile: {
      currentTitle: "CEO",
      currentCompanies: ["蓝海智能"],
      companyRelations: [{ companyName: "蓝海智能", role: "创始人" }]
    },
    personFacts: [{ fact: "曾任研究员", year: "2022" }]
  });

  assert.match(document, /当前职位：CEO/);
  assert.match(document, /关联公司：蓝海智能/);
  assert.match(document, /人物事实：fact 曾任研究员；year 2022/);
});

test("search document projection is bounded and preserves a current AI projection", () => {
  const entry = {
    id: "industry_1",
    title: "具身智能行业研究",
    type: "行业",
    summary: "行业摘要",
    companyIntro: "正文".repeat(10000)
  };
  const structured = attachEntrySearchDocument(entry, {
    now: () => "2026-07-20T00:00:00.000Z"
  });
  const distilled = attachDistilledSearchDocument(entry, {
    oneLinePositioning: "具身智能产业研究",
    keyConclusions: ["基础模型成为竞争焦点"]
  }, {
    model: "deepseek-test",
    now: () => "2026-07-20T00:01:00.000Z"
  });
  const preserved = attachEntrySearchDocument(distilled);

  assert.ok(structured.searchDocument.length <= SEARCH_DOCUMENT_MAX_CHARS);
  assert.equal(distilled.searchDocumentMeta.method, "ai");
  assert.equal(distilled.searchDocumentMeta.model, "deepseek-test");
  assert.equal(preserved, distilled);
  assert.equal(distilled.searchDocumentMeta.sourceHash, buildSearchDocumentSourceHash(entry));
});

test("only long industry and brief reports require AI distillation", () => {
  assert.equal(shouldAiDistillSearchDocument({
    type: "行业",
    companyIntro: "长文".repeat(2500)
  }), true);
  assert.equal(shouldAiDistillSearchDocument({
    type: "公司",
    companyIntro: "长文".repeat(2500)
  }), false);
  assert.equal(shouldAiDistillSearchDocument({
    type: "行业",
    companyIntro: "短文"
  }), false);
});
