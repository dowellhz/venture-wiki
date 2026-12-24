"use strict";

const { createWikiLintService } = require("../../quality/wiki-lint-service.js");

const DEFAULT_NOW = "2026-01-01T00:00:00.000Z";

function createCompanyEntry(overrides = {}) {
  return {
    id: "entry1",
    title: "测试公司",
    type: "公司",
    status: "已发布",
    summary: "测试公司成立于2020年，主要提供数据平台。",
    companyIntro: "测试公司服务企业客户，产品覆盖数据治理和数据分析。",
    sections: {},
    sourceIds: ["src1"],
    ...overrides
  };
}

function createSource(overrides = {}) {
  return {
    id: "src1",
    title: "测试资料",
    parsedText: "测试公司成立于2020年，主要提供数据平台。测试公司服务企业客户，产品覆盖数据治理和数据分析。",
    ...overrides
  };
}

function createLintState(overrides = {}) {
  return {
    lintConfig: { mode: "review-first" },
    entries: [],
    drafts: [],
    sources: [],
    lintFindings: [],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {},
    ...overrides
  };
}

function createLintFinding(overrides = {}) {
  return {
    id: "lint_old",
    fingerprint: "same",
    category: "thin_company_intro",
    severity: "warn",
    status: "open",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    message: "公司介绍过短",
    detail: {},
    candidates: [{ id: "research", kind: "web_research" }],
    createdAt: DEFAULT_NOW,
    updatedAt: DEFAULT_NOW,
    resolvedAt: "",
    ...overrides
  };
}

function createStatefulWikiLintHarness(initialState, deps = {}) {
  let state = initialState;
  let counter = 0;
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    cleanPublicPageText: (text) => String(text || ""),
    id: (prefix) => `${prefix}_${++counter}`,
    now: () => DEFAULT_NOW,
    minParsedTextLength: 5,
    ...deps
  });

  return {
    get state() {
      return state;
    },
    service,
    setState(next) {
      state = next;
    }
  };
}

function cleanNavigationText(value) {
  return String(value || "").replace(/首页 新闻 产品/g, "").trim();
}

module.exports = {
  createCompanyEntry,
  createLintFinding,
  createLintState,
  createSource,
  createStatefulWikiLintHarness,
  cleanNavigationText
};
