"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  auditDocs,
  auditEwipStatusIndex,
  extractHeadingSection,
  extractMarkdownLinks,
  readFrontMatterStatus,
  resolveLocalLink,
} = require("../scripts/lib/docs-governance.js");

test("reads status only from front matter", () => {
  assert.equal(readFrontMatterStatus("---\nStatus: Reference\n---\n# 文档\n"), "Reference");
  assert.equal(readFrontMatterStatus("# 文档\n\nStatus: Reference\n"), "");
});

test("extracts document links but excludes images", () => {
  assert.deepEqual(
    extractMarkdownLinks("[设计](architecture/design.md) ![图](image.png) [站点](https://example.com)"),
    ["architecture/design.md", "https://example.com"],
  );
});

test("resolves relative links and ignores external targets", () => {
  assert.equal(
    resolveLocalLink("docs/architecture/README.md", "../testing-strategy.md#分层"),
    "docs/testing-strategy.md",
  );
  assert.equal(resolveLocalLink("docs/README.md", "https://example.com"), "");
});

test("extracts a second-level heading section", () => {
  const content = "# Index\n\n## 正在推进\n\n[进行中](active.md)\n\n## 草案\n\n[草案](draft.md)\n";
  assert.match(extractHeadingSection(content, "正在推进"), /active[.]md/);
  assert.doesNotMatch(extractHeadingSection(content, "正在推进"), /draft[.]md/);
});

test("reports EWIP documents listed under the wrong status heading", () => {
  const documents = new Map([
    [
      "docs/ewip/README.md",
      "---\nStatus: Reference\n---\n"
      + "## 正在推进\n\n[完成项](done.md)\n"
      + "## 草案\n\n[草案](draft.md)\n"
      + "## 已实施或当前参考\n\n[进行中](active.md)\n",
    ],
    ["docs/ewip/done.md", "---\nStatus: Reference\n---\n# Done\n"],
    ["docs/ewip/draft.md", "---\nStatus: Draft\n---\n# Draft\n"],
    ["docs/ewip/active.md", "---\nStatus: InProgress\n---\n# Active\n"],
    ["docs/ewip/unlisted.md", "---\nStatus: Reference\n---\n# Unlisted\n"],
  ]);

  assert.deepEqual(auditEwipStatusIndex(documents), [
    "docs/ewip/README.md: “正在推进”中的 done.md 状态为 Reference，应为 InProgress",
    "docs/ewip/README.md: “已实施或当前参考”中的 active.md 状态为 InProgress，应为 Reference",
    "docs/ewip/README.md: unlisted.md 未列入对应状态分组",
  ]);
});

test("reports missing status, broken links and unindexed current documents", () => {
  const documents = new Map([
    [
      "docs/README.md",
      "---\nStatus: Reference\n---\n[已索引](architecture/current.md)\n[坏链接](missing.md)\n",
    ],
    ["docs/architecture/current.md", "---\nStatus: Reference\n---\n# 当前\n"],
    ["docs/orphan.md", "# 未索引\n"],
    ["docs/archive/old.md", "# 历史文档\n"],
  ]);
  const paths = new Set(documents.keys());

  assert.deepEqual(auditDocs({
    documents,
    pathExists: (targetPath) => paths.has(targetPath),
  }), [
    "docs/README.md: 本地链接不存在：missing.md",
    "docs/orphan.md: 缺少 front matter Status",
    "docs/orphan.md: 未被 docs 目录中的 README.md 索引",
  ]);
});
