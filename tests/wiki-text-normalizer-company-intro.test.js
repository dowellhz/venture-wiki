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

test("normalizeCompanyIntroText strips priority labels and memo cover metadata", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
【第一优先级：上传资料正文】
**EXSTORE De-VIE Round Investment Memo**
Date: January 19 th , 2021
By: Example Author
示例存储（EXSTORE）是一家软件定义存储公司。公司基于开源软件 Ceph 开发块存储、对象存储以及文件存储。
`, "示例存储");

  assert.match(intro, /示例存储（EXSTORE）是一家软件定义存储公司/);
  assert.doesNotMatch(intro, /第一优先级|Investment Memo|Date:|By:|Example Author/i);
});

test("ensureDetailedCompanyIntro builds intro from company facts instead of memo header", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.ensureDetailedCompanyIntro("", `
【第一优先级：上传资料正文】
EXSTORE De-VIE Round Investment Memo
Date: January 19 th, 2021
By: Example Author
我们建议用示例创投成长基金进行投资。优先清算权为 1.0 participating。
示例存储（EXSTORE）是一家软件定义存储公司。公司主要产品包括块存储、对象存储和文件存储。
公司客户覆盖政府、金融和运营商。
公司基于软件定义架构提供企业级分布式存储产品，支持私有云、金融、政府和运营商场景。
公司产品覆盖块存储、对象存储、文件存储和统一数据平台，服务大型政企客户。
公司在软件定义存储市场拥有明确份额，并多次出现在行业统计和客户案例中。
示例存储围绕数据基础设施提供软件、硬件一体机和数据管理能力，产品可用于数据归档、云平台后端存储、数据库和虚拟化等场景。
公司客户案例覆盖银行、保险、证券、能源、教育、医疗、交通、广电和运营商等行业。
`, "示例存储", "公司", "示例存储是软件定义存储公司。");

  assert.match(intro, /^示例存储（EXSTORE）是一家软件定义存储公司/);
  assert.doesNotMatch(intro, /^示例存储：/);
  assert.doesNotMatch(intro, /Investment Memo|January|Example Author|优先清算权|我们建议/);
});

test("company intro strips Baidu encyclopedia table of contents boilerplate", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
示例存储 品牌 示例存储（EXSTORE）是示例存储（北京）数据科技有限公司旗下品牌，成立于2015年5月，总部位于北京，创始人为胥昕。
中文名 示例存储 外文名 EXSTORE 所属行业 信息科技 创立时间 2015年 创始人 胥昕 所属公司 示例存储（北京）数据科技有限公司 员工数 300 人 目录 1 品牌简介 2 主要产品 3 经营范围 4 发展历程 5 品牌文化 6 技术与服务 7 对外合作 8 市场成就 9 典型客户 ▪ 银行 ▪ 保险 ▪ 证券 ▪ 能源 ▪ 教育 ▪ 医疗 ▪ 交通 ▪ 广电 ▪ 运营商 品牌简介 播报 编辑 示例存储致力于提供企业级分布式软件定义存储产品。
`, "示例存储");

  assert.match(intro, /成立于2015年5月/);
  assert.match(intro, /企业级分布式软件定义存储产品/);
  assert.doesNotMatch(intro, /目录\s+1|品牌简介\s+2|播报\s+编辑|典型客户\s+银行/);
});

test("normalizeCompanyIntroText preserves structured template and drops missing fields", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
1. 一句话简介
一句话简介：示例存储是一家企业级软件定义存储公司。[S1]

2. 公司基本信息
公司名称：示例存储（北京）数据科技有限公司。[S1]
成立时间：2015年5月。[S1]
总部地点：未披露
官网 / 产品链接：暂无

5. 产品与服务
核心产品：公司产品覆盖块存储、对象存储和文件存储。[S1]
产品功能：无证据

9. 客户与案例
代表客户：暂无
`, "示例存储");

  assert.match(intro, /1\. 一句话简介\n示例存储是一家企业级软件定义存储公司。\s*\[S1]/);
  assert.match(intro, /2\. 公司基本信息\n公司名称：示例存储/);
  assert.match(intro, /成立时间：2015年5月/);
  assert.match(intro, /5\. 产品与服务\n核心产品：公司产品覆盖块存储/);
  assert.doesNotMatch(intro, /总部地点|官网|产品功能|9\. 客户与案例|代表客户|未披露|暂无|无证据/);
});

test("structured company intro is sorted by template and does not add title prefix", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
5. 产品与服务
使用场景：用于企业级数据平台建设。[S1]
核心产品：公司提供数据云平台。[S1]

2. 公司基本信息
所属行业：企业服务。[S1]
公司名称：测试公司。[S1]
成立时间：2020年。[S1]

1. 一句话简介
一句话简介：测试公司是一家数据平台公司。[S1]
`, "测试公司");

  assert.match(intro, /^1\. 一句话简介/);
  assert.ok(intro.indexOf("2. 公司基本信息") < intro.indexOf("5. 产品与服务"));
  assert.ok(intro.indexOf("公司名称：测试公司") < intro.indexOf("成立时间：2020年"));
  assert.ok(intro.indexOf("成立时间：2020年") < intro.indexOf("所属行业：企业服务"));
  assert.ok(intro.indexOf("核心产品：公司提供数据云平台") < intro.indexOf("使用场景：用于企业级数据平台建设"));
  assert.doesNotMatch(intro, /^测试公司：/);
});

test("normalizeCompanyIntroText expands inline numbered template headings", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(
    "1. 一句话简介：测试公司是一家企业知识库公司。[S1] 2. 公司基本信息：公司名称：测试公司；成立时间：2024年。[S1] 3. 创始团队：创始人张三，毕业于清华大学，曾任某云厂商负责人。[S1]",
    "测试公司"
  );

  assert.match(intro, /^1\. 一句话简介\n测试公司是一家企业知识库公司。\s*\[S1]/);
  assert.match(intro, /\n\n2\. 公司基本信息\n公司名称：测试公司/);
  assert.match(intro, /\n\n3\. 创始团队\n创始人张三/);
  assert.doesNotMatch(intro, /^1\. 一句话简介：/);
});

test("normalizeCompanyIntroText expands inline headings separated by spaces", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(
    "1. 一句话简介 示例存储是企业级 AI 存储公司。[S1] 2. 公司基本信息 公司名称：北京示例存储科技股份有限公司；成立时间：2015年5月。[S2] 5. 产品与服务 核心产品包括 AI 数据湖存储解决方案和 AI 训推存储解决方案。[S2]",
    "示例存储"
  );

  assert.match(intro, /^1\. 一句话简介\n示例存储是企业级 AI 存储公司。\s*\[S1]/);
  assert.match(intro, /\n\n2\. 公司基本信息\n公司名称：北京示例存储科技股份有限公司/);
  assert.match(intro, /\n\n5\. 产品与服务\n核心产品包括 AI 数据湖存储解决方案/);
});

test("normalizeCompanyIntroText removes duplicated module labels inside structured intro", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
1. 一句话简介
一句话简介：川土微电子专注模拟芯片研发设计与销售。[S1]

2. 公司基本信息
公司基本信息：公司全称为上海川土微电子股份有限公司，成立于2016年5月。[S1]

3. 创始团队
创始团队：创始人陈东坡，1980年出生，浙江大学博士，曾任上海交大副教授。[S1]
`, "川土微");

  assert.match(intro, /^1\. 一句话简介\n川土微电子专注模拟芯片研发设计与销售。\s*\[S1]/);
  assert.match(intro, /\n\n2\. 公司基本信息\n公司全称为上海川土微电子股份有限公司/);
  assert.match(intro, /\n\n3\. 创始团队\n创始人陈东坡/);
  assert.doesNotMatch(intro, /一句话简介：|公司基本信息：公司全称|创始团队：创始人/);
});

test("normalizeCompanyIntroText removes compressed markdown tables and merges duplicate modules", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
2. 公司基本信息
公司名称：星尘智能

3. 创始团队
核心成员 | 序号 | 项目成员 | 职位 | | 1 | 万浩基 | 董事 | | 2 | 吴建平 | 董事 | | 参考资料：| || 技术研发 绳驱本体是星尘智能的核心研发方向。

3. 创始团队
核心成员 | 序号 | 项目成员 | 职位 | | 1 | 万浩基 | 董事 | | 2 | 吴建平 | 董事 | | 参考资料：| || 星尘智能成立于2022年，创始人兼CEO来杰在AI与机器人领域拥有超过17年研发设计经验。
`, "星尘智能");

  assert.equal((intro.match(/3\. 创始团队/g) || []).length, 1);
  assert.match(intro, /创始人兼CEO来杰/);
  assert.doesNotMatch(intro, /核心成员\s*\||项目成员\s*\||\|\s*1\s*\|/);
});

test("normalizeCompanyIntroText keeps natural sentences inside structured sections", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
5. 产品与服务
公司专注模拟芯片研发设计与销售，产品线包括隔离与接口、高性能模拟、驱动与电源。[S1]

6. 技术与能力
公司采用Fabless模式，研发团队具备模拟芯片设计能力。[S1]
`, "川土微");

  assert.match(intro, /5\. 产品与服务\n公司专注模拟芯片研发设计与销售/);
  assert.match(intro, /6\. 技术与能力\n公司采用Fabless模式/);
});

test("ensureDetailedCompanyIntro keeps a longer source-based intro when evidence is rich", () => {
  const normalizer = createNormalizer();
  const facts = Array.from({ length: 14 }, (_, index) => `测试公司是一家专注于企业数据平台的公司，第${index + 1}项产品和服务覆盖数据管理、客户应用和技术能力。`).join("");
  const intro = normalizer.ensureDetailedCompanyIntro("测试公司是一家企业服务公司。", facts, "测试公司", "公司", "测试公司摘要。");

  assert.ok(intro.length > 300);
  assert.match(intro, /第12项产品和服务/);
  assert.match(intro, /\n\n/);
});

test("ensureDetailedCompanyIntro rebuilds company intro when AI returns source dump", () => {
  const normalizer = createNormalizer();
  const badIntro = "[S1] 基流科技 官网升级维护公告 系统升级中 上海基流科技股份有限公司官网升级中 投资者关系邮箱 业务联络邮箱 感谢您的理解与支持 [S2] 基流科技递表港交所，独立AI算力“小巨人”的明暗之间 21世纪经济报道记者孙燕。";
  const sourceText = `
基流科技是一家独立AI算力集群提供商，专注于Scale-out AI基础设施。
公司成立第一年发布AI算力操作系统Venus，并交付首个超千卡AI算力集群产品。
第二年发布AI算力网络系统Mercury，交付首个超四千卡且MFU为45%的AI算力集群产品。
2025年，公司交付首款完全国产化的端到端AI算力集群产品，并推出AI算力交换机。
基流科技在D轮融资后估值达到91.6亿元，累计交付及服务的AI算力集群超过90000张GPU。
`;

  const intro = normalizer.ensureDetailedCompanyIntro(badIntro, sourceText, "基流科技", "公司", "基流科技摘要。");

  assert.match(intro, /独立AI算力集群提供商/);
  assert.match(intro, /Venus/);
  assert.doesNotMatch(intro, /官网升级维护公告|系统升级中|21世纪经济报道记者/);
  assert.equal(normalizer.isSourceDumpCompanyIntro(badIntro), true);
});
