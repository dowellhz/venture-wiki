const test = require("node:test");
const assert = require("node:assert/strict");

const {
  candidateMainStatusText,
  ingestStatusText
} = require("../frontend/us-company/status-labels.js");

test("US company status labels map candidate and ingest states", () => {
  assert.equal(candidateMainStatusText("auto_publish_ready"), "可生成条目");
  assert.equal(candidateMainStatusText("discovered_weak"), "待核验发现");
  assert.equal(candidateMainStatusText("unknown_status"), "unknown_status");
  assert.equal(ingestStatusText({ ingestStatus: "running" }), "入库生成中");
  assert.equal(ingestStatusText({ ingestStatus: "unknown" }), "入库unknown");
});
