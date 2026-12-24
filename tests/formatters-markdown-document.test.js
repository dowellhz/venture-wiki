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


test("markdown document renders pipe table rows separated by blank lines", () => {
  const { formatMarkdownDocument } = loadFormatters();
  const html = formatMarkdownDocument(`具体销售模式构成如下：

| 项目 | 2025年1-9月金额（万元） | 2025年1-9月占比 |

| --- | --- | --- |

| 线上销售 | 15,587.83 | 13.50% |

| 线下销售 | 99,907.12 | 86.50% |

客户类型涵盖高校、科研机构。`);

  assert.match(html, /具体销售模式构成如下/);
  assert.match(html, /<table class="markdown-table">/);
  assert.match(html, /<th>项目<\/th>/);
  assert.match(html, /<td>线上销售<\/td>/);
  assert.match(html, /客户类型涵盖高校/);
  assert.doesNotMatch(html, /\| 项目 \|/);
});

test("markdown document splits adjacent tables with a new header", () => {
  const { formatMarkdownDocument } = loadFormatters();
  const html = formatMarkdownDocument(`| 指标（千元） | 2023年 | 2024年 |
| --- | --- | --- |
| 收入 | 166,841 | 172,484 |
| 毛利 | 92,407 | 109,854 |
| 经营指标 | 2023年 | 2024年 |
| --- | --- | --- |
| 累计服务客户数（名） | 490 | 535 |
| 确认收入的合约数 | 1,706 | 2,103 |`);

  assert.equal((html.match(/<table class="markdown-table">/g) || []).length, 2);
  assert.match(html, /<th>指标（千元）<\/th>/);
  assert.match(html, /<th>经营指标<\/th>/);
  assert.match(html, /<td>累计服务客户数（名）<\/td>/);
});

test("rich text splits inline numeric and roman enumerations into readable lines", () => {
  const { formatRichText } = loadFormatters();
  const html = formatRichText("主要风险包括：1. 技术研发风险：技术迭代快。 2. 商业化风险：仍需验证。主要产品包括：(i) AI数据湖存储解决方案：用于长期保留数据； (ii) AI训推存储解决方案：用于GPU训练集群； (iii) 数据管理平台。", { preserveLineBreaks: true });

  assert.match(html, /<p>主要风险包括：<\/p><ol class="markdown-list"><li>技术研发风险/);
  assert.match(html, /<li>商业化风险/);
  assert.match(html, /<p>主要产品包括：<\/p><p>\(i\) AI数据湖存储解决方案/);
  assert.match(html, /<p>\(ii\) AI训推存储解决方案/);
});

test("company rich text renders parallel numbered items as bullet points", () => {
  const { formatRichText } = loadFormatters();
  const html = formatRichText(
    "主要产品包括：1. 科学检索模型。 2. 材料研究模型。 3. 生物研究模型。",
    { preserveLineBreaks: true, preferBulletList: true }
  );

  assert.match(html, /<p>主要产品包括：<\/p><ul class="markdown-list">/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.doesNotMatch(html, /<ol class="markdown-list">/);
});

test("company rich text keeps year-leading numbered progress in the same bullet list", () => {
  const { formatRichText } = loadFormatters();
  const html = formatRichText(
    "1. 已建设超级工厂。2. 已部署商业项目。3. 2021年，公司首个电池系统投入运行。",
    { preserveLineBreaks: true, preferBulletList: true }
  );

  assert.match(html, /^<ul class="markdown-list">/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.match(html, /<li>2021年，公司首个电池系统投入运行。<\/li>/);
  assert.doesNotMatch(html, /<p>3\. 2021年/);
});

test("company long numbered enumerations stay in one bullet list across paragraph wrapping", () => {
  const { formatRichText } = loadFormatters();
  const html = formatRichText(
    "1. 产品技术能力：典枢平台以自研隐私计算、联盟区块链、数据安全柜为底层底座，实现数据密态存储、密钥上链、本地终端解密，原始数据平台与第三方均无法获取明文； 数据安全柜将数据与授权设备绑定，跨设备迁移需供给方授权，拆除硬盘也无法破解。 2. 验证与合规能力：平台“先验后买”机制通过自动化程序校验数据格式、重复性、完整性等指标，验证程序哈希值上链防篡改，实现加密闭环、零数据泄露； 所有上传、授权、交易、下载等操作日志实时上链存证，可满足监管核查及侵权举证需求。 3. 壁垒边界：该体系的防复制思路是大幅抬高私自复制转售的成本，而非绝对杜绝，数据仍存在手动复刻等极端绕行路径； 其有效性依赖技术组合的工程实现与全链路存证带来的合规信任，目前缺少独立测评或权威认证信息，应视为当前产品优势而非已证实的长期壁垒。",
    { preferBulletList: true }
  );

  assert.match(html, /^<ul class="markdown-list">/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.match(html, /<li>验证与合规能力[\s\S]*所有上传/);
  assert.match(html, /<li>壁垒边界/);
  assert.doesNotMatch(html, /<p>3\. 壁垒边界/);
});

test("legacy Mirendil-style numbered company blocks render as bullet points", () => {
  const { formatRichText } = loadFormatters();
  const html = formatRichText(
    "2. 公司基本信息 Mirendil成立于2025年。 3. 创始团队 公司由两位研究人员共同创办。 4. 公司定位 公司开发科学AI模型。",
    { preferBulletList: true }
  );

  assert.match(html, /^<ul class="markdown-list">/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.doesNotMatch(html, /<ol class="markdown-list">/);
});

test("structured company intro renders inline product numbering as bullet points", () => {
  const { formatIntroParagraphs } = loadFormatters();
  const html = formatIntroParagraphs([
    "1. 一句话简介",
    "树脑智联是一家脑科学医疗设备公司。",
    "5. 产品与服务",
    "1. 脑疾病风险筛查系统：用于脑健康测评。 2. 数字化康复系统：用于居家认知训练。 3. QEEG神经调控系统：提供个体化方案。"
  ].join("\n"));

  assert.match(html, /<h4>产品与服务<\/h4>/);
  assert.match(html, /<ul class="markdown-list">/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.doesNotMatch(html, />1\. 脑疾病风险筛查系统/);
});
