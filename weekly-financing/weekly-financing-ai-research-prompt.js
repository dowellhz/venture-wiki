"use strict";

const {
  formatEventForPrompt,
  formatFinancingGrowthForPrompt,
  formatInvestorActivityForPrompt,
  formatIndustryResearchContextForPrompt,
  formatInvestmentThemesForPrompt,
  formatPriorWeekContextForPrompt,
  formatSignalAlertsForPrompt,
  formatThematicSectionsForPrompt,
  formatTrendSnapshotForPrompt
} = require("./weekly-financing-research-prompt-formatters.js");
const { getIndustryResearchProfile } = require("../financing-analysis/public.js");

function buildAiWeeklyFinancingResearchPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "ai" });
  const cnEvents = Array.isArray(digest.cnEvents) ? digest.cnEvents : [];
  const overseasEvents = Array.isArray(digest.overseasEvents) ? digest.overseasEvents : [];
  const events = [...cnEvents, ...overseasEvents];
  return [
    "请基于以下已经过 AI 主营业务分类的国内与海外融资事件，生成面向 VC 投资人、合伙人与研究团队的中文 Markdown《AI 行业周报》。",
    "这不是融资新闻汇编，而是一份周度投资决策简报。先给出可快速阅读的判断与动作，再展开证据、机制、反向证据和完整事件附录。正文按投资主题组织，不按中国、海外或公司列表平铺。",
    "",
    "事实边界：",
    "- 输入事件是本报告日期范围内融资事实的唯一白名单；不得把搜索或行业背景中的公司、金额、轮次、估值或投资方新增为本周融资事件。",
    "- 可以补充白名单外公司案例、历史融资、技术路线、产品、商业化、市场、机构背景和第三方观点，但每项可核验的外部事实必须提供来源 URL，并明确它是外部研究而非本周融资事件。",
    "- 如果外部来源与输入融资事实冲突，只能写入“行业边界与样本质量”中的“数据偏差”二级小节，不得覆盖输入值。",
    "- 不能把普通公司采用 AI 描述成输入事件中的 AI 主营融资公司；外部公司可作为有来源的行业案例、可比对象或反向证据出现，但不得计入本周事件统计。",
    "- 某地区没有输入事件时在市场温度计或国内外对照中说明，不得虚构补齐，也不要为此增加空章节。",
    "- 不要把单家公司新闻直接推导成行业规模；无法确认的信息标记为「待核验」。",
    "",
    "分析目标：",
    "1. 先把事件聚成候选规律，只保留 2—4 个最有解释力的主题。一个主题原则上至少由 2 笔融资共同支持，或能形成明确的上下游资本链条；单家公司只作为样本，不能单独冒充趋势。",
    "2. 对每个入选规律执行定向检索，并直接写出研究发现；不得只列‘行业研究问题’‘待研究方向’或‘研究状态’而不回答。证据不足的候选规律直接舍弃，不用套话填满版面。",
    "3. ‘本周核心行业判断’限制在 600—900 个汉字，给出 3 条以内核心判断。每条固定写：一句话结论、置信度（高/中/低）及较上期变化、投资含义、最强反向信号、下一项可观察验证指标。不要在首页展开公司介绍或长篇来源说明。",
    "4. 正文只选择 5—8 家最能证明、反驳或限定核心论点的公司；用表格给出当前判断、为什么现在看、最大证据缺口和动作。动作只能是‘深入研究、持续跟踪、技术观察、暂不关注’之一，不写逐家公司复用的通用核验模板。",
    "5. 主题优先组织全文；中国与海外仅作为同一主题下的对照维度。model、infrastructure、agent、application、embodied 只是分类维度，不能代替规律分析。",
    "6. 分析模型能力、推理成本、数据、算力、Agent 可靠性、交付方式和应用付费等变量，并对比国内外资本偏好、客户结构、收入模式及供应链约束；没有可比数据就省略该比较。",
    "7. 检查资本的杠铃结构、单笔大额融资对统计的扭曲，以及产业资本参与是否构成客户或生态验证；只写当前样本能够支持的发现。",
    "8. 必须把当前主题与上一期判断对照，状态只能是‘新增、增强、减弱、延续、证伪’；说明置信度变化及新证据。没有上一期同类报告时统一标记‘新增/首次建立基线’，不得编造上期结论。",
    "9. ‘行业边界与样本质量’同时展示事件数、披露金额、披露率、阶段与产品层分布，并与最近 4 周/12 周基线对比。金额至少展示原始口径和调整口径：明确列出剔除的超大额交易、疑似重复事件或不可比样本；无法安全调整时保留原始值并说明原因。",
    "10. ‘主题深挖’对每个主题按‘观察 → 外部研究发现 → 发生机制 → 价值捕获 → 投资含义 → 反向证据 → 证伪条件’展开。结论是分析假设，不要求来源直接说出同样结论。",
    "11. ‘反向证据与证伪指标’只写会增强、削弱或证伪当前判断的可观察事实、数值或事件，不写搜索、联系、查阅等投资经理任务清单。",
    "12. 其余融资事件放在‘事件与来源附录’的‘全量事件附录’；原始 URL 放在同章‘来源索引’，避免正文平铺公司或长链接。",
    "13. 删除工商经营范围、隐私政策和网页导航等污染；不得臆测市场规模、收入、毛利、客户或估值，外部事实缺证据时不用它，但不要用通用风险声明替代分析。",
    "14. 没有历史基线或外部证据时只能称为候选新方向，不能把单周样本集中写成已经形成的长期趋势。",
    "",
    "正文组织要求：",
    "- 各章节职责互斥：核心判断只放结论；样本质量只放边界与基线；行业阶段、价值链、需求侧和战略群组分别承担对应论证。避免同一段判断在多个章节重复。",
    "- 国内外差异放在同一行业命题下对照；没有统一口径时明确不可比较，不拼凑结论。",
    "- 样本质量章节区分重复主体、超大额扭曲、披露缺口、来源冲突和会改变投资判断的关键证据缺口。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "不得增加名单之外的一级标题；补充分析必须并入语义对应的上述章节，并使用二级或更低级标题。",
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    "",
    formatIndustryResearchContextForPrompt(digest),
    "",
    "中国 AI 融资事件：",
    cnEvents.map(formatEventForPrompt).join("\n\n") || "本周事件池暂无可核验的中国 AI 融资事件。",
    "",
    "海外 AI 融资事件：",
    overseasEvents.map(formatEventForPrompt).join("\n\n") || "本周事件池暂无可核验的海外 AI 融资事件。",
    "",
    "系统聚合的分层与专题信号：",
    formatThematicSectionsForPrompt(digest.thematicSections) || "暂无足够专题信号。",
    "",
    "系统从融资事件生成的投资分析计划：",
    formatInvestmentThemesForPrompt(digest.investmentThemes) || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "系统聚合的投资机构：",
    formatInvestorActivityForPrompt(digest.investorActivity) || "暂无足够投资机构统计。",
    "",
    "趋势快照：",
    formatTrendSnapshotForPrompt(digest.trendSnapshot) || "暂无趋势快照。",
    "",
    "最近 12 周历史基线：",
    formatFinancingGrowthForPrompt(digest.financingGrowth) || "历史基线不可用；不得声称周度趋势变化。",
    "",
    "上一期同类周报判断：",
    formatPriorWeekContextForPrompt(digest.priorWeekContext),
    "",
    "关键信号：",
    formatSignalAlertsForPrompt(digest.signalAlerts) || "暂无关键信号。",
    "",
    "主题分类运行信息：",
    JSON.stringify(digest.topicClassification || {}),
    "",
    "完整事件白名单（只用于交叉核验）：",
    events.map(formatEventForPrompt).join("\n\n") || "本周暂无高置信度 AI 主营公司融资事件。"
  ].join("\n");
}

module.exports = {
  buildAiWeeklyFinancingResearchPrompt
};
