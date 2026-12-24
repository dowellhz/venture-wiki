const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCompanyIntroDataFromSections,
  mergeCompanyIntroData,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("../company/model/company-intro-schema.js");

test("company intro data renders stable ordered template", () => {
  const data = normalizeCompanyIntroData({
    basicInfo: {
      成立时间: "2016年5月",
      "官网 / 产品链接": "www.chipanalog.com",
      公司阶段: "pre-IPO轮"
    },
    oneLine: { content: "川土微是一家高端模拟芯片设计公司。[S1]" },
    financing: {
      rounds: [
        { date: "2018年3月", round: "pre-A轮", amount: "1400万元", investors: "朗玛峰、磐霖投资", valuation: "投后估值：7000万元" }
      ]
    }
  });

  const rendered = renderCompanyIntroData(data);
  assert.match(rendered, /^1\. 一句话简介\n川土微是一家高端模拟芯片设计公司/);
  assert.match(rendered, /\n\n2\. 公司基本信息\n成立时间：2016年5月/);
  assert.match(rendered, /\n\n3\. 融资与股东\n公司披露或检索到 1 轮融资记录/);
  assert.match(rendered, /最近一轮为2018年3月 pre-A轮，融资金额1400万元，投后估值7000万元/);
  assert.doesNotMatch(rendered, /\| 年份 \| 轮次 \| 投资方 \| 融资金额 \| 投后估值 \|/);
});

test("company intro data can be aggregated from generated sections", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "川土微",
    summary: "川土微成立于2016年5月，是一家高端模拟芯片设计公司。",
    sections: {
      公司简介: "川土微是一家专注高端模拟芯片研发设计与销售的芯片设计公司。",
      CEO: "陈东坡，1980年出生，浙江大学本科、硕士、博士，曾任上海交通大学副教授，现任董事长兼CEO。",
      创始团队: "早期创始团队核心成员来自美信、NXP、TI。",
      核心业务: "产品包括隔离与接口、高性能模拟、驱动与电源。",
      融资历史: "2018年3月｜pre-A轮｜金额：1400万元｜投资方：朗玛峰、磐霖投资｜投后估值：7000万元"
    }
  });

  assert.equal(data.basicInfo.公司名称, "川土微");
  assert.match(data.foundingTeam.content, /早期创始团队核心成员/);
  assert.doesNotMatch(data.foundingTeam.content, /陈东坡/);
  assert.match(data.products.content, /隔离与接口/);
  assert.equal(data.financing.rounds.length, 1);
});

test("company intro products prefer the dedicated product section over core business", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "行云智能",
    sections: {
      核心业务: "公司研发自动驾驶与机器人技术。",
      产品与服务: "产品包括双目摄像头 ADAS、智能服务机器人和货运自动驾驶整合平台。"
    }
  });

  assert.match(data.products.content, /双目摄像头 ADAS/);
  assert.match(data.products.content, /货运自动驾驶整合平台/);
  assert.doesNotMatch(data.products.content, /^公司研发自动驾驶与机器人技术。$/);
});

test("company intro market module does not absorb competitor section", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "月之暗面",
    summary: "月之暗面是一家大模型公司。",
    sections: {
      行业地位: "月之暗面是国内大模型创业公司之一。",
      竞争对手: "| 竞争对手 | 竞争领域/特点 | 来源 |\n| --- | --- | --- |\n| 智谱AI | 同为大模型公司 | [S1] |"
    }
  });

  assert.match(data.market.content, /国内大模型创业公司/);
  assert.doesNotMatch(data.market.content, /智谱AI/);
  assert.doesNotMatch(renderCompanyIntroData(data), /竞争对手/);
});

test("company intro splits duplicated product and technology modules when technology evidence exists", () => {
  const data = normalizeCompanyIntroData({
    products: { content: "核心产品包括AI视觉芯片和边缘AI推理平台，覆盖智能汽车和视觉终端。技术平台采用自研芯片架构和低功耗推理引擎，形成边缘AI性能壁垒。" },
    technology: { content: "核心产品包括AI视觉芯片和边缘AI推理平台，覆盖智能汽车和视觉终端。技术平台采用自研芯片架构和低功耗推理引擎，形成边缘AI性能壁垒。" }
  });
  const rendered = renderCompanyIntroData(data);

  assert.match(rendered, /产品与服务/);
  assert.match(rendered, /技术与能力/);
  assert.match(data.products.content, /核心产品/);
  assert.doesNotMatch(data.products.content, /技术平台/);
  assert.match(data.technology.content, /技术平台/);
});

test("company intro splits duplicated product and technology after section build or merge", () => {
  const repeated = "核心产品包括AI视觉芯片和边缘AI推理平台，覆盖智能汽车和视觉终端。核心技术采用自研芯片架构和低功耗推理引擎。";
  const fromSections = buildCompanyIntroDataFromSections({
    title: "测试公司",
    sections: {
      核心业务: repeated,
      技术与能力: repeated
    }
  });
  const merged = mergeCompanyIntroData(
    { products: { content: repeated } },
    { technology: { content: repeated } }
  );

  assert.match(fromSections.products.content, /核心产品/);
  assert.doesNotMatch(fromSections.products.content, /核心技术/);
  assert.match(fromSections.technology.content, /核心技术/);
  assert.match(merged.products.content, /核心产品/);
  assert.doesNotMatch(merged.products.content, /核心技术/);
  assert.match(merged.technology.content, /核心技术/);
});

test("company intro drops duplicated technology when there is no technology evidence", () => {
  const data = normalizeCompanyIntroData({
    products: { content: "公司提供AI视觉芯片和边缘AI推理芯片，产品覆盖智能汽车和视觉终端。" },
    technology: { content: "公司提供AI视觉芯片和边缘AI推理芯片，产品覆盖智能汽车和视觉终端。" }
  });

  assert.equal(data.technology, undefined);
});

test("company intro financial rows exclude business segment revenue", () => {
  const data = normalizeCompanyIntroData({
    progress: {
      financialRows: [
        { year: "2025年", revenue: "7.24亿元", growth: "131.85%", note: "2025年总收入7.24亿元，同比增长131.85%。" },
        { year: "2025年", revenue: "5.34亿元", note: "2025年本地化部署业务收入5.34亿元，占比73.7%。" }
      ],
      content: "2025年总收入7.24亿元，同比增长131.85%。2025年本地化部署业务收入5.34亿元，占比73.7%。"
    }
  });

  const rendered = renderCompanyIntroData(data);
  assert.match(rendered, /2025年：营收7.24亿元，增幅131.85%。/);
  assert.doesNotMatch(rendered, /\| 2025年 \| 5.34亿元 /);
  assert.match(rendered, /本地化部署业务收入5.34亿元/);
});

test("company intro parser keeps inline founding team module", () => {
  const data = normalizeCompanyIntroData(
    "1. 一句话简介：测试公司是一家企业服务公司。2. 公司基本信息：公司名称：测试公司；成立时间：2024年。3. 创始团队：创始人张三，清华大学硕士，曾任研发负责人。4. 公司定位：服务企业客户。"
  );

  assert.equal(data.basicInfo.公司名称, "测试公司");
  assert.equal(data.basicInfo.成立时间, "2024年");
  assert.match(data.foundingTeam.content, /创始人张三/);
  assert.match(data.positioning.content, /企业客户/);
});

test("company intro normalizer repairs numbered modules embedded in one-line field", () => {
  const data = normalizeCompanyIntroData({
    oneLine: {
      content: "2. 公司基本信息 公司名称：测试公司 成立时间：2024年 3. 创始团队 创始人张三，清华大学硕士。 4. 公司定位 服务企业客户。"
    }
  });

  assert.equal(data.basicInfo.公司名称, "测试公司");
  assert.equal(data.basicInfo.成立时间, "2024年");
  assert.match(data.foundingTeam.content, /张三/);
  assert.match(data.positioning.content, /企业客户/);
  assert.equal(data.oneLine, undefined);
});

test("company intro data strips mixed no-evidence prefix and keeps facts", () => {
  const data = normalizeCompanyIntroData({
    foundingTeam: {
      content: "当前来源未找到相关可确认信息，需补充材料或人工核验。 创始人张三，曾任某云厂商研发负责人。"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.match(rendered, /创始人张三/);
  assert.doesNotMatch(rendered, /当前来源未找到相关可确认信息/);
});

test("company intro data drops field-specific no-evidence placeholders", () => {
  const data = normalizeCompanyIntroData({
    foundingTeam: {
      content: "当前来源未找到与「创始团队」相关的可确认信息，需补充材料或人工核验。"
    },
    basicInfo: {
      CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"
    }
  });

  assert.equal(data.foundingTeam, undefined);
  assert.equal(data.basicInfo, undefined);
});
