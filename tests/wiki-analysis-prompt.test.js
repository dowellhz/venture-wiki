const test = require("node:test");
const assert = require("node:assert/strict");
const { buildDeepSeekSystemPrompt } = require("../ai/wiki-analysis-prompt.js");
const { buildWikiAnalysisSystemPrompt } = require("../ai/prompts/wiki-analysis-system-prompt.js");

test("wiki analysis prompt builders expose chat message shape", () => {
  const options = {
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  };
  const messages = buildWikiAnalysisSystemPrompt(options);

  assert.deepEqual(messages.map((message) => message.role), ["system"]);
  assert.equal(messages[0].content, buildDeepSeekSystemPrompt(options));
  assert.match(messages[0].content, /你是企业投研 Wiki 的资料整理器/);
});

test("DeepSeek prompt requires final layout cleanup before JSON output", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /最终排版整理/);
  assert.match(prompt, /固定编号模块分段/);
  assert.match(prompt, /不要保留 OCR 断行/);
  assert.match(prompt, /资料拼接痕迹/);
  assert.match(prompt, /不要输出 Markdown 标题/);
  assert.match(prompt, /禁止在字段正文里出现“## 投资领域”/);
  assert.match(prompt, /财务与经营数据只允许收入、利润、毛利/);
});

test("DeepSeek prompt forbids internal context labels as field content", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /字段强证据片段/);
  assert.match(prompt, /通用 RAG 正文/);
  assert.match(prompt, /不是来源事实/);
  assert.match(prompt, /禁止把这些字样/);
});

test("DeepSeek prompt requires structured company intro template without missing fields", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /固定模板/);
  assert.match(prompt, /1\. 一句话简介/);
  assert.match(prompt, /11\. 融资与股东/);
  assert.match(prompt, /没有数据的字段不要写/);
  assert.match(prompt, /整个模块也不要输出/);
  assert.match(prompt, /字段名：事实句/);
  assert.match(prompt, /500-1000 个中文字符/);
});

test("DeepSeek prompt requires one-line intro to be a company definition", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /oneLine\.content 必须是公司定义式一句话/);
  assert.match(prompt, /融资金额、轮次、投资方、IPO\/上市进展只能放入融资字段/);
  assert.match(prompt, /禁止写成新闻标题、融资事件或检索标题/);
  assert.match(prompt, /快手可灵AI首轮融资200亿/);
});

test("DeepSeek prompt includes radar low-score self checks", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /融资雷达\/互联网检索资料常见低分项自检/);
  assert.match(prompt, /sections\.公司简介 只能写 1-2 句公司介绍/);
  assert.match(prompt, /必须把姓名同步到 companyIntroData\.basicInfo\.CEO/);
});

test("DeepSeek prompt covers weak evidence, financing consistency, field placement, placeholders and conflicts", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /弱证据字段生成规则/);
  assert.match(prompt, /搜索摘要、导航页、目录页、新闻列表或待核验线索/);
  assert.match(prompt, /不要写成强断言/);
  assert.match(prompt, /融资历史一致性自检/);
  assert.match(prompt, /必须记录同一组已完成融资事件/);
  assert.match(prompt, /不能因为本轮是 B\+ 轮就遗漏 B 轮、A 轮或天使轮/);
  assert.match(prompt, /字段串栏自检/);
  assert.match(prompt, /财务与经营数据只写收入、利润、现金流、订单、客户数/);
  assert.match(prompt, /占位和冲突自检/);
  assert.match(prompt, /低可信冲突只能写入风险与问题或观点/);
});

test("DeepSeek prompt keeps non-company uploads as polished body text", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /非公司条目（行业、速递、人物、政策法规）不要按固定结构字段抽取/);
  assert.match(prompt, /只输出 sections\.正文/);
  assert.match(prompt, /做版面整理、去噪、断句、标题层级和语言润色/);
  assert.match(prompt, /不要拆成行业定义、人物简介、政策摘要等固定栏目/);
  assert.match(prompt, /内部项目仍按项目模板分栏/);
  assert.match(prompt, /不要套用公司融资、CEO、商业模式/);
});

test("DeepSeek prompt requires strict investment field and CEO structure", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "半导体与硬件", level2: ["芯片设计", "传感器"] }]
  });

  assert.match(prompt, /投资领域.*严格/);
  assert.match(prompt, /主营业务、核心产品、技术路线、客户场景或收入来源/);
  assert.match(prompt, /不得把完整投资领域目录当作答案输出/);
  assert.match(prompt, /CEO 栏目必须按基本信息组织成自然段/);
  assert.match(prompt, /姓名、年龄、教育背景、过往履历、当前职务\/职责/);
  assert.match(prompt, /不要把栏目名、条目名或“CEO：”作为正文开头/);
});

test("DeepSeek prompt tells company drafts to omit missing evidence placeholders", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "AI与智能化", level2: ["大模型"] }]
  });

  assert.match(prompt, /公司条目某栏目没有明确来源证据时，必须省略该栏目或返回空字符串/);
  assert.match(prompt, /审核门禁会把这类占位句判为待核验质量问题/);
  assert.match(prompt, /如果公司条目来源不足以判断，留空或不输出该字段/);
  assert.match(prompt, /不得进入可自动发布的正式字段/);
});

test("DeepSeek prompt requires financing history markdown table", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /融资历史必须按历史轮次输出标准 Markdown 表格/);
  assert.match(prompt, /一轮一行/);
  assert.match(prompt, /\| 时间 \| 轮次 \| 金额 \| 投资方 \| 估值 \|/);
  assert.match(prompt, /禁止输出全角竖线/);
  assert.match(prompt, /所有 Markdown 表格必须是标准格式/);
  assert.match(prompt, /融资历史完整性自检/);
  assert.match(prompt, /不要丢整轮/);
});


test("DeepSeek prompt requires document-type specific extraction", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "企业服务", level2: ["数据基础设施"] }]
  });

  assert.match(prompt, /先做资料类型识别/);
  assert.match(prompt, /招股说明书\/IPO 申报稿/);
  assert.match(prompt, /投融资 Memo\/FA 材料/);
  assert.match(prompt, /不得先写摘要再把摘要反推成栏目/);
});


test("DeepSeek prompt requires optional structured operating progress fields", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "机器人", level2: ["人形机器人"] }]
  });
  assert.match(prompt, /overall、mainBusiness、financialMetrics、marketCustomers、productTechProjects、managementTeam、issuesRisks、nextPlan/);
  assert.match(prompt, /financialMetrics=经营指标概述/);
  assert.match(prompt, /找不到证据的小节不要输出/);
  assert.match(prompt, /不要写空标题或“暂无”/);
  assert.match(prompt, /financialMetrics 必须写成自然语言句子/);
  assert.match(prompt, /经营进展\.financialMetrics 只允许自然语言概述/);
  assert.match(prompt, /完整结构化数据表只写入 sections\.财务与经营数据/);
});

test("DeepSeek prompt requires prospectus field coverage", () => {
  const prompt = buildDeepSeekSystemPrompt({
    intakeRules: { noEvidenceText: "无证据" },
    investmentFieldTaxonomy: [{ level1: "机器人", level2: ["人形机器人"] }]
  });

  assert.match(prompt, /招股说明书\/上市申报稿\/IPO 文件/);
  assert.match(prompt, /IPO\/上市事件写入本轮融资和融资历史/);
  assert.match(prompt, /发行上市安排、上市板块、发行比例、募投项目和募集资金用途可同步写入近期动态或经营进展/);
  assert.match(prompt, /前五大客户、客户集中度、前五大供应商/);
  assert.match(prompt, /收入、利润、毛利率、研发费用、研发人员、专利/);
  assert.match(prompt, /风险与问题至少覆盖 2-4 个具体风险/);
  assert.match(prompt, /有证据的栏目不得写“无证据”/);
});
