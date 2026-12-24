const assert = require("node:assert/strict");
const test = require("node:test");
const {
  inferItjuziCompanyName,
  inferCompanyNameFromDescription,
  needsAiCompanyNameNormalization,
  applyAiCompanyNameNormalization,
  hasFinancingHeadlineNoise,
  cleanCompanyName,
  trimCompanyDescriptorPrefix
} = require("../radar-company/title-utils.js");
const { normalizeRadarCompanyName } = require("../radar-company/radar-company-name-normalizer.js");

test("IT Juzi title inference prefers quoted company name", () => {
  assert.equal(
    inferItjuziCompanyName("燃气轮机破局者“清启动力”宣布已完成近亿元Pre-A+轮融资"),
    "清启动力"
  );
});

test("IT Juzi title inference trims descriptive prefixes before announced financing", () => {
  assert.equal(
    inferItjuziCompanyName("燃气轮机破局者清启动力宣布已完成近亿元Pre-A+轮融资"),
    "清启动力"
  );
  assert.equal(trimCompanyDescriptorPrefix("AI基础设施企业无问芯穹"), "无问芯穹");
});

test("IT Juzi title inference strips formal completion modifiers", () => {
  assert.equal(
    inferItjuziCompanyName("聚瑞云控正式完成A轮融资1.2亿"),
    "聚瑞云控"
  );
  assert.equal(
    inferItjuziCompanyName("聚合聚变已正式完成数亿元天使轮融资"),
    "聚合聚变"
  );
});

test("IT Juzi title inference strips amount-before-round suffixes", () => {
  const title = "10Beauty得2350万美元B轮";
  const description = "10Beauty是一家美妆科技公司。近日，10Beauty获得2350万美元B轮融资。";
  assert.equal(cleanCompanyName(title), "10Beauty");
  assert.equal(hasFinancingHeadlineNoise(title), true);
  assert.equal(inferCompanyNameFromDescription(description), "10Beauty");
  assert.equal(inferItjuziCompanyName(title, description), "10Beauty");
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: title,
    sourceTitle: `${title}融资`,
    sourceText: description
  }), {
    companyName: "10Beauty",
    rawCompanyName: title,
    quality: "repaired",
    reason: "repeated-description-subject",
    needsAi: false,
    titleName: "10Beauty",
    descriptionName: "10Beauty"
  });
});

test("IT Juzi description inference keeps English brand before descriptive predicate", () => {
  const title = "10Beauty得2350万美元B轮融资";
  const description = "10Beauty是美国一家智能美甲服务提供商，品牌深耕美容智能硬件赛道，依托机器人技术与自动化方案。近日，10Beauty获得2350万美元B轮融资，Story Ventures投资。";
  assert.equal(inferCompanyNameFromDescription(description), "10Beauty");
  assert.equal(inferItjuziCompanyName(title, description), "10Beauty");
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: "10Beauty得2350万美元B轮",
    sourceTitle: title,
    sourceText: description
  }), {
    companyName: "10Beauty",
    rawCompanyName: "10Beauty得2350万美元B轮",
    quality: "repaired",
    reason: "repeated-description-subject",
    needsAi: false,
    titleName: "10Beauty",
    descriptionName: "10Beauty"
  });
});

test("radar company normalization keeps a clean title name when the description appends an English brand and copula", () => {
  const description = "瑞莱智慧RealAI是依托清华大学人工智能研究院设立的人工智能企业。";
  assert.equal(inferCompanyNameFromDescription(description), "瑞莱智慧RealAI是");
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: "瑞莱智慧",
    sourceTitle: "瑞莱智慧完成数亿元B轮融资",
    sourceText: description
  }), {
    companyName: "瑞莱智慧",
    rawCompanyName: "瑞莱智慧",
    quality: "clean",
    reason: "clean",
    needsAi: false,
    titleName: "瑞莱智慧",
    descriptionName: "瑞莱智慧RealAI是"
  });
});

test("IT Juzi title inference strips strategic financing suffix", () => {
  assert.equal(
    inferItjuziCompanyName("可立点科技完成战略融资，力合科创领投、江苏中科智能院跟投"),
    "可立点科技"
  );
  assert.equal(
    inferItjuziCompanyName("可立点科技完成战略轮融资"),
    "可立点科技"
  );
  assert.equal(cleanCompanyName("可立点科技完成战略"), "可立点科技");
  assert.equal(hasFinancingHeadlineNoise("可立点科技完成战略"), true);
});

test("IT Juzi title inference keeps source-provided short names", () => {
  assert.equal(
    inferItjuziCompanyName("科洛超低获得数千万人民币Pre-A轮融资"),
    "科洛超低"
  );
});

test("IT Juzi title inference trims repeat-financing verb from company name", () => {
  const description = "深度机智（Deepcybo）是由北京中关村学院和中关村人工智能研究院孵化的第一家具身智能企业。近日，深度机智再获数亿元融资，本轮融资由国寿长三角科创基金领投。";
  assert.equal(inferCompanyNameFromDescription(description), "深度机智");
  assert.equal(
    inferItjuziCompanyName("深度机智再获数亿元融资", description),
    "深度机智"
  );
});

test("IT Juzi description validates repeated company subject", () => {
  const description = "聚合聚变聚焦FRC脉冲磁约束聚变装置主机研制，并围绕模块化脉冲电源系统开展产业化拓展。近日，聚合聚变已正式完成数亿元天使轮融资，本轮投资方包括高瓴创投。";
  assert.equal(inferCompanyNameFromDescription(description), "聚合聚变");
  assert.equal(
    inferItjuziCompanyName("聚合聚变已正式完成数亿元天使轮融资", description),
    "聚合聚变"
  );
});

test("IT Juzi description validation preserves repeated short source name", () => {
  const description = "科洛超低致力于液氢、液氦、超流氦超低温成套装备国产化研发制造。近日，科洛超低获得数千万人民币Pre-A轮融资，广厦环能领投。";
  assert.equal(inferCompanyNameFromDescription(description), "科洛超低");
  assert.equal(
    inferItjuziCompanyName("科洛超低获得数千万人民币Pre-A轮融资", description),
    "科洛超低"
  );
});

test("IT Juzi description inference removes a predicate connector after a legal company suffix", () => {
  const description = "苏州八匹马超导科技有限公司是致力于将高真空、超低温、超导磁电技术产业化的高科技企业。近日，八匹马超导完成超亿元融资。";
  assert.equal(cleanCompanyName("苏州八匹马超导科技有限公司是"), "苏州八匹马超导科技有限公司");
  assert.equal(inferCompanyNameFromDescription(description), "苏州八匹马超导科技有限公司");
  assert.equal(
    inferItjuziCompanyName("八匹马超导完成A+轮超亿元融资", description),
    "苏州八匹马超导科技有限公司"
  );
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: "苏州八匹马超导科技有限公司是",
    sourceTitle: "八匹马超导完成A+轮超亿元融资",
    sourceText: description
  }), {
    companyName: "苏州八匹马超导科技有限公司",
    rawCompanyName: "苏州八匹马超导科技有限公司是",
    quality: "repaired",
    reason: "deterministic-financing-suffix-trimmed",
    needsAi: false,
    titleName: "苏州八匹马超导科技有限公司",
    descriptionName: "苏州八匹马超导科技有限公司"
  });
});

test("IT Juzi name inference keeps technical basis clauses out of company names", () => {
  const title = "第六镜科技完成了B1轮数千万元融资";
  const description = "第六镜科技以自主研发深度学习框架、高性能跨平台数学计算和图像处理技术为基础，为用户提供算法服务。近日，第六镜科技完成了B1轮数千万元融资。";
  assert.equal(cleanCompanyName("第六镜科技完成了B1轮数千万元"), "第六镜科技");
  assert.equal(inferCompanyNameFromDescription(description), "第六镜科技");
  assert.equal(inferItjuziCompanyName(title, description), "第六镜科技");
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: "第六镜科技完成了B1轮数千万元",
    sourceTitle: title,
    sourceText: description
  }), {
    companyName: "第六镜科技",
    rawCompanyName: "第六镜科技完成了B1轮数千万元",
    quality: "repaired",
    reason: "repeated-description-subject",
    needsAi: false,
    titleName: "第六镜科技",
    descriptionName: "第六镜科技"
  });
});

test("IT Juzi title inference uses repeated description subject when title has owner prefix and financing suffix", () => {
  const description = "可灵AI是快手旗下AI创意生产力平台，提供AI生成图片、视频、短片短剧等内容。近日消息，可灵AI即将完成首轮30亿美元融资。";
  assert.equal(inferCompanyNameFromDescription(description), "可灵AI");
  assert.equal(
    inferItjuziCompanyName("快手可灵AI首轮融资200亿，腾讯参投", description),
    "可灵AI"
  );
});

test("IT Juzi AI name normalization flags financing headline noise", () => {
  assert.equal(needsAiCompanyNameNormalization({
    companyName: "快手可灵AI首轮融资200亿",
    investors: "快手可灵AI首轮融资200亿、腾讯",
    sourceTitle: "快手可灵AI首轮融资200亿，腾讯参投",
    sourceText: "可灵AI是快手旗下AI创意生产力平台。近日消息，可灵AI即将完成首轮30亿美元融资。"
  }), true);
  assert.equal(needsAiCompanyNameNormalization({
    companyName: "清启动力",
    investors: "中金资本",
    sourceTitle: "清启动力完成近亿元Pre-A+轮融资",
    sourceText: "清启动力是一家燃气轮机企业。"
  }), false);
});

test("IT Juzi AI name normalization flags descriptive sentence company names", () => {
  const pollutedName = "多可机器人是工业场景的具身智能机器人";
  assert.equal(needsAiCompanyNameNormalization({
    companyName: pollutedName,
    sourceTitle: "多可机器人完成新一轮融资",
    sourceText: `${pollutedName}。近日，多可机器人完成新一轮融资。`
  }), true);
  assert.deepEqual(normalizeRadarCompanyName({
    companyName: pollutedName,
    sourceTitle: "多可机器人完成新一轮融资",
    sourceText: `${pollutedName}。`
  }), {
    companyName: pollutedName,
    rawCompanyName: pollutedName,
    quality: "needs_ai",
    reason: "company-name-looks-like-description",
    needsAi: true,
    titleName: "多可机器人",
    descriptionName: ""
  });
});

test("IT Juzi AI name normalization applies high-confidence clean name and investors", () => {
  const result = applyAiCompanyNameNormalization({
    companyName: "快手可灵AI首轮融资200亿",
    investors: "快手可灵AI首轮融资200亿、腾讯"
  }, {
    companyName: "可灵AI",
    investors: ["腾讯", "快手可灵AI首轮融资200亿"],
    confidence: 0.91,
    reason: "正文多次称融资主体为可灵AI。"
  }, { minConfidence: 0.7 });
  assert.equal(result.applied, true);
  assert.equal(result.candidate.companyName, "可灵AI");
  assert.equal(result.candidate.investors, "腾讯");
  assert.equal(result.candidate.aiNameNormalized, true);
});
