"use strict";

const { normalizeCompanyFieldGroupResult } = require("../../shared-ai/company-field-group-result.js");
const {
  CURRENT_FINANCING_EVIDENCE_KEYWORDS,
  FINANCING_HISTORY_EVIDENCE_KEYWORDS
} = require("../../shared-company/company-financing-constants.js");
const {
  companySectionResponsibility
} = require("../../shared/company-section-responsibility.js");
const {
  buildStartupResearchFieldInstruction,
  buildStartupResearchPlanningInstruction,
  isStartupResearchTargetField
} = require("../../shared-company/research/startup-research-methodology.js");

const STARTUP_RESEARCH_FIELD_EVIDENCE_CHARS = 12000;
const STARTUP_RESEARCH_GROUP_EVIDENCE_CHARS = 8000;
const STARTUP_RESEARCH_GENERIC_RAG_CHARS = 12000;

function buildCompanyFieldGroups(fields) {
  const byName = new Map(fields.map((field) => [field.name, field]));
  return [
    { name: "概览与定位", names: ["摘要", "公司简介", "公司定位", "投资领域"] },
    { name: "团队与业务", names: ["CEO", "创始团队", "核心业务", "产品与服务", "商业模式"] },
    { name: "壁垒与竞争", names: ["技术与产品壁垒", "竞争格局与差异化"] },
    { name: "本轮融资", names: ["本轮融资"] },
    { name: "融资历史", names: ["融资历史"] },
    { name: "财务与经营数据", names: ["财务与经营数据"] },
    { name: "市场与动态", names: ["行业地位", "近期动态"] },
    { name: "风险与观点", names: ["风险与问题", "观点", "经营进展"] }
  ].map((group) => ({
    name: group.name,
    fields: group.names.map((name) => byName.get(name)).filter(Boolean)
  })).filter((group) => group.fields.length);
}

const COMPANY_FIELD_EVIDENCE_KEYWORDS = Object.freeze({
  公司定位: ["公司定位", "市场定位", "目标客户", "应用场景", "面向", "专注", "聚焦"],
  CEO: ["CEO", "首席执行官"],
  创始团队: ["创始人", "联合创始人", "创始团队", "核心团队", "管理团队", "高管"],
  核心业务: ["主营业务", "核心业务", "产品", "服务", "解决方案", "平台", "系统", "技术", "应用场景"],
  产品与服务: ["产品介绍", "产品与服务", "主要产品", "核心产品", "服务", "解决方案", "平台", "系统", "API", "软件", "硬件", "机器人", "ADAS"],
  技术与产品壁垒: ["核心技术", "技术原理", "底层技术", "技术路线", "专利", "知识产权", "专有数据", "性能", "测评", "认证", "准入", "切换成本", "网络效应", "规模效应", "壁垒", "可复制"],
  商业模式: ["商业模式", "收入模式", "收入来源", "收费", "定价", "付费", "销售模式", "渠道", "客户类型", "交付"],
  竞争格局与差异化: ["竞争格局", "竞争对手", "竞品", "竞对", "直接竞争", "间接替代", "替代方案", "客户自建", "市场份额", "产品对比", "差异化", "优势", "弱点"],
  行业地位: ["行业地位", "市场份额", "排名", "领先", "奖项"],
  近期动态: ["近期动态", "进展", "发布", "上线", "推出", "合作", "签约", "落地", "量产", "交付"],
  观点: ["观点", "判断", "认为", "分析", "投资逻辑", "战略", "优势", "壁垒", "展望"],
  经营进展: ["经营进展", "业务进展", "商业化", "客户", "合作", "发布", "上线", "推出", "落地", "量产", "交付", "增长"]
});

function normalizeFieldGroupResult(parsed, group) {
  return normalizeCompanyFieldGroupResult(parsed, group);
}

function progressiveCompanyFields({ targetSections = [] } = {}) {
  const fields = [
    { kind: "summary", name: "摘要", instruction: "用 1 句话写公司百科摘要，优先概括公司定位、核心业务、目标客户/场景和行业地位。融资只可作为阶段标签简短提及，不得以“获融资/完成融资/宣布融资”等新闻标题开头。100 字以内。" },
    { kind: "section", name: "公司简介", instruction: companySectionResponsibility("公司简介") },
    { kind: "section", name: "公司定位", instruction: companySectionResponsibility("公司定位"), evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.公司定位 },
    { kind: "section", name: "投资领域", instruction: "判断一级/二级投资领域；只输出主营业务最直接对应的 1 个一级类目，证据非常充分时最多 2 个；不得因为融资、投资方、支付渠道、股东背景、客户行业或新闻上下文扩展到无关类目。格式为“一级类目：...； 二级类目：...”。" },
    { kind: "section", name: "CEO", instruction: "仅在来源明确写出 CEO 或首席执行官时提取姓名、职位和关键背景；法定代表人、执行董事、董事长、总经理、负责人、CTO、COO 都不能自动等同于 CEO。", evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.CEO },
    { kind: "section", name: "创始团队", instruction: "仅提取来源明确称为创始人、联合创始人或创始团队的成员及背景；法定代表人、股东、执行董事、董事长、总经理或普通高管不能自动写入创始团队。", evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.创始团队 },
    { kind: "section", name: "核心业务", instruction: companySectionResponsibility("核心业务"), evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.核心业务 },
    { kind: "section", name: "产品与服务", instruction: `${companySectionResponsibility("产品与服务")} 多项产品使用真实编号列表逐项输出。`, evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.产品与服务 },
    { kind: "section", name: "技术与产品壁垒", instruction: `${companySectionResponsibility("技术与产品壁垒")} ${buildStartupResearchFieldInstruction("技术与产品壁垒")}`, evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.技术与产品壁垒 },
    { kind: "section", name: "商业模式", instruction: companySectionResponsibility("商业模式"), evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.商业模式 },
    { kind: "section", name: "竞争格局与差异化", instruction: `${companySectionResponsibility("竞争格局与差异化")} ${buildStartupResearchFieldInstruction("竞争格局与差异化")}`, evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.竞争格局与差异化 },
    {
      kind: "section",
      name: "本轮融资",
      instruction: "提取最近一轮已完成融资时间、轮次、金额、交易阶段、股权投资方、债务资金方、其他参与方、资金用途和估值；只写本轮融资。首次关闭、第二次关闭、追加关闭、最终关闭只能写入交易阶段，不能作为参与方；债务资金方不能混入股权投资方。参与方必须是来源明确点名且明确参与本事件的组织或个人。金额只填实际融资/募资金额；“投前估值、投后估值、市值、估值达到/超过X”只能填估值列，禁止填入金额列。时间必须输出来源正文直接出现的绝对日期或月份，禁止把相对日期或系统时间转换成融资日期。IPO、上市申请、递表、发行安排、募投项目不是融资轮次。必须用标准 Markdown 表格，表头为：时间、轮次、金额、交易阶段、股权投资方、债务资金方、其他参与方、估值、资金用途。",
      evidenceKeywords: CURRENT_FINANCING_EVIDENCE_KEYWORDS
    },
    {
      kind: "section",
      name: "融资历史",
      instruction: "按时间顺序列历史融资；每轮区分交易阶段、股权投资方、债务资金方和其他参与方。首次关闭、第二次关闭、追加关闭、最终关闭只能写入交易阶段，不能作为参与方；债务资金方不能混入股权投资方。参与方必须是来源明确点名且明确参与本事件的组织或个人。金额只填实际融资/募资金额；估值只能填估值列。时间必须来自来源正文中的绝对日期，无法确定时留空但保留其他有证据字段。必须用标准 Markdown 表格，表头为：时间、轮次、金额、交易阶段、股权投资方、债务资金方、其他参与方、估值。",
      evidenceKeywords: FINANCING_HISTORY_EVIDENCE_KEYWORDS
    },
    {
      kind: "section",
      name: "财务与经营数据",
      instruction: "提取收入、营收、总收入、收益、利润、ARR、客户数、订单、毛利、毛利率、成本、研发开支、现金流等经营和财务数据。必须区分实际确认收入、目标/预测收入、合同额/订单额和经营指标；目标营收、预计收入、冲刺目标、估算收入不得混入实际收入表，应单独标注为目标/预测或放入备注。若来源包含收入/营收/总收入/收益数据，必须优先输出收入表，不得只输出客户数或现金流。适合表格的必须用标准 Markdown 表格，表头和分隔行分行输出，例如：| 指标 | 2023年 | 2024年 |\\n| --- | --- | --- |。如果有多张表，必须按“纯文本表格标题 + 空行 + 独立 Markdown 表格”的形式分别输出；标题、说明、注释不得放进表格单元格。禁止全角竖线和单行伪表格。",
      evidenceKeywords: ["收入", "营收", "收益", "总收入", "ARR", "年度经常性收入", "利润", "净利润", "毛利", "毛利率", "研发开支", "现金流", "客户数", "订单", "合同额", "GMV", "EBITDA"]
    },
    { kind: "section", name: "行业地位", instruction: "提取排名、领先性、奖项、技术壁垒、行业位置等有证据表述。", evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.行业地位 },
    { kind: "section", name: "近期动态", instruction: companySectionResponsibility("近期动态"), evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.近期动态 },
    {
      kind: "section",
      name: "风险与问题",
      instruction: "提取企业自身的业务、财务、监管、竞争、技术、团队、商业化、估值、上市、客户集中度、供应链、模型效果、算力成本等风险和问题。来源中出现“隐患、疑问、争议、压力、挑战、不确定、难以支撑、依赖、瓶颈、短板、风险、问题”等负面或待核验信号时，必须优先写入本字段；可以保留对应人物或机构观点作为来源语境，但不要只写进「观点」。没有明确风险证据时返回空字符串。",
      evidenceKeywords: ["风险", "问题", "隐患", "疑问", "争议", "压力", "挑战", "不确定", "难以支撑", "依赖", "瓶颈", "短板", "商业化", "估值", "上市", "合规", "监管", "客户集中度", "供应链", "算力", "亏损", "现金流"]
    },
    { kind: "section", name: "观点", instruction: companySectionResponsibility("观点"), evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.观点 },
    { kind: "section", name: "经营进展", instruction: `${companySectionResponsibility("经营进展")} 按时间倒序写 2-6 条自然语言里程碑；没有时间或状态变化证据时返回空字符串。量化财务指标只放「财务与经营数据」。禁止 Markdown 表格和竖线管道格式。`, evidenceKeywords: COMPANY_FIELD_EVIDENCE_KEYWORDS.经营进展 }
  ];
  const targets = new Set(normalizeTargetSections(targetSections));
  return targets.size
    ? fields.filter((field) => targets.has(field.name))
    : fields;
}

function normalizeTargetSections(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").replace(/^sections\./, "").trim())
      .filter(Boolean)
  ));
}

function buildCompanyFieldQualityInstruction(fields = []) {
  const names = new Set((Array.isArray(fields) ? fields : []).map((field) => field?.name).filter(Boolean));
  const rules = [];
  if (names.has("摘要") || names.has("公司简介")) {
    rules.push("摘要/公司简介必须是完整公司定义句，只写公司是谁、主营业务、服务对象或应用场景；不得复制“公司名称、融资日期、融资轮次、融资金额、投资方、所属行业、新闻摘要、来源新闻正文”等雷达材料头部。");
    rules.push("摘要/公司简介不得照抄带“...”或“…”的搜索摘要、网页截断片段；只有截断摘要而没有完整正文证据时返回空字符串。");
  }
  rules.push("字段正文不得包含其它 Wiki 栏目标题、Markdown 标题或系统上下文标签，例如“字段要求”“字段强证据片段”“通用 RAG 正文”“Wiki栏目预摘录”。");
  if (names.has("财务与经营数据")) {
    rules.push("财务与经营数据没有收入、利润、毛利、现金流、ARR、GMV、订单、客户数、成本、费用、亏损等经营财务指标证据时返回空字符串；不要复制融资、投资领域、核心业务、行业地位或近期动态内容。");
  }
  if (names.has("CEO") || names.has("创始团队")) {
    rules.push("CEO/创始团队没有明确人名证据时返回空字符串，不要输出“当前来源未找到”“未披露”“暂无”“需补充材料或人工核验”等占位句。");
    rules.push("人物身份必须逐项对应来源原词：法定代表人、执行董事、董事长、总经理、负责人、股东不能自动推断为 CEO 或创始人；只有 CEO/首席执行官证据可写 CEO，只有创始人/联合创始人证据可写创始团队。");
  }
  if (names.has("技术与产品壁垒")) {
    rules.push("技术与产品壁垒必须说明壁垒机制和证据边界；专利数量、公司自称领先、短期功能领先、融资金额或团队履历不能单独证明可持续壁垒。证据只支持当前产品优势时，应明确写成当前优势而不是长期壁垒；完全缺证据时返回空字符串。");
  }
  if (names.has("竞争格局与差异化")) {
    rules.push("竞争格局与差异化必须区分直接竞品、间接替代和客户自建方案，并按产品能力、性能/成本、客户与渠道、交付或合规等有证据维度比较；不得编造竞品、市场份额或优胜结论，缺少可核验比较证据时返回空字符串。");
  }
  if (names.has("技术与产品壁垒") || names.has("竞争格局与差异化")) {
    rules.push(buildStartupResearchPlanningInstruction());
    rules.push("以上两个栏目只要非空，就必须给出能在已清洗来源正文中逐字定位的 evidenceQuotes，并把 semanticValidation.supported 与 semanticValidation.fieldAligned 明确设为 true；否则返回空字符串。");
  }
  return rules.join("\n");
}

function buildFieldSpecificModelInput(field, material, modelInput) {
  const startupResearchTarget = isStartupResearchTargetField(field?.name);
  const evidence = collectFieldEvidence(material?.text || "", field?.evidenceKeywords || [], startupResearchTarget
    ? { maxChars: STARTUP_RESEARCH_FIELD_EVIDENCE_CHARS }
    : {});
  const genericInput = startupResearchTarget
    ? String(modelInput || "").slice(0, STARTUP_RESEARCH_GENERIC_RAG_CHARS)
    : modelInput;
  if (!evidence) return genericInput;
  return ["字段强证据片段：", evidence, "", "通用 RAG 正文：", genericInput].join("\n").slice(0, 70000);
}

function buildGroupSpecificModelInput(group, material, modelInput) {
  const startupResearchTarget = group.fields?.length > 0
    && group.fields.every((field) => isStartupResearchTargetField(field?.name));
  const evidenceBlocks = group.fields
    .map((field) => {
      const evidence = collectFieldEvidence(material?.text || "", field?.evidenceKeywords || [], {
        maxChars: startupResearchTarget ? STARTUP_RESEARCH_GROUP_EVIDENCE_CHARS : 12000
      });
      return evidence ? `【${field.name}】\n${evidence}` : "";
    })
    .filter(Boolean);
  const genericInput = startupResearchTarget
    ? String(modelInput || "").slice(0, STARTUP_RESEARCH_GENERIC_RAG_CHARS)
    : modelInput;
  if (!evidenceBlocks.length) return genericInput;
  return ["字段强证据片段：", evidenceBlocks.join("\n\n"), "", "通用 RAG 正文：", genericInput].join("\n").slice(0, 70000);
}

function collectFieldEvidence(text, keywords, options = {}) {
  const source = String(text || "");
  if (!source.trim() || !Array.isArray(keywords) || !keywords.length) return "";
  const maxChars = options.maxChars || 24000;
  const windowSize = options.windowSize || 2;
  const maxMatchedLineChars = options.maxMatchedLineChars || 2400;
  const maxContextLineChars = options.maxContextLineChars || 800;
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
      const value = clipEvidenceLine(lines[cursor], {
        keywords: cursor === index ? keywords : [],
        maxChars: cursor === index ? maxMatchedLineChars : maxContextLineChars
      });
      if (value) selected.push(value);
    }
    if (selected.join("\n").length >= maxChars) break;
  }
  return selected.join("\n").slice(0, maxChars).trim();
}

function clipEvidenceLine(value, { keywords = [], maxChars = 2400 } = {}) {
  const text = String(value || "").trim();
  if (!text || text.length <= maxChars) return text;
  const comparable = text.toLocaleLowerCase();
  const indexes = keywords
    .map((keyword) => comparable.indexOf(String(keyword || "").toLocaleLowerCase()))
    .filter((index) => index >= 0);
  const matchIndex = indexes.length ? Math.min(...indexes) : 0;
  const start = Math.max(0, matchIndex - Math.min(400, Math.floor(maxChars / 4)));
  const clipped = text.slice(start, start + maxChars).trim();
  return `${start > 0 ? "…" : ""}${clipped}${start + maxChars < text.length ? "…" : ""}`;
}

module.exports = {
  buildCompanyFieldGroups,
  buildCompanyFieldQualityInstruction,
  buildFieldSpecificModelInput,
  buildGroupSpecificModelInput,
  clipEvidenceLine,
  collectFieldEvidence,
  normalizeFieldGroupResult,
  normalizeTargetSections,
  progressiveCompanyFields
};
