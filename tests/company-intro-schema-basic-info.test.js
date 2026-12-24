const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCanonicalCompanyIntro
} = require("../company/model/company-intro-builder.js");
const {
  buildCompanyIntroDataFromSections,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("../company/model/company-intro-schema.js");

test("canonical company intro keeps AI basic info above section regex fallback", () => {
  const result = buildCanonicalCompanyIntro({
    title: "德比软件",
    summary: "德比软件是国际连锁酒店集团的数据直连服务商。",
    companyIntroData: {
      basicInfo: {
        公司名称: "德比软件",
        成立时间: "2002年",
        CEO: "张焕杰",
        总部地址: "上海市浦东新区",
        所属行业: "旅游科技",
        公司阶段: "D轮",
        "官网 / 产品链接": "http://www.derbysoft.com"
      }
    },
    sections: {
      公司简介: "德比软件是国际连锁酒店集团的数据直连服务商。",
      创始团队: "张焕杰（联合创始人兼CEO）。 资料中未提及其他联合创始人。",
      投资领域: "所属行业：旅游科技 公司阶段：D轮 CEO：张焕杰 总部地址：上海市浦东新区 3. 创始团队",
      融资历史: "2016年01月｜D轮｜金额：数百万美元｜投资方：示例创投"
    }
  });

  assert.equal(result.companyIntroData.basicInfo.所属行业, "旅游科技");
  assert.equal(result.companyIntroData.basicInfo.公司阶段, "D轮");
  assert.equal(result.companyIntroData.basicInfo.总部地址, "上海市浦东新区");
  assert.doesNotMatch(result.companyIntroData.basicInfo.所属行业, /公司阶段|创始团队/);
  assert.doesNotMatch(result.companyIntro, /所属行业：旅游科技 公司阶段/);
});

test("company intro basic info requires explicit industry and stage labels", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "新智具身",
    summary: "新智具身是一家具身智能模型公司。",
    sections: {
      公司简介: "新智具身专注于物理世界模型和灵巧操作技术研发。",
      融资历史: "2025年5月｜A轮｜金额：数千万元｜投资方：测试资本"
    }
  });

  assert.equal(data.basicInfo.所属行业, undefined);
  assert.equal(data.basicInfo.公司阶段, undefined);
  assert.equal(data.financing.rounds.length, 1);
});

test("company intro basic info keeps financing rounds out of clinical progress", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "Draig",
      公司阶段: "临床阶段"
    }
  });
  const funded = normalizeCompanyIntroData({ basicInfo: { 公司阶段: "Series B" } });

  assert.equal(data.basicInfo.公司阶段, undefined);
  assert.equal(funded.basicInfo.公司阶段, "B轮");
});

test("company intro basic info keeps Pre-Seed stable across repeated normalization", () => {
  const fromRaw = normalizeCompanyIntroData({ basicInfo: { 公司阶段: "pre-seed" } });
  const fromCanonical = normalizeCompanyIntroData({ basicInfo: { 公司阶段: "Pre-Seed轮" } });
  const normalizedAgain = normalizeCompanyIntroData(fromCanonical);
  const laterRound = normalizeCompanyIntroData({ basicInfo: { 公司阶段: "已获D轮融资" } });

  assert.equal(fromRaw.basicInfo.公司阶段, "Pre-Seed轮");
  assert.equal(fromCanonical.basicInfo.公司阶段, "Pre-Seed轮");
  assert.equal(normalizedAgain.basicInfo.公司阶段, "Pre-Seed轮");
  assert.equal(laterRound.basicInfo.公司阶段, "D轮");
});

test("canonical company intro derives company stage from the latest financing round", () => {
  const result = buildCanonicalCompanyIntro({
    title: "Draig",
    summary: "Draig是一家临床阶段生物制药公司。",
    companyIntroData: {
      basicInfo: { 公司名称: "Draig", 公司阶段: "临床阶段" },
      financing: {
        rounds: [
          { date: "2025年6月", round: "Series A", amount: "1.4亿美元" },
          { date: "2026年7月", round: "Series B", amount: "6500万美元" },
          { date: "2024年", round: "种子轮", investors: "SV Health Investors、ICG" }
        ]
      }
    },
    sections: { 公司简介: "Draig是一家临床阶段生物制药公司。" }
  });

  assert.equal(result.companyIntroData.basicInfo.公司阶段, "B轮");
  assert.match(result.companyIntro, /公司阶段：B轮/);
});

test("canonical company intro preserves numbered sub-rounds when deriving company stage", () => {
  const result = buildCanonicalCompanyIntro({
    title: "极佳视界",
    summary: "极佳视界是一家空间智能公司。",
    companyIntroData: {
      basicInfo: { 公司名称: "极佳视界", 公司阶段: "Pre-B轮" },
      financing: {
        rounds: [
          { date: "2026年3月", round: "Pre-B轮", amount: "近10亿元" },
          { date: "2026年4月", round: "B1轮", amount: "近15亿元" },
          { date: "2026年6月", round: "B2轮", amount: "10亿元" }
        ]
      }
    },
    sections: { 公司简介: "极佳视界是一家空间智能公司。" }
  });

  assert.equal(result.companyIntroData.basicInfo.公司阶段, "B2轮");
  assert.match(result.companyIntro, /公司阶段：B2轮/);
});

test("company intro basic info rejects missing industry mixed with news prose", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "中耀国际贸易(山东)有限公司",
      所属行业: "未披露 新闻中耀国际是一个全..."
    },
    oneLine: {
      content: "中耀国际是一个全场景融合消费服务平台。"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.equal(data.basicInfo.公司名称, "中耀国际贸易(山东)有限公司");
  assert.equal(data.basicInfo.所属行业, undefined);
  assert.doesNotMatch(rendered, /未披露 新闻/);
});

test("company intro basic info does not derive CEO from section prose", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "测试公司",
    summary: "测试公司是一家企业服务公司。",
    sections: {
      CEO: "张三，1980年出生，清华大学硕士，曾任研发负责人，现任董事长兼CEO。",
      创始团队: "张三为创始人。"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.equal(data.basicInfo.CEO, undefined);
  assert.doesNotMatch(rendered, /CEO：张三/);
  assert.match(rendered, /\d\. 创始团队\n张三为创始人/);
  assert.doesNotMatch(rendered, /1980年出生/);
});

test("company intro basic info does not infer compact CEO name from CEO section", () => {
  const compact = buildCompanyIntroDataFromSections({
    title: "新智具身",
    summary: "新智具身是一家具身智能模型公司。",
    sections: {
      CEO: "CEO赵世豪本硕毕业于复旦大学，博士就读于香港大学，曾作为核心研究员在微软全球研究院、阿里通义实验室深耕前沿模型研发。"
    }
  });
  const leading = buildCompanyIntroDataFromSections({
    title: "新智具身",
    summary: "新智具身是一家具身智能模型公司。",
    sections: {
      CEO: "赵世豪，新智具身CEO，本硕毕业于复旦大学，博士就读于香港大学。"
    }
  });

  assert.equal(compact.basicInfo.CEO, undefined);
  assert.equal(leading.basicInfo.CEO, undefined);
  assert.equal(compact.foundingTeam, undefined);
  assert.equal(leading.foundingTeam, undefined);
});

test("company intro basic info strips academic title suffix from CEO name", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "诺亦腾机器人",
      CEO: "戴若犁博士"
    }
  });

  assert.equal(data.basicInfo.CEO, "戴若犁");
});

test("company intro basic info strips trailing verb from CEO name", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "具微科技",
      CEO: "王子煊为"
    }
  });

  assert.equal(data.basicInfo.CEO, "王子煊");
});

test("company intro basic info keeps model-provided CEO name", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "潞晨科技",
      CEO: "尤洋"
    },
    foundingTeam: {
      content: "尤洋是潞晨科技的创始人兼CEO。2021年7月，尤洋创立潞晨科技并担任CEO。"
    }
  });

  assert.equal(data.basicInfo.CEO, "尤洋");
});

test("company intro basic info extracts CEO from explicit company sentence", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "潞晨科技",
      CEO: "尤洋是潞晨科技的创始人兼CEO。2021年7月，尤洋创立潞晨科技并担任CEO。"
    },
    foundingTeam: {
      content: "尤洋是潞晨科技的创始人兼CEO。2021年7月，尤洋创立潞晨科技并担任CEO。"
    }
  });

  assert.equal(data.basicInfo.CEO, "尤洋");
});

test("company intro basic info extracts CEO before company name without swallowing company text", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "赛那德",
      CEO: "李华是赛那德的创始人兼CEO。"
    },
    foundingTeam: {
      content: "李华是赛那德的创始人兼CEO。 王义山担任CTO。"
    }
  });

  assert.equal(data.basicInfo.CEO, "李华");
});

test("company intro basic info extracts CEO with company short alias", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      公司名称: "咖爷科技（苏州）有限公司",
      CEO: "吴鹏是咖爷科技的创始人兼CEO。"
    },
    foundingTeam: {
      content: "吴鹏是咖爷科技的创始人兼CEO。"
    }
  });

  assert.equal(data.basicInfo.CEO, "吴鹏");
});

test("company intro basic info leaves CEO empty when model did not provide exact field", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "宇树科技",
    sections: {
      CEO: "王兴兴，1990年出生，上海大学硕士，现任董事长。"
    }
  });

  assert.equal(data.basicInfo.CEO, undefined);
  assert.equal(data.foundingTeam, undefined);
});

test("company intro never treats an explicit CEO as a founder without founder evidence", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "源品生物",
    sections: {
      CEO: "胡波，源品生物首席执行官。",
      创始团队: ""
    }
  });

  assert.equal(data.basicInfo.CEO, undefined);
  assert.equal(data.foundingTeam, undefined);
});
