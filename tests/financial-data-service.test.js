const test = require("node:test");
const assert = require("node:assert/strict");
const {
  hasValidFinancialData,
  scoreFinancialData,
  financialDataToMarkdownText,
  buildFinancialExtractionInstruction
} = require("../company/formatting/company-financial-data-service.js");
const {
  normalizeFinancialDataStructure,
  inferFinancialTableType,
  buildFinancialDataStructure
} = require("../company/formatting/company-financial-section-structure.js");

test("financial data service validates structured tables", () => {
  const structured = {
    kind: "financialData",
    tables: [{
      title: "收入与利润",
      headers: ["指标", "2023年", "2024年"],
      rows: [["收入", "166,841", "172,484"], ["毛利", "92,407", "109,854"]]
    }]
  };

  assert.equal(hasValidFinancialData(structured), true);
  assert.equal(scoreFinancialData(structured).tables, 1);
  assert.equal(scoreFinancialData(structured).rows, 2);
  assert.deepEqual(scoreFinancialData(structured).tableTypes, { income_statement: 1 });
});

test("financial data service serializes structured tables to standard markdown", () => {
  const markdown = financialDataToMarkdownText({
    kind: "financialData",
    tables: [{
      title: "经营指标",
      headers: ["指标", "2024年"],
      rows: [["客户数", "535"]]
    }]
  });

  assert.match(markdown, /经营指标/);
  assert.match(markdown, /\| 指标 \| 2024年 \|/);
  assert.match(markdown, /\| --- \| --- \|/);
  assert.match(markdown, /\| 客户数 \| 535 \|/);
});

test("financial data structure classifies financial table types", () => {
  const normalized = normalizeFinancialDataStructure({
    kind: "financialData",
    tables: [{
      title: "主营业务收入按产品分类",
      headers: ["产品", "2024年收入", "占比"],
      rows: [["数据库软件", "1亿元", "40%"]]
    }, {
      title: "经营指标",
      tableType: "operating_metrics",
      headers: ["指标", "2024年"],
      rows: [["客户数", "535"]]
    }]
  });

  assert.equal(normalized.tables[0].tableType, "revenue_breakdown");
  assert.equal(normalized.tables[1].tableType, "operating_metrics");
  assert.deepEqual(scoreFinancialData(normalized).tableTypes, {
    revenue_breakdown: 1,
    operating_metrics: 1
  });
});

test("inferFinancialTableType detects cash flow and balance sheet risk tables", () => {
  assert.equal(inferFinancialTableType({
    title: "现金流",
    headers: ["指标", "2024年"],
    rows: [["经营活动现金流", "1000万元"]]
  }), "cash_flow");
  assert.equal(inferFinancialTableType({
    title: "资产负债",
    headers: ["指标", "2024年"],
    rows: [["资产负债率", "35%"]]
  }), "balance_sheet_risk");
});

test("financial data service builds structured tables from note-prefixed prospectus markdown", () => {
  const structured = buildFinancialDataStructure(`综合损益表概要
| 指标 | 2023年 | 2024年 | 2024年前9个月 | 2025年前9个月 |
| --- | --- | --- | --- | --- |
| 收入 | 166,841 | 172,484 | 117,814 | 194,861 |
| 期內溢利/亏损 | (180,670) | (84,179) | (65,506) | 8,110 |
| 注：单位为人民币千元。 按解决方案划分的收入 | 解决方案 | 2023年 | 2024年 | 2024年前9个月 |
| 2025年前9个月 | --- | --- | --- | --- |
| --- | AI数据湖存储解决方案 | 62,060 | 70,141 | 43,411 |
| 89,768 | 总计 | 166,841 | 172,484 | 117,814 |
| 194,861 | 注：单位为人民币千元。 经营指标 | 指标 | 2023年 | 2024年 |
| 2025年前9个月 | --- | --- | --- |
| 客户数量 | 490 | 535 | 596 |`);

  assert.equal(structured.tables.length, 3);
  assert.equal(structured.tables[1].title, "按解决方案划分的收入");
  assert.deepEqual(structured.tables[1].headers, ["解决方案", "2023年", "2024年", "2024年前9个月", "2025年前9个月"]);
  assert.deepEqual(structured.tables[1].rows.at(-1), ["总计", "166,841", "172,484", "117,814", "194,861"]);
  assert.equal(structured.tables[2].title, "经营指标");
});

test("financial extraction prompt separates actual revenue from targets and operating metrics", () => {
  const instruction = buildFinancialExtractionInstruction();

  assert.match(instruction, /实际确认收入/);
  assert.match(instruction, /目标营收/);
  assert.match(instruction, /预测收入/);
  assert.match(instruction, /不得与实际收入混在同一表/);
  assert.match(instruction, /合同额、订单额、客户数、员工数、研发人员占比属于 operating_metrics/);
});
