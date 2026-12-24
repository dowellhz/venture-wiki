const assert = require("node:assert/strict");
const test = require("node:test");
const { buildReportGraph } = require("../report/research-graph-builder.js");
const {
  extractCompanyTerms,
  extractMetricTerms,
  extractPendingReferences,
  extractStandardTerms,
  extractTechnologyTerms
} = require("../report/research-graph-extractor.js");

test("research graph builds report, source, topic, company, technology, standard, metric and pending reference nodes", () => {
  const entry = {
    id: "entry_hbf",
    title: "High Bandwidth Flash技术研究",
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    researchTemplate: "technical",
    companyIntro: [
      "# 摘要",
      "High Bandwidth Flash 结合 NAND、CXL 3.0 与 ONFI 5.0 等标准提升带宽。",
      "三星电子和 Yangtze Memory Technologies Co. 都在推进相关产品，市场规模约 120 亿元。",
      "# 技术定义",
      "HBF 是一种高带宽闪存架构。",
      "# 待核验参考",
      "[1] HBM-NAND: A Proposal for High Bandwidth NAND Flash Memory, IEEE MSST 2019.",
      "# 参考来源",
      "https://example.com/onfi"
    ].join("\n")
  };
  const sources = [{
    id: "src_1",
    title: "ONFI 5.0 Specification",
    publicPages: [{ url: "https://example.com/onfi", title: "ONFI 5.0", rawText: "ONFI text" }]
  }];

  const graph = buildReportGraph(entry, sources, { now: () => "2026-06-25T00:00:00.000Z" });

  assert(graph.nodes.some((node) => node.type === "report" && node.entryId === "entry_hbf"));
  assert(graph.nodes.some((node) => node.type === "source" && node.sourceId === "src_1"));
  assert(graph.nodes.some((node) => node.type === "topic" && node.label === "High Bandwidth Flash"));
  assert(graph.nodes.some((node) => node.type === "company" && /三星电子/.test(node.label)));
  assert(graph.nodes.some((node) => node.type === "technology" && node.label === "NAND"));
  assert(graph.nodes.some((node) => node.type === "standard" && node.label === "ONFI 5.0"));
  assert(graph.nodes.some((node) => node.type === "metric" && /120 亿元/.test(node.label)));
  assert(graph.nodes.some((node) => node.type === "pending_reference" && /HBM-NAND/.test(node.label)));
  assert(graph.edges.some((edge) => edge.type === "report_uses_source"));
  assert(graph.edges.some((edge) => edge.type === "report_mentions_company"));
  assert(graph.edges.some((edge) => edge.type === "report_has_metric"));
  assert.equal(graph.nodes.find((node) => node.type === "source")?.data.archiveFile, "parsed.txt");
  assert(graph.edges.every((edge) => edge.reportEntryId === "entry_hbf"));
});

test("research graph extraction keeps no-url references pending instead of sources", () => {
  const text = [
    "# 待核验参考",
    "[1] Samsung PM1743 Product Brief, Samsung Semiconductor, 2022.",
    "[2] https://example.com/verified"
  ].join("\n");
  assert.deepEqual(extractPendingReferences(text), [
    "Samsung PM1743 Product Brief, Samsung Semiconductor, 2022."
  ]);
});

test("research graph extracts common technical and standard terms", () => {
  const text = "CXL 3.0、ONFI 5.0、NVMe、NAND Flash 控制器技术和混合键合技术都是关键方向。";
  assert(extractTechnologyTerms(text).includes("NAND"));
  assert(extractTechnologyTerms(text).some((item) => item.includes("控制器技术")));
  assert(extractStandardTerms(text).includes("CXL 3.0"));
  assert(extractStandardTerms(text).includes("ONFI 5.0"));
});

test("research graph extracts company and metric terms conservatively", () => {
  const text = "英伟达公司、上海傅利叶智能科技有限公司和 Tesla Inc. 是主要玩家，2025 年市场规模约 86 亿美元，CAGR 约 18%。";
  assert(extractCompanyTerms(text).some((item) => item.includes("英伟达公司")));
  assert(extractCompanyTerms(text).some((item) => item.includes("上海傅利叶智能科技有限公司")));
  assert(extractCompanyTerms(text).some((item) => item.includes("Tesla Inc")));
  assert(extractMetricTerms(text).some((item) => /86 亿美元/.test(item)));
  assert(extractMetricTerms(text).some((item) => /18%/.test(item)));
});

test("research graph company extraction ignores placeholder and heading text", () => {
  const text = [
    "# 主要公司",
    "系统没有信息。",
    "标题：测试机器人公司。",
    "主要玩家包括英伟达公司和上海傅利叶智能科技有限公司。"
  ].join("\n");
  const companies = extractCompanyTerms(text);

  assert(companies.includes("英伟达公司"));
  assert(companies.includes("上海傅利叶智能科技有限公司"));
  assert.equal(companies.some((item) => /主要公司|无公开公司|系统没有信息|标题/.test(item)), false);
  assert.equal(companies.some((item) => item.includes("主要玩家包括")), false);
  assert.equal(companies.includes("测试机器人公司"), false);
});
