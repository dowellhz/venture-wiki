const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");

function createNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

test("normalizer strips numbered source labels from company text", () => {
  const normalizer = createNormalizer();
  const sourceText = "来源1：企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资 杉岩数据成立于 2014 年，是一家企业级软件定义存储产品和解决方案提供商。";

  const cleaned = normalizer.stripSourceMetadata(sourceText);
  const summary = normalizer.summarize(sourceText);
  const sections = normalizer.normalizeSections("公司", { 公司简介: sourceText });

  assert.doesNotMatch(cleaned, /^来源\s*1[:：]/);
  assert.doesNotMatch(summary, /来源\s*1[:：]/);
  assert.doesNotMatch(sections.公司简介, /来源\s*1[:：]/);
  assert.match(sections.公司简介, /杉岩数据成立于 2014 年/);
});

test("normalizeSections standardizes field-specific missing placeholders", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    竞争对手: "当前来源未找到与「竞争对手」相关的可确认信息，",
    财务与经营数据: "当前来源未找到与「财务与经营数据」相关的可确认信息，"
  });

  assert.equal(sections.竞争对手, "");
  assert.equal(sections.财务与经营数据, "");
});

test("normalizeSections leaves missing company CEO and team fields empty", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。",
    创始团队: "当前来源未找到与「创始团队」相关的可确认信息，需补充材料或人工核验。"
  });

  assert.equal(sections.CEO, "");
  assert.equal(sections.创始团队, "");
});

test("normalizeSections removes orphan commas left at company section boundaries", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    近期动态: "，公司于2026年7月完成融资。 ，公司随后发布新品。",
    经营进展: "客户数量增长，公司已开始规模化交付。"
  });

  assert.equal(sections.近期动态.startsWith("，"), false);
  assert.doesNotMatch(sections.近期动态, /。\s*，/);
  assert.match(sections.近期动态, /公司随后发布新品/);
  assert.match(sections.经营进展, /增长，公司已开始/);
});

test("summarizeCompanyIntroSection strips one-line intro template heading", () => {
  const normalizer = createNormalizer();
  const summary = normalizer.summarizeCompanyIntroSection([
    "1. 一句话简介",
    "一句话简介：川土微电子专注模拟芯片研发设计与销售。[S1]",
    "",
    "2. 公司基本信息",
    "公司名称：上海川土微电子股份有限公司。"
  ].join("\n"));

  assert.equal(summary, "川土微电子专注模拟芯片研发设计与销售。[S1]");
});

test("sanitizeSectionValue formats long AI output into readable paragraphs", () => {
  const normalizer = createNormalizer();
  const formatted = normalizer.sanitizeSectionValue("核心业务", `
公司核心业务是企业级分布式存储和数据基础设施，产品覆盖块存储、对象存储、文件存储和统一数据平台。公司提供软硬一体机和数据保护方案，支持私有云、信创云、归档备份、数据库、虚拟化和 AI 数据湖等场景。公司服务政府、金融、运营商、教育、医疗和能源等行业客户，围绕数据存储、数据管理和数据应用提供产品服务。公司还持续推出面向 AI 训练、推理和数据平台建设的高性能存储能力。 [S1]
`);

  assert.match(formatted, /分布式存储/);
  assert.match(formatted, /\n\n/);
  assert.doesNotMatch(formatted, /\n{3,}/);
});

test("sanitizeSectionValue formats financing history as markdown table", () => {
  const normalizer = createNormalizer();
  const formatted = normalizer.sanitizeSectionValue("融资历史", `
公司历史融资包括2018年Pre-A轮1400万人民币（朗玛峰、磐霖），2019年A轮4900万人民币，2020年A-1轮4910万人民币，2021年B轮1.45亿人民币，2022年C轮4亿人民币、C+轮1.5亿人民币，2023年D轮2.93亿人民币。 [S1]
`);

  assert.match(formatted, /^\| 时间 \| 轮次 \| 金额 \| 投资方 \| 估值 \|/);
  assert.match(formatted, /\| --- \| --- \| --- \| --- \| --- \|/);
  assert.match(formatted, /\| 2018年 \| Pre-A轮 \| 1400万人民币 \| 朗玛峰、磐霖 \| \[S1] \|/);
  assert.match(formatted, /\| 2019年 \| A轮 \| 4900万人民币 \| - \| \[S1] \|/);
  assert.match(formatted, /\| 2022年 \| C轮 \| 4亿人民币 \| - \| \[S1] \|/);
  assert.match(formatted, /\| 2022年 \| C\+轮 \| 1.5亿人民币 \| - \| \[S1] \|/);
  assert.match(formatted, /\| 2023年 \| D轮 \| 2.93亿人民币 \| - \| \[S1] \|/);
  assert.ok(formatted.split(/\n+/).length >= 8);
});

test("sanitizeSectionValue formats compact financing parenthetical rounds", () => {
  const normalizer = createNormalizer();
  const formatted = normalizer.sanitizeSectionValue("融资历史", `
已完成天使轮（1000万元，示例创投领投）、A轮（3500万元，如山创投领投）、B轮（1.2亿元，高瓴资本领投）、E+轮（超3亿元，鼎晖投资领投）。 2024年11月完成天使+轮融资，柏瑞资本独家注资。 [S1]
`);

  assert.match(formatted, /\| - \| 天使轮 \| 1000万元 \| 示例创投 \| \[S1] \|/);
  assert.match(formatted, /\| - \| A轮 \| 3500万元 \| 如山创投 \| \[S1] \|/);
  assert.match(formatted, /\| - \| B轮 \| 1.2亿元 \| 高瓴资本 \| \[S1] \|/);
  assert.match(formatted, /\| - \| E\+轮 \| 超3亿元 \| 鼎晖投资 \| \[S1] \|/);
  assert.match(formatted, /\| 2024年11月 \| 天使\+轮 \| - \| 柏瑞资本 \| \[S1] \|/);
});

test("extractSectionsFromText does not treat generic competition headlines as competitors", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.extractSectionsFromText("公司", `
推荐资讯：2025年中国氨基葡萄糖产品市场规模与竞争格局深度分析。
迈捷生命拥有羟基磷灰石再生产品转化和生物医用胶原蛋白交联技术两大技术平台。
`);

  assert.equal(sections.竞争对手, undefined);

  const withCompetitors = normalizer.extractSectionsFromText("公司", `
竞争格局包括 DHL、FedEx 等国际综合物流巨头。
`);

  assert.match(withCompetitors.竞争对手, /DHL、FedEx/);
});

test("extractSectionsFromText matches non-company templates by type", () => {
  const normalizer = createNormalizer();

  const industry = normalizer.extractSectionsFromText("行业", `
AI 数据基础设施是指面向模型训练和推理的数据存储、治理和调度平台。
该赛道市场规模持续增长，企业 AI 需求带动数据平台渗透率提升。
产业链包括上游芯片和存储设备、中游数据平台、下游金融和制造客户。
主要玩家包括云厂商、数据平台公司和存储厂商。
监管政策要求数据安全和合规使用。
行业风险包括价格战、算力供应不足和客户需求波动。
`);

  assert.match(industry.行业定义, /AI 数据基础设施是指/);
  assert.match(industry.行业规模, /市场规模持续增长/);
  assert.match(industry.产业链结构, /产业链包括上游芯片/);
  assert.match(industry.政策环境, /监管政策要求/);
  assert.match(industry.风险因素, /价格战/);

  const person = normalizer.extractSectionsFromText("人物", `
张三毕业于清华大学，曾任某云厂商技术负责人。
他联合创办测试公司并担任 CEO，负责产品和研发。
张三在访谈中表示看好企业 AI 数据平台机会。
相关争议包括早期产品交付延期。
`);

  assert.match(person.人物简介, /毕业于清华大学/);
  assert.match(person.工作经历, /曾任某云厂商技术负责人/);
  assert.match(person.关联公司, /联合创办测试公司/);
  assert.match(person.发表观点, /表示看好企业 AI 数据平台机会/);
  assert.match(person.风险与争议, /交付延期/);

  const policy = normalizer.extractSectionsFromText("政策法规", `
某管理办法要求平台企业建立数据安全制度。
适用范围包括提供生成式 AI 服务的企业和机构。
关键条款规定模型上线前应当完成备案。
该政策将提高企业合规成本并促进市场规范化。
办法自2026年7月1日起施行，由工信部和网信部门负责监管。
`);

  assert.match(policy.政策摘要, /管理办法要求/);
  assert.match(policy.适用范围, /生成式 AI 服务/);
  assert.match(policy.关键条款, /完成备案/);
  assert.match(policy.影响分析, /合规成本/);
  assert.match(policy.执行时间, /2026年7月1日/);
  assert.match(policy.相关机构, /工信部/);
});

test("sanitizeSectionValue strips mixed no-evidence prefix and keeps facts", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    创始团队: "当前来源未找到相关可确认信息，需补充材料或人工核验。 创始人张三，曾任某云厂商研发负责人。"
  });

  assert.match(sections.创始团队, /创始人张三/);
  assert.doesNotMatch(sections.创始团队, /当前来源未找到相关可确认信息/);
});

test("normalizeSections preserves standard markdown tables in table-friendly fields", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    财务与经营数据: [
      "| 指标 | 2024年 | 2025年 |",
      "| --- | --- | --- |",
      "| ARR | 1亿元 | 2亿元 |",
      "| 客户数 | 100家 | 200家 |"
    ].join("\n"),
    融资历史: [
      "| 时间 | 轮次 | 金额 | 投资方 | 估值 |",
      "| --- | --- | --- | --- | --- |",
      "| 06/17/2026 | Series C | $65.25MM | Ascenta Capital | $423.44MM |"
    ].join("\n")
  });

  assert.match(sections.财务与经营数据, /\| 指标 \| 2024年 \| 2025年 \|/);
  assert.match(sections.财务与经营数据, /\| --- \| --- \| --- \|/);
  assert.match(sections.融资历史, /\| 时间 \| 轮次 \| 金额 \| 投资方 \| 估值 \|/);
  assert.match(sections.融资历史, /\| 06\/17\/2026 \| Series C \| \$65\.25MM \| Ascenta Capital \| \$423\.44MM \|/);
});

test("normalizeSections preserves separate financial tables with notes", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    财务与经营数据: [
      "实际收入",
      "| 指标 | 2025年 |",
      "| --- | --- |",
      "| 收入（亿元） | 近5 |",
      "注：数据来源：《财经》等媒体报道，公司未官方确认。",
      "",
      "预测收入",
      "| 指标 | 2026年（预计） |",
      "| --- | --- |",
      "| 收入（亿元） | 约12 |",
      "注：预测数据，非实际确认收入。",
      "",
      "经营指标",
      "| 指标 | 截至2025年底 |",
      "| --- | --- |",
      "| 终端智能体API调用量季度增长 | 近170% |",
      "| 手机端装机量（万台） | 4,200 |"
    ].join("\n")
  });

  assert.match(sections.财务与经营数据, /实际收入\n\| 指标 \| 2025年 \|/);
  assert.match(sections.财务与经营数据, /注：数据来源：《财经》等媒体报道，公司未官方确认。/);
  assert.match(sections.财务与经营数据, /预测收入\n\| 指标 \| 2026年（预计） \|/);
  assert.match(sections.财务与经营数据, /经营指标\n\| 指标 \| 截至2025年底 \|/);
  assert.doesNotMatch(sections.财务与经营数据, /注：数据来源.*预测收入 \| 指标/);
});

test("normalizeSections repairs compact markdown tables before storage", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    财务与经营数据: "财务数据： | 指标 | 2023年 | 2024年 | 2025年前九个月 | | --- | --- | --- | --- | | 总收入（百万元） | 166.8 | 172.5 | 194.9 | | 毛利率 | 58.9% | 59.7% | 71.3% |"
  });

  assert.match(sections.财务与经营数据, /财务数据：/);
  assert.match(sections.财务与经营数据, /\| 指标 \| 2023年 \| 2024年 \| 2025年前九个月 \|/);
  assert.match(sections.财务与经营数据, /\n\| --- \| --- \| --- \| --- \|\n/);
  assert.match(sections.财务与经营数据, /\| 总收入（百万元） \| 166\.8 \| 172\.5 \| 194\.9 \|/);
});

test("normalizeSections keeps financial continuation header rows intact", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    财务与经营数据: [
      "| 注：单位为人民币千元。 按解决方案划分的收入 | 解决方案 | 2023年 | 2024年 | 2024年前9个月 |",
      "| 2025年前9个月 | --- | --- | --- | --- |",
      "| --- | AI数据湖存储解决方案 | 62,060 | 70,141 | 43,411 |"
    ].join("\n")
  });

  assert.match(sections.财务与经营数据, /\| 2025年前9个月 \| --- \| --- \| --- \| --- \|/);
  assert.doesNotMatch(sections.财务与经营数据, /\| 2025年前9个月 \|\n\| --- \|/);
});

test("normalizeSections keeps non-company markdown out of company field rules", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("行业", {
    正文: [
      "## SWOT",
      "",
      "| 分析 | 维度 | 内容 |",
      "| --- | --- | --- |",
      "| 优势 | 供给 | 跨境履约网络密度提升 |",
      "",
      "https://example.com/report"
    ].join("\n")
  });

  assert.match(sections.正文, /## SWOT/);
  assert.match(sections.正文, /\| 分析 \| 维度 \| 内容 \|/);
  assertTextFragment(sections.正文, "https://example.com/report");
});

test("normalizeSections strips markdown tables from natural company progress fields", () => {
  const normalizer = createNormalizer();
  const progress = normalizer.sanitizeSectionValue("经营进展", [
    "总体经营情况：公司处于商业化落地阶段。",
    "| 指标 | 数据 | 时间 |",
    "| --- | --- | --- |",
    "| ARR | 1亿元 | 2026年3月 |",
    "主营业务进展：产品已上线并开始服务企业客户。"
  ].join("\n"));

  assert.match(progress, /总体经营情况/);
  assert.match(progress, /主营业务进展/);
  assert.doesNotMatch(progress, /\| 指标 \| 数据 \| 时间 \|/);
  assert.doesNotMatch(progress, /ARR/);
});

test("normalizeSections preserves full opinion field without keyword-only filtering", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    观点: [
      "1. 企业专有数据是差异化关键，私有本地分布式存储可形成数据飞轮和持续竞争优势。",
      "2. GPU 训练集群对低延迟和高吞吐存储依赖增强，公司产品有机会进入 AI 基础设施核心预算。",
      "3. 客户覆盖金融、制造和电信，若行业从试点转向规模化采购，复购和扩容空间值得关注。",
      "4. 风险在于云厂商自研存储和开源方案持续压价，软件授权与一体机交付都可能承压。"
    ].join("\n")
  });

  assert.match(sections.观点, /企业专有数据是差异化关键/);
  assert.match(sections.观点, /低延迟和高吞吐存储/);
  assert.match(sections.观点, /复购和扩容空间/);
  assert.match(sections.观点, /软件授权与一体机交付/);
});

test("normalizeSections does not cap final prose fields to eight fragments", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    核心业务: Array.from({ length: 10 }, (_, index) => `第${index + 1}项产品：公司提供面向企业客户的存储产品和数据服务。`).join("\n")
  });

  assert.match(sections.核心业务, /第1项产品/);
  assert.match(sections.核心业务, /第9项产品/);
  assert.match(sections.核心业务, /第10项产品/);
});

test("normalizeSections trusts assigned prose fields without keyword rematching", () => {
  const normalizer = createNormalizer();
  const sections = normalizer.normalizeSections("公司", {
    核心业务: "覆盖训练、推理、归档和跨区域协同场景，强调低延迟访问与统一命名空间。"
  });

  assert.match(sections.核心业务, /覆盖训练、推理、归档/);
  assert.doesNotMatch(sections.核心业务, /当前来源未找到/);
});
