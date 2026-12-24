const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inferFinancingRoundsToSearch,
  buildFinancingRoundSupplementQueries,
  buildGeneralFinancingQueries
} = require("../radar-company/round-supplement.js");
const { needsFinancingSupplement } = require("../scripts/supplement-us-company-financing.js");

test("E round backfill searches every round through E", () => {
  assert.deepEqual(
    inferFinancingRoundsToSearch("公司已完成超10亿元E轮融资。"),
    ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮"]
  );
});

test("Series H backfill searches every round through H", () => {
  assert.deepEqual(
    inferFinancingRoundsToSearch("Anthropic raised a Series H round."),
    ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮", "F轮", "G轮", "H轮"]
  );
  const queries = buildFinancingRoundSupplementQueries("Anthropic", "Anthropic raised a Series H round.");
  assert.ok(queries.some((item) => item.query === "Anthropic Series H funding financing raised investment investors amount valuation news"));
});

test("Series J backfill searches every round through J", () => {
  assert.deepEqual(
    inferFinancingRoundsToSearch("Example AI completed Series J financing."),
    ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮", "F轮", "G轮", "H轮", "I轮", "J轮"]
  );
  const queries = buildFinancingRoundSupplementQueries("Example AI", "Example AI completed Series J financing.");
  assert.ok(queries.some((item) => item.query === "Example AI Series J funding financing raised investment investors amount valuation news"));
});

test("US financing supplement target selection includes C and late letter rounds", () => {
  assert.equal(needsFinancingSupplement({
    title: "Skild AI",
    fundingRound: "Series C",
    fundingAmount: "$1.4B",
    fundingEvents: [{ round: "Series C", amount: "$1.4B" }],
    formattedSections: {
      融资历史: {
        rounds: [{ round: "C轮", amount: "$1.4B" }]
      }
    }
  }), true);
  assert.equal(needsFinancingSupplement({
    title: "Anthropic",
    fundingRound: "Series H",
    fundingAmount: "$65B",
    fundingEvents: [{ round: "Series H", amount: "$65B" }],
    formattedSections: {
      融资历史: {
        rounds: [{ round: "H轮", amount: "$65B" }]
      }
    }
  }), true);
});

test("round supplement queries are not capped for explicit later rounds", () => {
  const queries = buildFinancingRoundSupplementQueries("云天畅想", "云天畅想完成E轮融资。");
  assert.equal(queries.length, 7);
  assert.deepEqual(queries.map((item) => item.key), [
    "天使轮补搜",
    "Pre-A轮补搜",
    "A轮补搜",
    "B轮补搜",
    "C轮补搜",
    "D轮补搜",
    "E轮补搜"
  ]);
});

test("IPO backfill searches from angel through E round", () => {
  assert.deepEqual(
    inferFinancingRoundsToSearch("公司已完成港股IPO并公开发售，融资历史仅记录IPO。"),
    ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮"]
  );
  const queries = buildFinancingRoundSupplementQueries("维昇药业", "维昇药业 2025年3月 港股IPO 上市。");
  assert.deepEqual(queries.map((item) => item.key), [
    "天使轮补搜",
    "Pre-A轮补搜",
    "A轮补搜",
    "B轮补搜",
    "C轮补搜",
    "D轮补搜",
    "E轮补搜"
  ]);
});

test("round supplement omits rounds already present, including plus rounds", () => {
  assert.deepEqual(
    inferFinancingRoundsToSearch("公司已完成A轮、A+轮和B轮融资。", {
      excludeKnownRounds: true
    }),
    ["天使轮", "Pre-A轮"]
  );
});

test("general financing supplement queries are opt-in for missing financing fields", () => {
  assert.deepEqual(buildFinancingRoundSupplementQueries("北京茵诺医药科技有限公司", "当前来源未找到相关可确认信息。"), []);
  const queries = buildFinancingRoundSupplementQueries("北京茵诺医药科技有限公司", "当前来源未找到相关可确认信息。", {
    includeGeneralQueries: true
  });
  assert.deepEqual(queries.map((item) => item.query), [
    "北京茵诺医药科技有限公司 融资 融资历史 获投 投资方 金额 估值",
    "北京茵诺医药科技有限公司 历史融资 股东 投资机构 轮次 新闻",
    "北京茵诺医药科技有限公司 获投 融资 轮次 新闻 公告"
  ]);
});

test("general financing queries can be capped", () => {
  assert.deepEqual(
    buildGeneralFinancingQueries("Aether AI", { maxGeneralQueries: 2 }).map((item) => item.query),
    [
      "Aether AI funding financing raised investment investors amount valuation",
      "Aether AI financing history funding rounds venture capital shareholders"
    ]
  );
});

test("round supplement keeps canonical English company name", () => {
  const queries = buildFinancingRoundSupplementQueries(
    "Anthropic",
    "Introducing The Anthropic Institute We are launching a think tank. Anthropic plans an IPO.",
    { includeGeneralQueries: true, searchCompanyName: "Anthropic" }
  );
  assert.ok(queries.length > 0);
  assert.ok(queries.every((item) => item.query.startsWith("Anthropic ")));
  assert.equal(queries.some((item) => item.query.includes("Anthropic Institute We")), false);
});
