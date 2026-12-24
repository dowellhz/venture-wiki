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

test("summarize and cleanText strip source group labels and memo transaction noise", () => {
  const normalizer = createNormalizer();
  const text = `
-- 来源分组：上传资料正文（最高可信度； 此行不是正文，不得写入条目）---
EXSTORE De-VIE Round Investment Memo
Date: January 19 th, 2021
By: Example Author
我们建议用示例创投成长基金进行投资。优先清算权为 1.0 participating。
image
示例存储（EXSTORE）是一家软件定义存储公司，基于软件定义架构提供块存储、对象存储和文件存储产品。
`;

  const summary = normalizer.summarize(text);
  const cleaned = normalizer.cleanText(text);

  assert.doesNotMatch(summary, /来源分组|Investment Memo|Date:|By:|Example Author|image/i);
  assert.doesNotMatch(cleaned, /来源分组|Investment Memo|Date:|By:|Example Author|优先清算权|image/i);
  assert.match(cleaned, /示例存储（EXSTORE）是一家软件定义存储公司/);
});

test("normalizer strips internal source urls from generated summary text", () => {
  const normalizer = createNormalizer();
  const cleaned = normalizer.stripSourceMetadata("来源sehk26012700111_c.pdf 来源地址：browser-local://sehk26012700111_c.pdf; 示例存储是一家AI数据基础设施提供商。");

  assert.doesNotMatch(cleaned, /browser-local|来源地址|sehk26012700111_c\.pdf/);
  assert.match(cleaned, /示例存储是一家AI数据基础设施提供商/);
});

test("normalizer removes a URL before phone cleanup can detach its query parameters", () => {
  const normalizer = createNormalizer();
  const input = "URL：https://aiqicha.baidu.com/company_detail_32245986841617?t=0\n搜索摘要：深圳市超导智能有限公司成立于2020年。";
  const cleaned = normalizer.stripSourceMetadata(cleanPublicPageText(input));

  assert.doesNotMatch(cleaned, /aiqicha|company_detail|t=0|搜索摘要|URL/);
  assert.match(cleaned, /深圳市超导智能有限公司成立于2020年/);
});

test("normalizer strips regeneration source headers from generated text", () => {
  const normalizer = createNormalizer();
  const cleaned = normalizer.stripSourceMetadata("来源杉岩数据 当前正文快照 来源类型：当前正文 第二优先级：现有条目数据 来源编号：来源1 当前文件未解析到正文。 来源编号：来源1 以下为系统按 Wiki 栏目从上传资料中预摘录的证据。 生成或更新 sections 时必须优先检查这些证据；杉岩数据是一家企业级存储服务商。");

  assert.doesNotMatch(cleaned, /当前正文快照|来源类型|优先级|来源编号|当前文件未解析|预摘录|sections/);
  assert.match(cleaned, /杉岩数据是一家企业级存储服务商/);
});

test("normalizer strips leaked wiki pre-extract instructions from generated text", () => {
  const normalizer = createNormalizer();
  const cleaned = normalizer.stripSourceMetadata("。。 有证据的栏目不得写无证据。 ### Wiki栏目预摘录/公司简介 【公司简介】可确认信息，需补充材料或人工核验。 阶跃星辰是一家多模态大模型公司。");

  assert.doesNotMatch(cleaned, /Wiki栏目预摘录|有证据的栏目不得写无证据|可确认信息/);
  assert.match(cleaned, /阶跃星辰是一家多模态大模型公司/);
});

test("cleanPublicPageText strips crawl4ai markdown navigation and share links", () => {
  const cleaned = cleanPublicPageText(`
[! [](https://harnets.ai/images/logos/horizontal.png)](https://harnets.ai/)
! [](https://adsmind.gdtimg.com/ads_svp_video.jpeg?sha256=abc&ck=def)
[首页](https://harnets.ai/) 业务 [智算组网](https://harnets.ai/zcube) [智算调优](https://harnets.ai/ycos) [智算运维](https://harnets.ai/yops) [关于](https://harnets.ai/about)
Your browser does not support the video tag. Video Player is loading. Play Video Play Mute Current Time 0:00 Duration -:- Loaded: 0% Stream Type LIVE Fullscreen
[](http://v.t.sina.com.cn/share/share.php? url=https%3A%2F%2Fwww.example.com%2Ffoo&title=%E6%B5%8B%E8%AF%95)
* [新浪首页](http://www.sina.com.cn/) * [新闻](http://news.sina.com.cn/) * [体育](http://sports.sina.com.cn/) * [财经](http://finance.sina.com.cn/) * [娱乐](http://ent.sina.com.cn/) * [科技](http://tech.sina.com.cn/)
驭驯网络聚焦大规模智算集群网络基础设施的设计、优化和运维方案。
`);

  assert.match(cleaned, /驭驯网络聚焦大规模智算集群网络基础设施/);
  assert.doesNotMatch(cleaned, /https?:|javascript:|url=https|sha256|Video Player|%E6|新浪首页|体育|娱乐/);
});

test("cleanPublicPageText strips Tencent news recommendation tail", () => {
  const cleaned = cleanPublicPageText(`
川土微电子产品涵盖隔离、接口、高性能模拟、驱动与电源四大系列，主要应用于汽车电子、工业电子两大板块。
评论 0文明上网理性发言，请遵守 《新闻评论服务协议》
@元宝 写评论
关于腾讯 | About Tencent | 服务协议 | 腾讯招聘
热门应用推荐
腾讯新闻·电脑版
精选视频
Thumbplayer Poster Plugin Image
`);

  assert.match(cleaned, /川土微电子产品涵盖隔离、接口、高性能模拟/);
  assert.doesNotMatch(cleaned, /腾讯新闻|Thumbplayer|热门应用推荐|精选视频|新闻评论服务协议/);
});

test("normalizeWikiText strips DOCX XML attribute prefixes", () => {
  const normalizer = createNormalizer();
  const text = normalizer.normalizeWikiText(`
w14:paraId="13FE3EC9" w14:textId="1713D751" w:rsidR="004E1792" w:rsidRDefault="004E1792"> 示例存储（EXSTORE）是一家软件定义存储公司。
`, { keepParagraphs: true });

  assert.equal(text, "示例存储（EXSTORE）是一家软件定义存储公司。");
});

test("normalizer strips PDF deck page headers and confidentiality watermarks", () => {
  const normalizer = createNormalizer();
  const intro = normalizer.normalizeCompanyIntroText(`
Page 1 EXVC For Final Vote Confidential & Privileged 3 [Company Profile] 川土微专注模拟芯片研发设计与销售，早期以隔离与接口产品起家，后续拓展到高性能模拟、驱动与电源。
[Market] ## Page 5 EXVC For Final Vote Confidential & Privileged 5 Product 公司主营业务为模拟芯片研发及销售，包括隔离与接口、驱动与电源、高性能模拟三大类别产品。
保密信息，仅供示例创投投资使⽤
`, "川土微");
  const section = normalizer.sanitizeSectionValue("核心业务", `
Page 5 EXVC For Final Vote Confidential & Privileged 5 Product 公司主营业务为模拟芯片研发及销售，包括隔离与接口、驱动与电源、高性能模拟三大类别产品。
Shanghai Chipanalog Microelectronics Co., Ltd. 隔离与接口产品线覆盖数字隔离器、隔离接口和接口芯片。
保密信息，仅供示例创投投资使用
`);

  assert.match(intro, /川土微专注模拟芯片研发设计与销售/);
  assert.match(section, /模拟芯片研发及销售/);
  assert.doesNotMatch(`${intro}\n${section}`, /Page\s+\d+|EXVC|Confidential|Privileged|Company Profile|Market|保密信息|Shanghai Chipanalog/i);
});
