const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildStatusLabel,
  renderDirectoryIngestStatuses
} = require("../frontend/directory-ingest-status-view.js");

test("directory ingest status renders one company like the compact title badge", () => {
  const html = renderDirectoryIngestStatuses([{
    entryName: "Meshy",
    status: "running",
    message: "正在生成公司条目"
  }]);

  assert.match(html, /directory-job-status running/);
  assert.match(html, /「Meshy」分析中/);
  assert.doesNotMatch(html, /<details/);
});

test("directory ingest status keeps all concurrent companies in an expandable list", () => {
  const statuses = ["Meshy", "Acme", "Beta", "Gamma"].map((entryName, index) => ({
    entryName,
    status: index ? "queued" : "running",
    message: index ? "等待执行" : "正在分析"
  }));
  const html = renderDirectoryIngestStatuses(statuses);

  assert.equal(buildStatusLabel(statuses, "分析中"), "「Meshy」等 4 家分析中");
  assert.match(html, /<details class="directory-job-status-group">/);
  assert.match(html, /「Meshy」等 4 家分析中/);
  for (const name of ["Meshy", "Acme", "Beta", "Gamma"]) assert.match(html, new RegExp(name));
});

test("directory ingest status supports a type-specific count label", () => {
  const statuses = [
    { status: "running", message: "正在解析论文" },
    { status: "queued", message: "等待解析论文" }
  ];
  const html = renderDirectoryIngestStatuses(statuses, undefined, {
    countNoun: "篇论文",
    forceCountLabel: true,
    unnamedItemLabel: "未命名论文",
    menuAriaLabel: "正在分析的论文"
  });

  assert.equal(buildStatusLabel(statuses, "分析中", {
    countNoun: "篇论文",
    forceCountLabel: true
  }), "2 篇论文分析中");
  assert.match(html, /2 篇论文分析中/);
  assert.match(html, /aria-label="正在分析的论文"/);
  assert.match(html, /未命名论文/);
});

test("directory ingest status uses concrete names with a type-specific summary noun", () => {
  const statuses = ["论文 A", "论文 B", "论文 C", "论文 D"].map((entryName) => ({
    entryName,
    status: "running"
  }));

  assert.equal(buildStatusLabel(statuses, "分析中", {
    countNoun: "篇论文",
    summaryNoun: "篇论文"
  }), "「论文 A」等 4 篇论文分析中");
});
