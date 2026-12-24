"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createEntryCompanySummaryGuard } = require("../entry/entry-company-summary-guard.js");
const { createEntryPublishContentInvariantService } = require("../entry/entry-publish-content-invariant-service.js");

function normalizeWikiText(value = "", options = {}) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return options.singleLine === false ? String(value || "").trim() : text;
}

test("publish content invariant replaces a radar header summary with the canonical company definition", () => {
  const { sanitizePublishedCompanySummary } = createEntryCompanySummaryGuard({ normalizeWikiText });
  const service = createEntryPublishContentInvariantService({ sanitizePublishedCompanySummary });
  const cleanSummary = "黎曼动力是一家机器人操作模型研发商，旗下自研Riemann-1.0世界动作模型。";
  const entry = {
    id: "entry_li_man",
    type: "公司",
    title: "黎曼动力",
    summary: "黎曼动力公司名称：黎曼动力 融资轮次：种子轮 融资金额：数千万人民币 投资方：昆仑万维 新闻黎曼动力是一家机器人操作模型研发商...",
    companyIntroData: { oneLine: { content: cleanSummary } },
    sections: { 公司简介: cleanSummary }
  };

  const changes = service.enforceApprovedIngestEntries({ entries: [entry] }, [{
    autoApproval: { ok: true, entryId: entry.id }
  }]);

  assert.equal(entry.summary, cleanSummary);
  assert.deepEqual(changes, [{
    entryId: entry.id,
    title: "黎曼动力",
    field: "summary",
    reason: "发布持久化前重建公司定义式摘要"
  }]);
});

test("publish content invariant does not touch unapproved or non-company entries", () => {
  const service = createEntryPublishContentInvariantService({
    sanitizePublishedCompanySummary: () => "replacement"
  });
  const entries = [
    { id: "entry_pending", type: "公司", summary: "pending" },
    { id: "entry_person", type: "人物", summary: "person" }
  ];

  assert.deepEqual(service.enforceApprovedIngestEntries({ entries }, [
    { autoApproval: { ok: false, entryId: "entry_pending" } },
    { autoApproval: { ok: true, entryId: "entry_person" } }
  ]), []);
  assert.equal(entries[0].summary, "pending");
  assert.equal(entries[1].summary, "person");
});
