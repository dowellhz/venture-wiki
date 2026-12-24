const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildUsCompanyAiSystemPrompt,
  buildUsCompanyAiMaterial,
  buildExternalProfileRefreshQueries
} = require("../scripts/rebuild-us-company-profiles.js");
const { cleanUsCompanySectionBody } = require("../us-company/profile-postprocessor.js");
const { classifyUsCompanySource } = require("../us-company/source-classifier.js");

test("US profile rebuild external refresh queries exclude official website", () => {
  const queries = buildExternalProfileRefreshQueries({
    title: "Anthropic",
    website: "https://www.anthropic.com"
  });
  assert.ok(queries.length >= 6);
  assert.ok(queries.every((item) => item.query.includes('"Anthropic"')));
  assert.ok(queries.some((item) => item.query.split(/\s+/).some(term => term === "-anthropic.com")));
  assert.ok(queries.some((item) => item.query.includes("competitors")));
});

test("US profile source classifier blocks noisy AI share pages", () => {
  const classification = classifyUsCompanySource({
    url: "https://grok.com/share/example",
    title: "Shared conversation",
    rawText: "Anthropic funding notes"
  });
  assert.equal(classification.blocked, true);
  assert.equal(classification.sourceType, "search_noise");
});

test("US profile source classifier does not treat CB Insights pages as official strong sources", () => {
  assert.deepEqual(classifyUsCompanySource({
    url: "https://www.cbinsights.com/company/tripo-ai/people",
    title: "Tripo AI CEO, Founder, Key Executive Team",
    rawText: "Tripo AI's competitors include Hypothetic, a company based in Indio, California."
  }), {
    sourceType: "database_reference",
    sourceStrength: "weak",
    blocked: false
  });
});

test("US profile source classifier does not promote generic analysis pages to strong press releases", () => {
  assert.deepEqual(classifyUsCompanySource({
    url: "https://businessmodelanalyst.com/anthropic-65-billion-raise-965-billion-valuation-ipo/",
    title: "Anthropic Raises $65B at $965B Valuation Ahead of IPO",
    rawText: "Anthropic raised $65B in Series H funding."
  }), {
    sourceType: "external_article",
    sourceStrength: "medium",
    blocked: false
  });
  assert.deepEqual(classifyUsCompanySource({
    url: "https://creativestrategies.com/research/anthropic-and-the-intelligence-utility-thesis/",
    title: "Anthropic and the Intelligence Utility Thesis",
    rawText: "Anthropic funding and enterprise adoption analysis."
  }), {
    sourceType: "external_article",
    sourceStrength: "medium",
    blocked: false
  });
  assert.deepEqual(classifyUsCompanySource({
    url: "https://qia.qa/en/Newsroom/Pages/QIA-Increases-Investment-in-Anthropic-Through-$65-Billion-Series-H-Financing.aspx",
    title: "QIA Increases Investment in Anthropic",
    rawText: "QIA announces investment in Anthropic."
  }), {
    sourceType: "press_release",
    sourceStrength: "strong",
    blocked: false
  });
});

test("US profile rebuild model material prioritizes strong sources before medium external articles", () => {
  const material = buildUsCompanyAiMaterial({
    title: "Anthropic",
    sourceMaterials: [{
      sourceTitle: "External analysis",
      sourceUrl: "https://businessmodelanalyst.com/anthropic-65-billion-raise-965-billion-valuation-ipo/",
      sourceType: "press_release",
      sourceStrength: "strong",
      text: "Medium external article about Anthropic funding."
    }, {
      sourceTitle: "Anthropic press release",
      sourceUrl: "https://www.anthropic.com/news/series-h",
      sourceType: "press_release",
      sourceStrength: "strong",
      text: "Strong press release about Anthropic funding."
    }]
  }, [], []);

  assert.ok(material.text.indexOf("Strong press release") < material.text.indexOf("Medium external article"));
});

test("US profile rebuild prompt carries low-quality safeguards", () => {
  const systemPrompt = buildUsCompanyAiSystemPrompt();
  assert.match(systemPrompt, /一句话简介/);
  assert.match(systemPrompt, /融资事实只放|融资金额、轮次/);
  assert.match(systemPrompt, /公司名不是新闻标题/);

  const material = buildUsCompanyAiMaterial({
    title: "Acme AI",
    oneLinerZh: "Acme AI 完成 1200 万美元种子轮融资。",
    fundingAmount: "$12M",
    fundingRound: "seed"
  }, [], []);
  assert.match(material.generationInstructions, /这家公司做什么/);
  assert.match(material.generationInstructions, /字段归位/);
  assert.match(material.generationInstructions, /\[S#\]/);
});

test("US profile postprocessor removes placeholder and misplaced financing sections", () => {
  assert.equal(cleanUsCompanySectionBody("公司简介", "Acme AI 完成 1200 万美元种子轮融资，由 Example Ventures 领投。"), "");
  assert.equal(cleanUsCompanySectionBody("财务与经营数据", "本轮融资金额为 1200 万美元，投资方包括 Example Ventures。"), "");
  assert.equal(cleanUsCompanySectionBody("公司简介", "Acme AI 是一家为企业提供 AI 工作流软件的平台公司。"), "Acme AI 是一家为企业提供 AI 工作流软件的平台公司。");
  assert.equal(cleanUsCompanySectionBody("风险与问题", "当前来源未找到相关可确认信息，需补充材料或人工核验。"), "");
});
