"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildLegalChunks, isLegalBoundaryLine } = require("../legal-document/legal-chunk-service.js");

test("legal chunk service preserves Chinese article hierarchy", () => {
  const chunks = buildLegalChunks({
    file: { id: "file_cn", jurisdiction: "cn" },
    text: [
      "第一章 总则",
      "第一条 立法目的",
      "为了规范投资活动，制定本法。",
      "第二条 适用范围",
      "境内投资活动适用本法。"
    ].join("\n")
  });

  assert.equal(chunks.length, 3);
  assert.equal(chunks[1].sectionNumber, "第一条");
  assert.equal(chunks[1].sectionTitle, "立法目的");
  assert.equal(chunks[1].sectionPath[0].number, "第一章");
  assert.equal(chunks[1].locator.highlightText, "第一条");
});

test("legal chunk service preserves US CFR section hierarchy", () => {
  const chunks = buildLegalChunks({
    file: { id: "file_us", jurisdiction: "us" },
    text: [
      "Title 31 Money and Finance",
      "Part 850 - Provisions Pertaining to U.S. Investments",
      "Subpart C - Prohibited Transactions",
      "§ 850.226 Covered transaction.",
      "A covered transaction may be notifiable.",
      "§ 850.227 Subsidiary.",
      "Subsidiary means an entity."
    ].join("\n")
  });

  const section = chunks.find((chunk) => chunk.sectionNumber === "§ 850.226");
  assert.ok(section);
  assert.equal(section.sectionTitle, "Covered transaction.");
  assert.deepEqual(section.sectionPath.map((item) => item.level), ["title", "part", "subpart", "section"]);
  assert.equal(isLegalBoundaryLine("§ 850.226 Covered transaction.", "us"), true);
});
