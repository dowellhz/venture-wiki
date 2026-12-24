const assert = require("node:assert/strict");
const test = require("node:test");

const { formatCompanyFullInfo } = require("../company/model/company-profile-formatter.js");

test("company profile formatter renders stable company profile", () => {
  const text = formatCompanyFullInfo({
    title: "星辰天合",
    type: "公司",
    status: "草稿",
    companyAliases: "XSKY\n星辰天合科技",
    summary: "企业级软件定义存储公司。",
    companyIntro: "星辰天合专注于软件定义存储。",
    sections: {
      观点: "长期关注国产存储基础设施。",
      核心业务: "提供分布式存储产品。",
      公司简介: "这段会被公司介绍替代。"
    },
    sourceIds: ["source_1", "source_2"]
  }, { includeSourceCount: true });

  assert.equal(text, [
    "【星辰天合】（草稿）",
    "",
    "别名：XSKY、星辰天合科技",
    "",
    "摘要",
    "企业级软件定义存储公司。",
    "",
    "公司介绍",
    "星辰天合专注于软件定义存储。",
    "",
    "核心业务",
    "提供分布式存储产品。",
    "",
    "观点",
    "长期关注国产存储基础设施。",
    "",
    "引用来源：2 个"
  ].join("\n"));
});
