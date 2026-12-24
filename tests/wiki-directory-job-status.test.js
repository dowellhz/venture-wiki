const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectUsCompanyActiveJobStatuses,
  getTypeActiveJobStatus,
  getTypeActiveJobStatuses
} = require("../frontend/wiki-directory-job-status.js");

function ingestJob({
  id,
  name,
  status = "running",
  entryType = "公司",
  channel = "",
  message = ""
}) {
  return {
    jobId: id,
    type: "ingest-materials",
    status,
    payload: { entryType, entryName: name, channel },
    progress: { message }
  };
}

test("directory job status returns every active company ingest with running work first", () => {
  const jobs = [
    ingestJob({ id: "queued", name: "Beta", status: "queued" }),
    ingestJob({ id: "running", name: "Acme", message: "正在检索" }),
    ingestJob({ id: "industry", name: "AI 行业", entryType: "行业" })
  ];

  assert.deepEqual(getTypeActiveJobStatuses("公司", jobs).map((item) => item.entryName), ["Acme", "Beta"]);
  assert.equal(getTypeActiveJobStatus("公司", jobs).entryName, "Acme");
});

test("weekly directory only includes financing radar company ingest jobs", () => {
  const jobs = [
    ingestJob({ id: "radar", name: "融资企业", channel: "融资雷达" }),
    ingestJob({ id: "manual", name: "手动企业" }),
    ingestJob({ id: "report", name: "行业文章", entryType: "行业", channel: "融资雷达" })
  ];

  assert.deepEqual(getTypeActiveJobStatuses("速递", jobs).map((item) => item.entryName), ["融资企业"]);
});

test("industry directory includes persisted paper and prospectus analysis jobs", () => {
  const jobs = [
    { jobId: "paper", type: "industry-paper-analysis", status: "queued", payload: { title: "论文 A" } },
    { jobId: "prospectus", type: "industry-prospectus-analysis", status: "running", payload: { companyName: "基流科技" } },
    ingestJob({ id: "company", name: "普通公司", entryType: "公司" })
  ];

  assert.deepEqual(getTypeActiveJobStatuses("行业", jobs).map((item) => item.entryName), ["基流科技", "论文 A"]);
  assert.deepEqual(getTypeActiveJobStatuses("行业", jobs).map((item) => item.jobType), [
    "industry-prospectus-analysis",
    "industry-paper-analysis"
  ]);
});

test("overseas directory status dedupes candidates and prefers running state", () => {
  const statuses = collectUsCompanyActiveJobStatuses([
    { id: "queued", nameEn: "Meshy", ingestStatus: "queued" },
    { id: "running", nameEn: " Meshy ", ingestStatus: "running" },
    { id: "done", nameEn: "Published", ingestStatus: "completed" },
    { id: "acme", nameEn: "Acme", ingestStatus: "queued" }
  ]);

  assert.deepEqual(statuses.map((item) => [item.entryName, item.status]), [
    ["Meshy", "running"],
    ["Acme", "queued"]
  ]);
});
