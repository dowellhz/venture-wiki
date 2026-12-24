const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadFormatters({ withTextCleaning = false } = {}) {
  const context = { window: {} };
  if (withTextCleaning) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "text", "text-cleaning.js"), "utf8"), context);
    context.window.WikiTextCleaning = context.WikiTextCleaning;
  }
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

function loadCompanyIntroFormatter() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "frontend", "company-intro-formatter.js"), "utf8"), context);
  return context.window.WikiCompanyIntroFormatter;
}

test("citation formatter strips source and research references from display text", () => {
  const { formatCitations } = loadFormatters();
  const html = formatCitations("公司信息来自 [S1] 和 [R2]。");

  assert.equal(html, "公司信息来自 和。");
  assert.doesNotMatch(html, /\[(?:S|R)\d+]/);
});

test("citation formatter removes citation-only parentheses from investment analysis", () => {
  const { formatCitations } = loadFormatters();
  const html = formatCitations("市场验证数据来自公开来源（[S4][S9]）；生态能力见产品资料（[S2]）。");

  assert.equal(html, "市场验证数据来自公开来源；生态能力见产品资料。");
  assert.doesNotMatch(html, /[（(]\s*[）)]/);
});

test("citation formatter preserves explanatory text beside parenthesized citations", () => {
  const { formatCitations } = loadFormatters();
  const html = formatCitations("企业客户覆盖 390 家（[S4][S9]，另一来源记为 360 家 [S5]）。");

  assert.equal(html, "企业客户覆盖 390 家（另一来源记为 360 家）。");
});

test("structured company intro splits compact website field and hides missing values", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = `
2. 公司基本信息
公司名称：深圳市杉岩数据技术有限公司； 成立时间：2014年9月2日； 总部地点：深圳市福田区上梅林国际金融科技城14层； 所属行业：软件定义存储、AI数据基础设施； 公司阶段：已获D轮融资； 官网/产品链接：未提供。
`;

  const blocks = parseStructuredCompanyIntro(text);
  const fields = blocks[0].fields;
  const companyStage = fields.find((field) => field.label === "公司阶段");
  const website = fields.find((field) => field.label === "官网/产品链接");
  const html = formatStructuredCompanyIntro(text);

  assert.equal(companyStage.value, "已获D轮融资");
  assert.equal(website, undefined);
  assert.doesNotMatch(html, /官网\/产品链接|未提供/);
});

test("structured company intro separates an empty website label from a whitespace-delimited company stage", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = `
2. 公司基本信息
公司名称：Enigma
CEO：Jonathan Jacobi
成立时间：2025年
所属行业：AI 与智能化 / 具身智能
公司阶段：种子轮 官网 / 产品链接：
`;

  const blocks = parseStructuredCompanyIntro(text);
  const fields = blocks[0].fields;
  const companyStage = fields.find((field) => field.label === "公司阶段");
  const website = fields.find((field) => field.label === "官网 / 产品链接");
  const html = formatStructuredCompanyIntro(text);

  assert.equal(companyStage.value, "种子轮");
  assert.equal(website, undefined);
  assert.match(html, /<dt>公司阶段<\/dt>\s*<dd>种子轮<\/dd>/);
  assert.doesNotMatch(html, /种子轮 官网 \/ 产品链接/);
});

test("structured US company intro preserves website links through production display cleaning", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters({ withTextCleaning: true });
  const text = `
2. 公司基本信息
公司名称：Hush Security
CEO：Micha Rave
成立时间：2024年
总部地址：Tel Aviv, Israel
所属行业：其他 / 未明确领域
公司阶段：A轮
官网 / 产品链接：https://www.hush.security
`;

  const blocks = parseStructuredCompanyIntro(text);
  const fields = blocks[0].fields;
  const companyStage = fields.find((field) => field.label === "公司阶段");
  const website = fields.find((field) => field.label === "官网 / 产品链接");
  const html = formatStructuredCompanyIntro(text);

  assert.equal(companyStage.value, "A轮");
  assert.equal(website.value, "https://www.hush.security");
  assert.match(html, /<dt>公司阶段<\/dt>\s*<dd>A轮<\/dd>/);
  assert.match(html, /<a href="https:\/\/www\.hush\.security" target="_blank" rel="noopener noreferrer">https:\/\/www\.hush\.security<\/a>/);
  assert.doesNotMatch(html, /A轮 官网 \/ 产品链接/);
});

test("structured company intro ignores an empty field label after production display cleaning", () => {
  const { parseStructuredCompanyIntro } = loadFormatters({ withTextCleaning: true });
  const blocks = parseStructuredCompanyIntro(`
2. 公司基本信息
公司名称：Example
公司阶段：A轮
官网 / 产品链接：
`);

  assert.deepEqual(JSON.parse(JSON.stringify(blocks[0].fields)), [
    { label: "公司名称", value: "Example" },
    { label: "公司阶段", value: "A轮" }
  ]);
});

test("company intro formatter parses structured fields directly", () => {
  const formatter = loadCompanyIntroFormatter().create();
  const blocks = formatter.parseStructuredCompanyIntro("2. 公司基本信息 公司名称：测试公司；官网/产品链接：未提供；公司阶段：A轮。");

  assert.equal(blocks[0].heading, "2. 公司基本信息");
  assert.equal(JSON.stringify(blocks[0].fields), JSON.stringify([
    { label: "公司名称", value: "测试公司" },
    { label: "公司阶段", value: "A轮" }
  ]));
});

test("structured company intro displays module headings without numbers and splits adjacent headings", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = "1. 一句话简介 成都卡诺普机器人技术股份有限公司是中国领先的工业机器人公司。4. 公司定位 根据资料，卡诺普机器人在中国焊接机器人制造商中排名第一。6. 技术与能力 公司拥有全栈自主核心技术。";

  const blocks = parseStructuredCompanyIntro(text);
  const html = formatStructuredCompanyIntro(text);

  assert.equal(JSON.stringify(blocks.map((block) => block.heading)), JSON.stringify(["1. 一句话简介", "4. 公司定位", "6. 技术与能力"]));
  assert.match(html, /<h4>一句话简介<\/h4>/);
  assert.match(html, /<h4>公司定位<\/h4>/);
  assert.match(html, /<h4>技术与能力<\/h4>/);
  assert.doesNotMatch(html, /<h4>\d+\./);
});

test("structured company intro removes an exact repeated sentence from one module", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const update = "Moment FinTech近日宣布完成2200万美元A轮融资。";
  const text = `10. 经营进展\n总体经营情况：${update} ${update}`;

  const blocks = parseStructuredCompanyIntro(text);
  const html = formatStructuredCompanyIntro(text);

  assert.equal(blocks[0].fields[0].value, update);
  assert.equal(html.match(/Moment FinTech近日宣布完成2200万美元A轮融资/g)?.length, 1);
});

test("structured company intro renders website and product links as anchors", () => {
  const { formatStructuredCompanyIntro } = loadFormatters();
  const html = formatStructuredCompanyIntro("2. 公司基本信息 公司名称：Generalist AI；官网 / 产品链接：https://generalistai.com https://generalistai.com/about。");

  assert.match(html, /<dt>官网 \/ 产品链接<\/dt>/);
  assert.match(html, /<a href="https:\/\/generalistai\.com" target="_blank" rel="noopener noreferrer">https:\/\/generalistai\.com<\/a>/);
  assert.match(html, /<a href="https:\/\/generalistai\.com\/about" target="_blank" rel="noopener noreferrer">https:\/\/generalistai\.com\/about<\/a>/);
});

test("founding team keeps colon-separated biographies as one paragraph", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = "3. 创始团队\nRick Smith: CEO and Co-founder；半导体光子学研究背景。Suneal Ghataora: Co-founder；未提供具体背景。Simon Jones: Co-founder；显示行业商业经验。";

  const blocks = parseStructuredCompanyIntro(text);
  const html = formatStructuredCompanyIntro(text);

  assert.equal(JSON.stringify(blocks[0].fields), JSON.stringify([{
    label: "内容",
    value: "Rick Smith: CEO and Co-founder；半导体光子学研究背景。Suneal Ghataora: Co-founder；未提供具体背景。Simon Jones: Co-founder；显示行业商业经验。"
  }]));
  assert.match(html, /company-intro-field-plain/);
  assert.doesNotMatch(html, /<dt>Rick Smith<\/dt>/);
  assert.match(html, /Rick Smith: CEO and Co-founder/);
});

test("founding team does not promote a single founder name into a field label", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = "3. 创始团队\nMax Buchan: Co-founder & CEO；曾任 CoinShares 早期员工，曾在 Palantir 负责新市场拓展。";

  const blocks = parseStructuredCompanyIntro(text);
  const html = formatStructuredCompanyIntro(text);

  assert.equal(blocks[0].fields[0].label, "内容");
  assert.doesNotMatch(html, /<dt>Max Buchan<\/dt>/);
  assert.match(html, /Max Buchan: Co-founder &amp; CEO/);
});

test("founding team keeps known profile labels inside the paragraph", () => {
  const { parseStructuredCompanyIntro, formatStructuredCompanyIntro } = loadFormatters();
  const text = "3. 创始团队\n创始人背景：Rick Smith 具有半导体光子学研究背景；核心团队背景：团队拥有显示行业商业经验。";

  const blocks = parseStructuredCompanyIntro(text);
  const html = formatStructuredCompanyIntro(text);

  assert.equal(blocks[0].fields[0].label, "内容");
  assert.doesNotMatch(html, /<dt>创始人背景<\/dt>|<dt>核心团队背景<\/dt>/);
  assert.match(html, /创始人背景：Rick Smith/);
  assert.match(html, /核心团队背景：团队拥有显示行业商业经验/);
});
