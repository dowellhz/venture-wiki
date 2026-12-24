const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCompanyIngestPayload,
  buildIngestIdempotencyKey,
  inferOrigin,
  normalizeIngestJobPayload,
  resolveIngestPriority
} = require("../ingest/ingest-job-protocol.js");

test("ingest job protocol normalizes manual company payload", () => {
  const payload = normalizeIngestJobPayload({
    companyName: "  月之暗面  ",
    uploader: "tester",
    channel: "网页上传",
    materials: [{ title: "资料.md", text: "正文" }]
  });

  assert.equal(payload.entryType, "公司");
  assert.equal(payload.companyName, "月之暗面");
  assert.equal(payload.entryName, "月之暗面");
  assert.equal(payload.origin, "manual");
  assert.equal(payload.priority, 100);
  assert.match(payload.idempotencyKey, /^ingest:/);
});

test("ingest job protocol infers radar and feishu origins", () => {
  assert.equal(inferOrigin({ uploader: "融资雷达后台" }), "financing_radar");
  assert.equal(inferOrigin({ uploader: "US雷达后台" }), "us_company_radar");
  assert.equal(inferOrigin({ channel: "飞书" }), "feishu");
  assert.equal(resolveIngestPriority({ channel: "融资雷达" }), 1);
  assert.equal(resolveIngestPriority({ channel: "US雷达" }), 1);
  assert.equal(resolveIngestPriority({ channel: "飞书" }), 90);
});

test("ingest job protocol normalizes US radar company payload", () => {
  const payload = normalizeIngestJobPayload({
    jobId: "job_us_company_radar_1",
    companyName: "Acme AI",
    channel: "US雷达",
    materials: [{ title: "Acme AI US radar profile", text: "公司名称：Acme AI" }]
  });

  assert.equal(payload.origin, "us_company_radar");
  assert.equal(payload.priority, 1);
  assert.equal(payload.sourceType, "US雷达");
});

test("company ingest payload builder creates stable batch shape", () => {
  const payload = buildCompanyIngestPayload({
    jobId: "batch_ingest_item_1",
    companyName: "阶跃星辰",
    channel: "批量导入"
  }, { origin: "batch" });

  assert.equal(payload.entryType, "公司");
  assert.equal(payload.companyName, "阶跃星辰");
  assert.equal(payload.entryName, "阶跃星辰");
  assert.equal(payload.origin, "batch");
  assert.equal(payload.priority, 70);
  assert.equal(payload.sourceType, "批量导入");
});

test("ingest idempotency key changes when material identity changes", () => {
  const first = buildIngestIdempotencyKey({
    origin: "manual",
    entryType: "公司",
    companyName: "测试公司",
    materials: [{ title: "a.md", text: "A" }]
  });
  const second = buildIngestIdempotencyKey({
    origin: "manual",
    entryType: "公司",
    companyName: "测试公司",
    materials: [{ title: "b.md", text: "A" }]
  });

  assert.notEqual(first, second);
});
