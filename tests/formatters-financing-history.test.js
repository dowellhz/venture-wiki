const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadFormatters() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "company-intro-formatter.js"), "utf8"), context);
  context.window.WikiMarkupText = require("../shared/markup-text.js");
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "html-text-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "markdown-inline-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "markdown-table-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "markdown-document-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "markdown-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "period-row-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "financial-table-repair.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "financial-table-parser.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "financial-data-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters", "financing-history-formatters.js"), "utf8"), context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "formatters.js"), "utf8"), context);
  return context.window.WikiFormatters;
}


test("financing history section renders rounds as table", () => {
  const { formatFinancingHistoryText } = loadFormatters();
  const html = formatFinancingHistoryText("2021年1月 | De-VIE轮 | 示例创投成长基金等 | 7.4亿人民币 | 投后估值27.5亿人民币 2015年12月 | A轮 | 投资方：示例创投 2016年5月 | B轮 | 投资方：红点（领投）");

  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<th>年份<\/th>/);
  assert.match(html, /<td>2015年12月<\/td>/);
  assert.match(html, /<td>A轮<\/td>/);
  assert.match(html, /<td>示例创投<\/td>/);
  assert.match(html, /<td>7.4亿人民币<\/td>/);
  assert.match(html, /<td>27.5亿人民币<\/td>/);
  assert.ok(html.indexOf("2015年12月") < html.indexOf("2016年5月"));
  assert.ok(html.indexOf("2016年5月") < html.indexOf("2021年1月"));
});

test("financing history section parses full-width pipe rows into columns", () => {
  const { formatFinancingHistoryText } = loadFormatters();
  const html = formatFinancingHistoryText("2025年5月｜A轮｜金额：数亿元｜投资方：美团战投\n\n2025年9月｜A+轮｜金额：近10亿元｜投资方：阿里云、国科投资");

  assert.match(html, /<td>2025年5月<\/td>/);
  assert.match(html, /<td>A轮<\/td>/);
  assert.match(html, /<td>美团战投<\/td>/);
  assert.match(html, /<td>数亿元<\/td>/);
  assert.match(html, /<td>2025年9月<\/td>/);
  assert.match(html, /<td>A\+轮<\/td>/);
  assert.match(html, /<td>阿里云、国科投资<\/td>/);
  assert.match(html, /<td>近10亿元<\/td>/);
});

test("financing history keeps date and round in the same full-width pipe row", () => {
  const { formatFinancingHistoryText } = loadFormatters();
  const html = formatFinancingHistoryText("2015年｜天使轮｜金额：1000万人民币｜投资方：上海天玑科技（天玑数据） [S2] [S3]\n\n2017年｜A轮｜投资方：顺为资本 [S2] [S3]\n\n2020年｜B+轮｜金额：1.5亿人民币 [S2] [S3]\n\n2022年｜C轮｜金额：数亿人民币 [S2] [S3]\n\n2022年｜D轮 [S2] [S3]");

  assert.match(html, /<td>2015年<\/td>\s*<td>天使轮<\/td>\s*<td>上海天玑科技（天玑数据）<\/td>\s*<td>1000万人民币<\/td>/);
  assert.match(html, /<td>2017年<\/td>\s*<td>A轮<\/td>\s*<td>顺为资本<\/td>/);
  assert.match(html, /<td>2020年<\/td>\s*<td>B\+轮<\/td>\s*<td>-<\/td>\s*<td>1.5亿人民币<\/td>/);
  assert.match(html, /<td>2022年<\/td>\s*<td>C轮<\/td>\s*<td>-<\/td>\s*<td>数亿人民币<\/td>/);
  assert.match(html, /<td>2022年<\/td>\s*<td>D轮<\/td>/);
  assert.doesNotMatch(html, /<td>2015年<\/td>\s*<td>-<\/td>/);
});

test("financing history section strips dangling investor parentheses", () => {
  const { formatFinancingHistoryText } = loadFormatters();
  const html = formatFinancingHistoryText("2025年｜A轮｜投资方：国中资本（");

  assert.match(html, /<td>国中资本<\/td>/);
  assert.doesNotMatch(html, /国中资本（/);
});

test("financing history section parses round-first rows without leaking raw text", () => {
  const { formatFinancingHistoryText } = loadFormatters();
  const html = formatFinancingHistoryText("A轮｜金额：1.0亿美元｜投资方：包括梅花天使创投、线性资本\n\nB+轮｜金额：1.2亿美元｜投资方：包括Synstellation Capital、星睿资本");

  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<td>-<\/td>\s*<td>A轮<\/td>\s*<td>包括梅花天使创投、线性资本<\/td>\s*<td>1.0亿美元<\/td>/);
  assert.match(html, /<td>-<\/td>\s*<td>B\+轮<\/td>\s*<td>包括Synstellation Capital、星睿资本<\/td>\s*<td>1.2亿美元<\/td>/);
  assert.doesNotMatch(html, /A轮｜金额/);
  assert.doesNotMatch(html, /B\+轮｜金额/);
});
