"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildVcTableLayout,
  paginateVcTableRows,
  vcTableColumnWidths
} = require("../report/pptx/entry-presentation-vc-table-layout.js");

test("VC table layout gives narrative columns more room and preserves the total width", () => {
  const headers = ["公司", "轮次", "披露信息", "风险说明"];
  const rows = [[
    "Coultreon Biopharma",
    "A轮",
    "1.25亿美元；SIK3抑制剂；10家投资方",
    "公开渠道无法检索到该公司信息，金额与投资方名单需核验"
  ]];

  const widths = vcTableColumnWidths(headers, rows);

  assert.equal(Number(widths.reduce((sum, width) => sum + width, 0).toFixed(2)), 11.68);
  assert.ok(widths[3] > widths[1]);
  assert.ok(widths[2] > widths[1]);
  assert.ok(widths[0] >= 1.75);
});

test("VC table layout expands long rows without exceeding the available height", () => {
  const headers = ["公司", "轮次", "披露信息", "风险说明"];
  const rows = Array.from({ length: 5 }, (_value, index) => [
    `Company ${index + 1}`,
    "A轮",
    "4600万美元；预防健康平台；多家机构参投",
    "公司官网与公开报道不一致，需要进一步核验融资真实性"
  ]);

  const layout = buildVcTableLayout(headers, rows, { maxHeight: 4.88 });

  assert.equal(layout.rowHeights.length, 5);
  assert.ok(layout.rowHeights.some((height) => height > 0.62));
  assert.ok(layout.totalHeight <= 4.9);
});

test("VC table layout gives short comparison tables enough vertical presence", () => {
  const layout = buildVcTableLayout(
    ["公司", "轮次", "金额"],
    [
      ["公司甲", "A轮", "1000万元"],
      ["公司乙", "B轮", "2000万元"],
      ["公司丙", "C轮", "3000万元"]
    ]
  );

  assert.ok(layout.rowHeights.every((height) => height >= 0.8));
  assert.ok(layout.totalHeight >= 2.9);
});

test("VC table pagination avoids one-row continuation and keeps compact Top 10 rows together", () => {
  const headers = ["排名", "公司", "金额", "轮次", "赛道"];
  const rows = Array.from({ length: 10 }, (_value, index) => [
    String(index + 1),
    `Company ${index + 1}`,
    `约${10 - index}亿元`,
    "A轮",
    "创新药"
  ]);

  const pages = paginateVcTableRows(headers, rows);

  assert.equal(pages.flat().length, 10);
  assert.ok(pages.every((page) => page.length !== 1));
  assert.ok(pages.length <= 2);
});
