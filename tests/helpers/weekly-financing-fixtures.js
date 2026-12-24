"use strict";

function financingEvent(overrides = {}) {
  return {
    region: "CN",
    companyName: "示例公司",
    displayName: "示例公司",
    industry: "其他",
    financingDate: "2026-07-02",
    financingRound: "未披露",
    financingAmount: "未披露",
    investors: [],
    summary: "",
    sourceUrls: [],
    evidenceLevel: "strong",
    status: "published",
    ...overrides
  };
}

module.exports = { financingEvent };
