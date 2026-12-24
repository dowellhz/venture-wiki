const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCanonicalCompanyIntro
} = require("../company/model/company-intro-builder.js");

test("canonical company intro lets sections override stale intro data by default", () => {
  const result = buildCanonicalCompanyIntro({
    title: "测试公司",
    summary: "测试公司是一家企业服务公司。",
    companyIntroData: {
      products: { content: "旧产品描述。" },
      market: { content: "旧市场描述。" }
    },
    sections: {
      核心业务: "新核心产品覆盖数据平台。",
      行业地位: "新行业地位为细分赛道领先。"
    }
  });

  assert.match(result.companyIntro, /新核心产品覆盖数据平台/);
  assert.match(result.companyIntro, /新行业地位为细分赛道领先/);
  assert.doesNotMatch(result.companyIntro, /旧产品描述|旧市场描述/);
});

test("canonical company intro keeps AI founding team above section fallback", () => {
  const result = buildCanonicalCompanyIntro({
    title: "德比软件",
    companyIntroData: {
      foundingTeam: {
        content: "张焕杰（联合创始人兼CEO）。资料中未提及其他联合创始人。"
      }
    },
    sections: {
      CEO: "张焕杰，德比软件CEO，曾任多家公司高管。",
      创始团队: "所属行业：旅游科技 公司阶段：D轮 CEO：张焕杰 总部地址：上海市浦东新区 3. 创始团队"
    }
  });

  assert.equal(result.companyIntroData.foundingTeam.content, "张焕杰（联合创始人兼CEO）。资料中未提及其他联合创始人。");
  assert.doesNotMatch(result.companyIntroData.foundingTeam.content, /所属行业|总部地址|3\. 创始团队/);
});

test("canonical company intro can prefer rebuilt intro over stale sections", () => {
  const result = buildCanonicalCompanyIntro({
    title: "驭驯网络",
    summary: "驭驯网络聚焦智算集群网络基础设施。",
    companyIntro: "驭驯网络是一家聚焦大规模智算集群网络基础设施的科技公司。",
    sections: {
      公司简介: "脏简介"
    },
    preferSections: false
  });

  assert.match(result.companyIntro, /智算集群网络基础设施/);
  assert.doesNotMatch(result.companyIntro, /脏简介/);
});

test("canonical company intro rebuilds radar header snippet from business section", () => {
  const result = buildCanonicalCompanyIntro({
    title: "迈捷生命",
    summary: "公司名称：迈捷生命 融资日期： 融资轮次：B轮 融资金额：数千万人民币 投资方：深产投、金雨茂物投资 所属行业：再生修复材料产品研发商 新闻迈捷生命是一家再生修复材料产品研发商，是专注于骨科、运动医学、口腔、医美等多领域，天然...",
    companyIntroData: {
      oneLine: {
        content: "公司名称：迈捷生命 融资日期： 融资轮次：B轮 融资金额：数千万人民币 投资方：深产投、金雨茂物投资 所属行业：再生修复材料产品研发商 新闻迈捷生命是一家再生修复材料产品研发商，是专注于骨科、运动医学、口腔、医美等多领域，天然..."
      }
    },
    sections: {
      核心业务: "迈捷生命是一家再生修复材料产品研发商，专注于骨科、运动医学、口腔和医美等领域的生物材料研发。"
    }
  });

  assert.match(result.companyIntroData.oneLine.content, /再生修复材料产品研发商/);
  assert.doesNotMatch(result.companyIntroData.oneLine.content, /融资日期|天然\.\.\./);
});

test("canonical company intro removes entity profile chrome from the one-line field", () => {
  const clean = "菲欧科技是一家研发和生产各类压力传感器的高新技术制造公司。";
  const result = buildCanonicalCompanyIntro({
    title: "菲欧科技",
    summary: clean,
    companyIntroData: {
      oneLine: {
        content: "高管 执行董事 李金成 监事 历史股东 融资次数 1 专利数量 3 公司简介 无锡菲欧科技有限公司是一家压力传感器研发制造公司。"
      },
      positioning: { content: clean }
    },
    sections: { 公司定位: clean }
  });

  assert.equal(result.companyIntroData.oneLine.content, clean);
  assert.doesNotMatch(result.companyIntro, /历史股东|融资次数|专利数量/);
});
