const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractMoneyMentions,
  sanitizeFundingProgressText
} = require("../us-company/profile-funding-progress-sanitizer.js");
const { buildUsCompanyProfile } = require("../us-company/profile-builder.js");

test("US funding progress sanitizer detects equivalent Chinese and English amount forms", () => {
  const mentions = extractMoneyMentions("$6.6M in funding; 660万美元；34 billion won；340亿韩元");
  assert(mentions.some((item) => item.key === "usd:6600000"));
  assert(mentions.some((item) => item.key === "krw:34000000000"));
});

test("US funding progress sanitizer does not merge separately sourced financing amounts as conversions", () => {
  const observedAmounts = new Set(["usd:6600000", "krw:34000000000"]);
  const text = "2026年7月，LinqAlpha完成340亿韩元（约660万美元）融资，用于推进AI投资研究平台。";

  const sanitized = sanitizeFundingProgressText(text, observedAmounts);

  assert.doesNotMatch(sanitized, /约660万美元/);
  assert.match(sanitized, /另有来源披露660万美元，口径需核验/);
});

test("US company profile sanitizes LinqAlpha-style funding amount merges in progress fields", () => {
  const profile = buildUsCompanyProfile({
    id: "linqalpha",
    title: "LinqAlpha",
    oneLinerZh: "LinqAlpha 为对冲基金和资产管理公司提供人工智能驱动的投资研究平台。",
    fundingDate: "2026-07-02",
    fundingAmount: "34 billion won",
    investors: "global funds and Korea brokers",
    sections: {
      经营进展: "LinqAlpha成立于2022年。2026年7月，LinqAlpha完成340亿韩元（约660万美元）融资。"
    },
    companyIntroData: {
      progress: {
        overall: "公司目前处于早期商业化阶段，2026年7月完成340亿韩元（约660万美元）融资。"
      }
    }
  }, {
    sources: [
      {
        id: "official",
        title: "LinqAlpha About Us",
        url: "https://linqalpha.com/about-us",
        rawText: "Founded in 2022, LinqAlpha transforms fundamental investing with AI. Backed by $6.6M in funding."
      },
      {
        id: "news",
        title: "LinqAlpha secures 34 billion won as global funds and Korea brokers back AI",
        url: "https://example.com/linqalpha-funding",
        rawText: "LinqAlpha secures 34 billion won as global funds and Korea brokers back AI."
      }
    ]
  });

  assert.doesNotMatch(profile.sections.经营进展, /约660万美元/);
  assert.match(profile.sections.经营进展, /口径需核验/);
  assert.doesNotMatch(profile.companyIntroData.progress.overall, /约660万美元/);
  assert.match(profile.companyIntroData.progress.overall, /口径需核验/);
  assert.doesNotMatch(profile.companyIntro, /约660万美元/);
});

test("US company profile strips financing template block from lead intro without ownership evidence", () => {
  const profile = buildUsCompanyProfile({
    id: "linqalpha",
    title: "LinqAlpha",
    oneLinerZh: "LinqAlpha 为对冲基金和资产管理公司提供人工智能驱动的投资研究平台。",
    fundingDate: "2026-07-02",
    fundingAmount: "34 billion won",
    investors: "global funds and Korea brokers",
    companyIntroData: {
      progress: {
        overall: "2026年7月2日，LinqAlpha获得全球基金和韩国券商支持的340亿韩元融资。"
      }
    }
  });

  assert.match(profile.companyIntro, /经营进展/);
  assert.doesNotMatch(profile.companyIntro, /融资与股东|融资信息/);
  assert.doesNotMatch(profile.companyIntro, /时间：2026-07-02；金额：34 billion won/);
  assert.match(profile.sections["本轮融资"], /34 billion won|340亿韩元/);
});
