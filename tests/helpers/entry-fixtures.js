"use strict";

const DEFAULT_NOW = "2026-01-01T00:00:00.000Z";

function createEntryFixture(overrides = {}) {
  return {
    id: "entry_fixture_1",
    title: "测试条目",
    type: "公司",
    status: "已发布",
    summary: "测试条目用于验证知识库行为。",
    sections: {},
    sourceIds: [],
    createdAt: DEFAULT_NOW,
    updatedAt: DEFAULT_NOW,
    ...overrides
  };
}

function createCompanyEntryFixture(overrides = {}) {
  return createEntryFixture({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家企业服务软件公司。",
    companyIntro: "测试公司面向企业客户提供数据分析和知识管理产品。",
    companyAliases: ["测试公司"],
    companyIntroData: {
      basicInfo: {
        公司名称: "测试公司",
        所属行业: "企业服务",
        公司阶段: "成长期"
      }
    },
    sourceIds: ["src_fixture_1"],
    ...overrides
  });
}

function createPersonEntryFixture(overrides = {}) {
  return createEntryFixture({
    id: "person_fixture_1",
    title: "张三",
    type: "人物",
    summary: "张三是测试人物。",
    personProfile: {},
    personFacts: [],
    ...overrides
  });
}

function createSourceFixture(overrides = {}) {
  return {
    id: "src_fixture_1",
    title: "测试来源",
    url: "https://example.com/source",
    parsedText: "测试公司面向企业客户提供数据分析和知识管理产品。",
    usedBy: ["entry_fixture_1"],
    createdAt: DEFAULT_NOW,
    updatedAt: DEFAULT_NOW,
    ...overrides
  };
}

function createWikiStateFixture(overrides = {}) {
  return {
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    auditEvents: [],
    ...overrides
  };
}

module.exports = {
  DEFAULT_NOW,
  createCompanyEntryFixture,
  createEntryFixture,
  createPersonEntryFixture,
  createSourceFixture,
  createWikiStateFixture
};
