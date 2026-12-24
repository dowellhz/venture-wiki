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


test("financial data section renders operating metrics as table", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText("2022年、2023年、2024年营收分别为3.23亿、3.22亿、4.12亿人民币，净利润分别为-1264万、-2.59亿、1100万人民币。2025年前三季度实现营收44,343.19万元，同比增长54.61%，净利润3,144.67万元。");

  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<th>年份<\/th>/);
  assert.match(html, /2025年前三季度/);
  assert.match(html, /44,343\.19万元/);
  assert.match(html, /3,144\.67万元/);
  assert.match(html, /54\.61%/);
});

test("financial data section sorts rows by year and period", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText("2025年前三季度实现营收44,343.19万元，同比增长54.61%，净利润3,144.67万元。2024年营收4.12亿元，净利润1100万元。2025年上半年营收3.05亿元，同比增长67.97%，净利润4806.9万元。");

  assert.ok(html.indexOf("2024年") < html.indexOf("2025年上半年"));
  assert.ok(html.indexOf("2025年上半年") < html.indexOf("2025年前三季度"));
});

test("financial data section does not treat growth percentage as revenue", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText("2025年前9个月收入同比增长65.4%至约1.95亿元，净利811万元。");

  assert.match(html, />1.95亿元</);
  assert.doesNotMatch(html, />65.4</);
  assert.match(html, />65.4%</);
});

test("financial data section keeps business segment revenue out of annual revenue table", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText("2025年总收入7.24亿元，同比增长131.85%。2025年本地化部署业务收入5.34亿元，占比73.7%；云端部署收入1.90亿元，占比26.3%。");

  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<td>2025年<\/td>/);
  assert.match(html, /<td>7.24亿元<\/td>/);
  assert.match(html, /<td>131.85%<\/td>/);
  assert.doesNotMatch(html, /<td>5.34亿元<\/td>/);
});

test("financial data section renders compact table embedded after prose", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText("以下是鼎泰药物的财务与经营数据（基于招股书及公开资料）： | 指标 | 2023年 | 2024年 | 2025年 || 收入（亿元） | 7.67 | 7.13 | 7.50 || 毛利（亿元） | 3.60 | 2.14 | 2.59 || 年/期内利润（万元） | -5,194.6 | -25,200 | 7,996.3 | 注：2025年数据为全年数据；");

  assert.doesNotMatch(html, /以下是鼎泰药物的财务与经营数据/);
  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<th>指标<\/th>/);
  assert.match(html, /<th>2025年<\/th>/);
  assert.match(html, /<td>收入（亿元）<\/td>/);
  assert.match(html, /<td>7.50<\/td>/);
  assert.doesNotMatch(html, /注：2025年数据为全年数据/);
  assert.doesNotMatch(html, /\| 指标 \| 2023年/);
});

test("financial data section splits adjacent financial and operating tables", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`| 指标 | 2023年 | 2024年 | 截至2024年9月30日止九个月 | 截至2025年9月30日止九个月 |
| --- | --- | --- | --- | --- |
| 收入（人民币千元） | 166,841 | 172,484 | 117,814 | 194,861 |
| 期内溢利（亏损）（人民币千元） | (180,670) | (84,179) | (65,506) | 8,110 |
| 指标 | 2023年 | 2024年 | 截至2024年9月30日止九个月 | 截至2025年9月30日止九个月 |
| --- | --- | --- | --- | --- |
| 客户数量（期间内） | 251 | 257 | 242 | 249 |
| 累计客户（截至期末） | 490 | 535 | 526 | 596 |`);

  assert.equal((html.match(/<table class="markdown-table">/g) || []).length, 2);
  assert.match(html, /<td>期内溢利（亏损）（人民币千元）<\/td>/);
  assert.match(html, /<td>累计客户（截至期末）<\/td>/);
  assert.doesNotMatch(html, /<td>---<\/td>/);
});

test("financial data section separates embedded table titles from table cells", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`| 指标 | 2023年 | 2024年 | 截至2024年9月30日止九个月 | 截至2025年9月30日止九个月 |
| --- | --- | --- | --- | --- |
| 收入（人民币千元） | 166,841 | 172,484 | 117,814 | 194,861 |
| 经营活动现金流出净额（人民币千元） | (152,600) | (39,300) | (23,700) | (40,300) |
| 按产品划分的收入明细： | 产品 | 2023年（人民币千元） | 2024年（人民币千元） | 截至2024年9月30日止九个月（人民币千元） |
| 截至2025年9月30日止九个月（人民币千元） | --- | --- | --- | --- |
| --- | AI数据湖存储解决方案 | 62,060 | 70,141 | 43,411 |
| 89,768 | AI训推存储解决方案 | 75,694 | 67,909 | 50,101 |
| 77,400 | AI存储服务 | 29,087 | 34,434 | 24,302 |
| 27,693 | 总计 | 166,841 | 172,484 | 117,814 |
| 194,861 | 经营指标： | 指标 | 2023年 | 2024年 |
| 截至2024年9月30日止九个月 | 截至2025年9月30日止九个月 | --- | --- | --- |
| --- | --- | 期间内客户数量 | 251 | 257 |
| 242 | 249 | 累计服务客户 | 490 | 535 |
| 526 | 596 |`);

  assert.equal((html.match(/<table class="markdown-table">/g) || []).length, 3);
  assert.match(html, /<h4 class="markdown-table-title">按产品划分的收入明细<\/h4>/);
  assert.match(html, /<h4 class="markdown-table-title">经营指标<\/h4>/);
  assert.doesNotMatch(html, /<td>按产品划分的收入明细：<\/td>/);
  assert.doesNotMatch(html, /<td>经营指标：<\/td>/);
  assert.match(html, /<td>AI数据湖存储解决方案<\/td>\s*<td>62,060<\/td>\s*<td>70,141<\/td>\s*<td>43,411<\/td>\s*<td>89,768<\/td>/);
  assert.match(html, /<td>期间内客户数量<\/td>\s*<td>251<\/td>\s*<td>257<\/td>\s*<td>242<\/td>\s*<td>249<\/td>/);
  assert.doesNotMatch(html, /<td>---<\/td>/);
});

test("financial data section recovers wrapped subtables from a generated table block", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`收入与利润：
| 指标 | 2023年 | 2024年 | 2024年前9月 | 2025年前9月 |
| --- | --- | --- | --- | --- |
| 收入（千元） | 166,841 | 172,484 | 117,814 | 194,861 |
| 净利润（亏损）（千元） | -180,670 | -84,179 | -65,506 | 8,110 |
| 研发与销售费用： | 指标 | 2023年 | 2024年 | 2024年前9月 |
| 2025年前9月 | --- | --- | --- | --- |
| --- | 研发费用（千元） | 110,012 | 87,959 | 68,991 |
| 57,461 | 研发费用占收入比重 | 65.9% | 51.0% | 58.6% |
| 29.5% | 销售及营销开支（千元） | 124,107 | 86,526 | 62,329 |
| 54,178 | 经营指标： | 指标 | 2023年 | 2024年 |
| 2024年前9月 | 2025年前9月 | --- | --- | --- |
| --- | --- | 累计客户数 | 490 | 535 |
| 526 | 596 | 当期客户数 | 251 | 257 |
| 242 | 249 |`);

  assert.equal((html.match(/<table class="markdown-table">/g) || []).length, 3);
  assert.match(html, /<h4 class="markdown-table-title">研发与销售费用<\/h4>/);
  assert.match(html, /<h4 class="markdown-table-title">经营指标<\/h4>/);
  assert.match(html, /<td>研发费用（千元）<\/td>\s*<td>110,012<\/td>\s*<td>87,959<\/td>\s*<td>68,991<\/td>\s*<td>57,461<\/td>/);
  assert.match(html, /<td>累计客户数<\/td>\s*<td>490<\/td>\s*<td>535<\/td>\s*<td>526<\/td>\s*<td>596<\/td>/);
  assert.doesNotMatch(html, /<td>研发与销售费用：<\/td>/);
  assert.doesNotMatch(html, /<td>经营指标：<\/td>/);
});

test("financial data section repairs wrapped row values before prose", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`客户及合同指标：
| 指标 | 2023年 | 2024年 | 2024年前9月 | 2025年前9月 |
| --- | --- | --- | --- | --- |
| 整体净收入留存率 | 46.5% |
91.9% 82.4% 141.3% 经营现金流：经营活动现金流出净额分别为人民币152.6百万元、39.3百万元。`);

  assert.match(html, /<td>整体净收入留存率<\/td>\s*<td>46\.5%<\/td>\s*<td>91\.9%<\/td>\s*<td>82\.4%<\/td>\s*<td>141\.3%<\/td>/);
  assert.doesNotMatch(html, />91\.9% 82\.4% 141\.3% 经营现金流/);
});

test("financial data section repairs wrapped final table cell before prose", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`| 产品 | 2022年 | 2023年 | 2024年 | 2025年1-9月 |
| --- | --- | --- | --- | --- |
| 合计 | 12,122.77 | 15,753.65 | 38,727.28 |
115,494.95 报告期内营业收入复合增长率为78.66%。`);

  assert.match(html, /<td>合计<\/td>\s*<td>12,122\.77<\/td>\s*<td>15,753\.65<\/td>\s*<td>38,727\.28<\/td>\s*<td>115,494\.95<\/td>/);
});

test("financial data section resets wrapped row width after embedded subtable marker", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`| 项目 | 2022年 | 2023年 | 2024年 | 2025年1-9月 | 2025年度 |
| --- | --- | --- | --- | --- | --- |
| 营业收入（万元） | 12,291.95 | 15,913.44 | 39,237.06 | 116,749.01 | 170,820.87 |
| 主营业务收入按产品分类： | 产品 | 2022年（万元） | 2023年（万元） | 2024年（万元） |
| 2025年1-9月（万元） | --- | --- | --- | --- |
| 合计 | 12,122.77 | 15,753.65 | 38,727.28 |
115,494.95 报告期内营业收入复合增长率为78.66%。`);

  assert.equal((html.match(/<table class="markdown-table">/g) || []).length, 2);
  assert.match(html, /<h4 class="markdown-table-title">主营业务收入按产品分类<\/h4>/);
  assert.match(html, /<td>合计<\/td>\s*<td>12,122\.77<\/td>\s*<td>15,753\.65<\/td>\s*<td>38,727\.28<\/td>\s*<td>115,494\.95<\/td>/);
});

test("financial data section regroups flattened subtable rows by marker header width", () => {
  const { formatFinancialDataText, parseFinancialDataStructure } = loadFormatters();
  const source = `| 项目 | 2022年 | 2023年 | 2024年 | 2025年1-9月 | 2025年度 |
| --- | --- | --- | --- | --- | --- |
| 营业收入（万元） | 12,291.95 | 15,913.44 | 39,237.06 | 116,749.01 | 170,820.87 |
| 主营业务收入按产品分类： | 产品 | 2022年（万元） | 2023年（万元） | 2024年（万元） | 2025年1-9月（万元） |
| --- | --- | --- | --- | --- | 四足机器人 |
| 9,282.38 | 11,938.09 | 23,054.37 | 48,798.55 | 人形机器人 | - |
| 296.71 | 10,689.76 | 59,518.79 | 其他 | 698.97 | 826.51 |
| 529.33 | 523.72 | 合计 | 12,122.77 | 15,753.65 | 38,727.28 |
115,494.95 报告期内营业收入复合增长率为78.66%。`;
  const html = formatFinancialDataText(source);
  const structure = parseFinancialDataStructure(source);

  assert.match(html, /<td>四足机器人<\/td>\s*<td>9,282\.38<\/td>\s*<td>11,938\.09<\/td>\s*<td>23,054\.37<\/td>\s*<td>48,798\.55<\/td>/);
  assert.match(html, /<td>人形机器人<\/td>\s*<td>-<\/td>\s*<td>296\.71<\/td>\s*<td>10,689\.76<\/td>\s*<td>59,518\.79<\/td>/);
  assert.match(html, /<td>合计<\/td>\s*<td>12,122\.77<\/td>\s*<td>15,753\.65<\/td>\s*<td>38,727\.28<\/td>\s*<td>115,494\.95<\/td>/);
  assert.equal(structure.kind, "financialData");
  assert.equal(structure.tables.length, 2);
  assert.equal(structure.tables[1].title, "主营业务收入按产品分类");
  assert.equal(JSON.stringify(structure.tables[1].rows.at(-1)), JSON.stringify(["合计", "12,122.77", "15,753.65", "38,727.28", "115,494.95"]));
});

test("financial data section renders only markdown tables when prose is mixed with tables", () => {
  const { formatFinancialDataText } = loadFormatters();
  const html = formatFinancialDataText(`以下是财务与经营数据：

| 年份 | 营收 | 净利润 | 增幅 |

| --- | --- | --- | --- |

| 2023年 | 1亿元 | - | - |

| 2024年 | 2亿元 | 1000万元 | 100% |

注：以上来自公开资料。`);

  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<th>年份<\/th>/);
  assert.match(html, /<td>2024年<\/td>/);
  assert.doesNotMatch(html, /以下是财务与经营数据/);
  assert.doesNotMatch(html, /注：以上来自公开资料/);
  assert.doesNotMatch(html, /\| 年份 \|/);
});

test("financial data section splits note-prefixed adjacent prospectus tables", () => {
  const { formatFinancialDataText, parseFinancialDataStructure } = loadFormatters();
  const source = `综合损益表概要
| 指标 | 2023年 | 2024年 | 2024年前9个月 | 2025年前9个月 |
| --- | --- | --- | --- | --- |
| 收入 | 166,841 | 172,484 | 117,814 | 194,861 |
| 期內溢利/亏损 | (180,670) | (84,179) | (65,506) | 8,110 |
| 注：单位为人民币千元。 按解决方案划分的收入 | 解决方案 | 2023年 | 2024年 | 2024年前9个月 |
| 2025年前9个月 | --- | --- | --- | --- |
| --- | AI数据湖存储解决方案 | 62,060 | 70,141 | 43,411 |
| 89,768 | AI训推存储解决方案 | 75,694 | 67,909 | 50,101 |
| 77,400 | 总计 | 166,841 | 172,484 | 117,814 |
| 194,861 | 注：单位为人民币千元。 毛利率（按产品类别） | 产品类别 | 2023年毛利 | 2023年毛利率 |
| 2024年毛利 | 2024年毛利率 | 2024年前9个月毛利 | 2024年前9个月毛利率 | 2025年前9个月毛利 |
| 2025年前9个月毛利率 | --- | --- | --- | --- |
| --- | --- | --- | --- | --- |
| AI数据湖存储解决方案 | 29,774 | 48.0% | 41,490 | 59.1% |
| 28,311 | 65.2% | 55,543 | 61.9% |`;
  const html = formatFinancialDataText(source);
  const structure = parseFinancialDataStructure(source);

  assert.equal(structure.tables.length, 3);
  assert.equal(structure.tables[1].title, "按解决方案划分的收入");
  assert.equal(structure.tables[2].title, "毛利率（按产品类别）");
  assert.deepEqual(Array.from(structure.tables[1].rows.at(-1)), ["总计", "166,841", "172,484", "117,814", "194,861"]);
  assert.deepEqual(Array.from(structure.tables[2].rows[0]), ["AI数据湖存储解决方案", "29,774", "48.0%", "41,490", "59.1%", "28,311", "65.2%", "55,543", "61.9%"]);
  assert.match(html, /<h4 class="markdown-table-title">按解决方案划分的收入<\/h4>/);
  assert.match(html, /<h4 class="markdown-table-title">毛利率（按产品类别）<\/h4>/);
  assert.doesNotMatch(html, /注：单位为人民币千元。 按解决方案划分的收入<\/th>/);
});
