"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getInvalidIngestWorkerJobReason } = require("../ingest/ingest-worker-job-guard.js");

test("ingest worker guard rejects financing headlines only for scoped job families", () => {
  const headline = "Acme完成A轮融资，金额1亿美元";
  assert.equal(getInvalidIngestWorkerJobReason(), "");
  assert.equal(getInvalidIngestWorkerJobReason({ payload: { companyName: "Acme" } }), "");
  assert.equal(getInvalidIngestWorkerJobReason({ type: "other", payload: { title: headline } }), "");

  for (const [field, value] of [
    ["origin", "financing_radar"],
    ["jobOrigin", "融资雷达"],
    ["channel", "融资雷达后台"],
    ["uploader", "融资雷达"],
    ["sourceType", "financing_radar"]
  ]) {
    const reason = getInvalidIngestWorkerJobReason({ type: "ingest-materials", payload: { entryName: `  ${headline}  `, [field]: value } });
    assert.match(reason, /拒绝恢复错误任务/);
  }
});

test("ingest worker guard handles CEO enrichment aliases and source requirements", () => {
  const headline = "Beta 获得 B 轮融资";
  assert.match(getInvalidIngestWorkerJobReason({
    type: "person-ceo-enrichment",
    payload: { nameEn: headline, source: " company-ceo-ingest " }
  }), /Beta/);
  assert.match(getInvalidIngestWorkerJobReason({
    type: "person-enrichment",
    payload: { companyName: headline, source: "company-ceo-ingest" }
  }), /拒绝恢复/);
  assert.equal(getInvalidIngestWorkerJobReason({
    type: "person-enrichment",
    payload: { companyName: headline, source: "manual" }
  }), "");
  assert.equal(getInvalidIngestWorkerJobReason({
    type: "ingest-materials",
    payload: { companyName: headline, channel: "普通上传" }
  }), "");
});
