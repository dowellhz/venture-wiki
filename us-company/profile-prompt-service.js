"use strict";

const { normalizeCompanyFieldGroupResult } = require("../shared-ai/company-field-group-result.js");
const {
  CURRENT_FINANCING_EVIDENCE_KEYWORDS,
  FINANCING_HISTORY_EVIDENCE_KEYWORDS
} = require("../shared-company/company-financing-constants.js");
const {
  companySectionResponsibility
} = require("../shared/company-section-responsibility.js");
const {
  buildStartupResearchFieldInstruction,
  buildStartupResearchPlanningInstruction
} = require("../shared-company/research/startup-research-methodology.js");

const US_COMPANY_TRACE_SECTION_KEYS = [
  "公司简介",
  "投资领域",
  "CEO",
  "创始团队",
  "核心业务",
  "商业模式",
  "本轮融资",
  "融资历史",
  "财务与经营数据",
  "风险与问题",
  "观点",
  "公司定位",
  "产品与服务",
  "经营进展",
  "竞争格局与差异化",
  "技术与产品壁垒"
];

const US_INVESTMENT_ANALYSIS_EVIDENCE_KEYWORDS = Object.freeze({
  技术与产品壁垒: ["technology", "technical", "patent", "proprietary", "benchmark", "performance", "certification", "switching cost", "network effect", "技术", "专利", "专有数据", "性能", "认证", "壁垒"],
  竞争格局与差异化: ["competitor", "competition", "alternative", "versus", "market share", "differentiation", "competitive landscape", "竞争", "竞品", "替代方案", "差异化", "市场份额"]
});

function progressiveCompanyFields({ targetSections = [] } = {}) {
  const fields = [
    { kind: "summary", name: "摘要", instruction: "用 1 句话写公司百科摘要，优先概括公司定位、核心业务、目标客户/场景和行业地位。融资只可作为阶段标签简短提及，不得以“获融资/完成融资/宣布融资”等新闻标题开头。100 字以内。" },
    { kind: "section", name: "公司简介", instruction: companySectionResponsibility("公司简介") },
    { kind: "section", name: "公司定位", instruction: `${companySectionResponsibility("公司定位")} 必须把英文资料中的 business positioning 翻译成自然中文；融资新闻标题、融资金额、投资方或占位文本不得作为公司定位。` },
    { kind: "section", name: "投资领域", instruction: "判断一级/二级投资领域；只列有证据的领域，不输出分类大全。" },
    { kind: "section", name: "CEO", instruction: "提取 CEO/负责人姓名、职位和关键背景；不要把 CTO/COO 误当 CEO。" },
    { kind: "section", name: "创始团队", instruction: "提取创始人、联合创始人、核心团队成员及背景。" },
    { kind: "section", name: "核心业务", instruction: companySectionResponsibility("核心业务") },
    { kind: "section", name: "产品与服务", instruction: `${companySectionResponsibility("产品与服务")} 多项产品使用真实编号列表逐项输出。` },
    { kind: "section", name: "商业模式", instruction: companySectionResponsibility("商业模式") },
    {
      kind: "section",
      name: "本轮融资",
      instruction: "提取最近一轮已完成融资时间、轮次、金额、投资方、资金用途、估值；只写本轮融资。时间必须输出绝对日期或月份，例如 2026年6月25日、2026年6月；禁止输出“今日、今天、昨日、近日、近期、本周、本月”等相对日期，无法确定绝对时间时写未披露或留空。IPO、上市申请、递表、发行安排、募投项目不是融资轮次，必须写入近期动态或经营进展，不得写入本轮融资。必须用标准 Markdown 表格，表头固定为：时间、轮次、金额、投资方、估值、资金用途。第二行必须是 Markdown 分隔行：| --- | --- | --- | --- | --- | --- |。禁止单行伪表格。",
      evidenceKeywords: CURRENT_FINANCING_EVIDENCE_KEYWORDS
    },
    {
      kind: "section",
      name: "融资历史",
      instruction: "按时间顺序列历史融资；时间必须输出绝对日期或月份，例如 2026年6月25日、2026年6月；禁止输出“今日、今天、昨日、近日、近期、本周、本月”等相对日期，无法确定绝对时间时写未披露或留空。必须用标准 Markdown 表格，表头固定为：时间、轮次、金额、投资方、估值。第二行必须是 Markdown 分隔行：| --- | --- | --- | --- | --- |。不要把用途写进投资方，不要用全角竖线伪表格，不要输出单行伪表格。",
      evidenceKeywords: FINANCING_HISTORY_EVIDENCE_KEYWORDS
    },
    {
      kind: "section",
      name: "财务与经营数据",
      instruction: "提取收入、营收、总收入、收益、利润、ARR、客户数、订单、毛利、毛利率、成本、研发开支、现金流等经营和财务数据。必须区分实际确认收入、目标/预测收入、合同额/订单额和经营指标；目标营收、预计收入、冲刺目标、估算收入不得混入实际收入表，应单独标注为目标/预测或放入备注。若来源包含收入/营收/总收入/收益数据，必须优先输出收入表，不得只输出客户数或现金流。适合表格的必须用标准 Markdown 表格，表头和分隔行分行输出，例如：| 指标 | 2023年 | 2024年 |\\n| --- | --- | --- |。如果有多张表，必须按“纯文本表格标题 + 空行 + 独立 Markdown 表格”的形式分别输出；标题、说明、注释不得放进表格单元格。禁止全角竖线和单行伪表格。",
      evidenceKeywords: ["收入", "营收", "收益", "总收入", "ARR", "年度经常性收入", "利润", "净利润", "毛利", "毛利率", "研发开支", "现金流", "客户数", "订单", "合同额", "GMV", "EBITDA"]
    },
    { kind: "section", name: "行业地位", instruction: "提取排名、领先性、奖项、技术壁垒、行业位置等有证据表述。" },
    { kind: "section", name: "竞争对手", instruction: "只提取来源中明确点名的竞争对手、竞品、替代方案或直接描述的竞争格局；不要把“竞争力”“核心竞争力”“差异化竞争力”“成为领军企业”等优势表述写入本字段；没有明确竞品证据时返回空字符串。" },
    { kind: "section", name: "近期动态", instruction: companySectionResponsibility("近期动态") },
    {
      kind: "section",
      name: "风险与问题",
      instruction: "只提取企业自身的业务、市场、竞争、产品、技术、合规、融资、经营、商业化、客户集中度、平台依赖、供应链、诉讼或监管风险。外部媒体、监管/诉讼材料、客户/合作方材料中出现 risk、challenge、lawsuit、litigation、regulatory、contract dispute、supply-chain risk、competition、cash burn、customer concentration、dependency、monetization 等真实企业风险信号时，必须优先写入本字段。输出要归纳成 2-4 个风险点，说明风险类型、触发事实和可能影响；不要复述整段新闻经过。政治评价、竞品用户反弹、竞品人员变动等如果不能直接说明本公司风险，不得写入。候选抽取错误、来源不足、官网缺失、地域未核验、资料不完整等资料质量问题不得写入本字段，应写入「US雷达核验问题」或「资料核验问题」。没有明确企业风险证据时返回空字符串。",
      evidenceKeywords: ["risk", "risks", "Risk", "Risks", "challenge", "challenges", "challenging", "concern", "concerns", "uncertain", "uncertainty", "lawsuit", "litigation", "regulatory", "regulator", "contract dispute", "supply-chain risk", "supply chain risk", "competition", "competitive pressure", "cash burn", "runway", "revenue concentration", "customer concentration", "dependency", "platform dependency", "supply chain", "business model", "monetization", "风险", "挑战", "不确定", "诉讼", "监管", "竞争", "现金消耗", "客户集中", "依赖", "供应链", "商业化"]
    },
    {
      kind: "section",
      name: "观点",
      instruction: "提取资料中的判断、观点、投资关注点和内部分析；如果判断内容同时包含企业自身风险、挑战、不确定性、诉讼、监管、竞争压力或商业化问题，应先写入「风险与问题」，本字段只保留评价、战略解读或投资逻辑。没有则为空。",
      evidenceKeywords: ["analyst", "analysis", "thesis", "believe", "believes", "view", "views", "estimate", "estimates", "strategy", "strategic", "moat", "advantage", "outlook", "takeaway", "认为", "观点", "判断", "分析", "投资逻辑", "战略", "优势", "壁垒", "展望"]
    },
    {
      kind: "section",
      name: "经营进展",
      instruction: `${companySectionResponsibility("经营进展")} 按时间倒序写 2-6 条自然语言里程碑；没有时间或状态变化证据时返回空字符串。量化财务指标只放「财务与经营数据」。禁止 Markdown 表格和竖线管道格式。不同来源披露不同币种或口径的融资金额时，除非来源明确给出换算关系，不得写成“A（约B）”。`,
      evidenceKeywords: ["launched", "released", "launch", "release", "rollout", "customer", "customers", "enterprise", "adoption", "growth", "partnership", "partner", "deployed", "deployment", "available", "platform", "product", "Claude", "API", "AWS", "Google Cloud", "Azure", "发布", "上线", "推出", "客户", "企业客户", "采用", "增长", "合作", "平台", "产品", "进展"]
    },
    {
      kind: "section",
      name: "竞争格局与差异化",
      instruction: `${companySectionResponsibility("竞争格局与差异化")} ${buildStartupResearchFieldInstruction("竞争格局与差异化")} ${buildStartupResearchPlanningInstruction()}`,
      evidenceKeywords: US_INVESTMENT_ANALYSIS_EVIDENCE_KEYWORDS.竞争格局与差异化
    },
    {
      kind: "section",
      name: "技术与产品壁垒",
      instruction: `${companySectionResponsibility("技术与产品壁垒")} ${buildStartupResearchFieldInstruction("技术与产品壁垒")} ${buildStartupResearchPlanningInstruction()}`,
      evidenceKeywords: US_INVESTMENT_ANALYSIS_EVIDENCE_KEYWORDS.技术与产品壁垒
    }
  ];
  const targets = new Set(normalizeTargetSections(targetSections));
  return targets.size ? fields.filter((field) => targets.has(field.name)) : fields;
}

function buildCompanyFieldGroups(fields) {
  const byName = new Map(fields.map((field) => [field.name, field]));
  return [
    { name: "概览与定位", names: ["摘要", "公司简介", "公司定位", "投资领域"] },
    { name: "团队与业务", names: ["CEO", "创始团队", "核心业务", "产品与服务", "商业模式"] },
    { name: "本轮融资", names: ["本轮融资"] },
    { name: "融资历史", names: ["融资历史"] },
    { name: "财务与经营数据", names: ["财务与经营数据"] },
    { name: "市场与动态", names: ["行业地位", "竞争对手", "近期动态"] },
    { name: "风险与观点", names: ["风险与问题", "观点", "经营进展"] },
    { name: "投资分析", names: ["竞争格局与差异化", "技术与产品壁垒"] }
  ].map((group) => ({
    name: group.name,
    fields: group.names.map((name) => byName.get(name)).filter(Boolean)
  })).filter((group) => group.fields.length);
}

function normalizeTargetSections(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").replace(/^sections\./, "").trim())
      .filter(Boolean)
  ));
}

function normalizeFieldGroupResult(parsed, group) {
  return normalizeCompanyFieldGroupResult(parsed, group);
}

function buildFieldSpecificModelInput(field, material, modelInput) {
  const evidence = collectFieldEvidence(material?.text || "", field?.evidenceKeywords || []);
  if (!evidence) return modelInput;
  return [
    "字段强证据片段：",
    evidence,
    "",
    "通用 RAG 正文：",
    modelInput
  ].join("\n").slice(0, 70000);
}

function buildGroupSpecificModelInput(group, material, modelInput) {
  const evidenceBlocks = group.fields
    .map((field) => {
      const evidence = collectFieldEvidence(material?.text || "", field?.evidenceKeywords || [], { maxChars: 12000 });
      return evidence ? `【${field.name}】\n${evidence}` : "";
    })
    .filter(Boolean);
  if (!evidenceBlocks.length) return modelInput;
  return [
    "字段强证据片段：",
    evidenceBlocks.join("\n\n"),
    "",
    "通用 RAG 正文：",
    modelInput
  ].join("\n").slice(0, 70000);
}

function collectFieldEvidence(text, keywords, options = {}) {
  const source = String(text || "");
  if (!source.trim() || !Array.isArray(keywords) || !keywords.length) return "";
  const maxChars = options.maxChars || 24000;
  const windowSize = options.windowSize || 2;
  const lines = source.replace(/\r/g, "").split(/\n+/);
  const selected = [];
  const used = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] || "";
    const comparableLine = line.toLocaleLowerCase();
    if (!keywords.some((keyword) => keyword && comparableLine.includes(String(keyword).toLocaleLowerCase()))) continue;
    const start = Math.max(0, index - windowSize);
    const end = Math.min(lines.length - 1, index + windowSize);
    for (let cursor = start; cursor <= end; cursor += 1) {
      if (used.has(cursor)) continue;
      used.add(cursor);
      const value = String(lines[cursor] || "").trim();
      if (value) selected.push(value);
    }
    if (selected.join("\n").length >= maxChars) break;
  }
  return selected.join("\n").slice(0, maxChars).trim();
}

module.exports = {
  US_COMPANY_TRACE_SECTION_KEYS,
  buildCompanyFieldGroups,
  buildFieldSpecificModelInput,
  buildGroupSpecificModelInput,
  collectFieldEvidence,
  normalizeFieldGroupResult,
  normalizeTargetSections,
  progressiveCompanyFields
};
