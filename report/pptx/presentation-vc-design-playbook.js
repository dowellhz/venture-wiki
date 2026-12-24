"use strict";

const { VC_PRESENTATION_THEME } = require("./presentation-vc-theme.js");

const VC_PRESENTATION_DESIGN_VERSION = "vc-engineer-notebook-8";

const VC_PRESENTATION_DESIGN_PLAYBOOK = deepFreeze({
  version: VC_PRESENTATION_DESIGN_VERSION,
  communicationJob: {
    audience: "专业 VC 合伙人、投资经理和行业研究员",
    purpose: "帮助读者快速判断本期资本结构、重点交易和下一步尽调问题",
    desiredResponse: "读者能复述核心判断，并知道应优先跟踪哪些交易与反证条件",
    centralTakeawayRule: "先确定全篇唯一主判断，再保留能支持或挑战它的页面"
  },
  editorialProcess: [
    "先审计事实和证据，再做叙事，不从模板或页数倒推内容",
    "把报告压缩成市场信号、交易流和投资判断三段递进叙事",
    "每页只承担一个叙事任务，并用结论式标题直接表达判断",
    "数字比较优先图表，多字段比较优先表格，单家公司优先交易拆解页",
    "只保留会改变投资判断的信息，背景材料降级为说明或来源",
    "完成排版后逐页检查标题换行、信息密度、数字、来源和视觉节奏"
  ],
  narrative: {
    sections: [
      {
        id: "market-signal",
        number: "01",
        kicker: "MARKET SIGNAL",
        title: "先看资金结构，再谈单家公司",
        statement: "用事件数量、赛道和轮次建立本期资本坐标。",
        colorRole: "navy"
      },
      {
        id: "deal-flow",
        number: "02",
        kicker: "DEAL FLOW",
        title: "重点交易要放回同一张坐标系",
        statement: "金额、轮次、地区和业务方向共同决定观察优先级。",
        colorRole: "blue"
      },
      {
        id: "investment-view",
        number: "03",
        kicker: "INVESTMENT VIEW",
        title: "最后收敛到判断、验证与风险",
        statement: "把报告结论转成下一步可跟踪的投资问题。",
        colorRole: "orange"
      }
    ],
    roleOrder: ["market", "trend", "implication", "risk"],
    closingRule: "以投资启示、反证条件或下一步验证问题收束，不以来源页之外的细节页突然结束"
  },
  contentDecisions: {
    chart: "存在至少两个同口径数值并且比较关系本身影响判断时使用",
    table: "需要同时比较公司、轮次、金额和方向等多个字段时使用",
    metrics: "只展示最能定义本期市场状态的三至四个指标",
    deal: "只为高信号交易单独成页，并同时给出亮点、风险和待验证问题",
    bullets: "用于无法量化但有直接证据的趋势、影响或风险，不重复数据页",
    omit: "不影响核心判断的背景、重复结论、弱证据推测和装饰性信息"
  },
  density: {
    maximumSlides: 30,
    minimumAiContentSlides: 8,
    targetMaximumAiContentSlides: 12,
    maximumNarrativeSlides: 8,
    maximumDealSlides: 4,
    minimumDealSlides: 1,
    minimumImplicationSlides: 3,
    targetImplicationSlides: 4,
    maximumRiskSlides: 1,
    maximumCharts: 3,
    maximumMetrics: 4,
    maximumTableColumns: 5,
    maximumTableRows: 5,
    maximumBullets: 6,
    maximumBulletChars: 80,
    maximumTitleVisualUnits: 44
  },
  visualSystem: {
    base: "暖白工程方格纸底、低装饰、充足留白、海军蓝与橙色注记、原生可编辑对象",
    hierarchy: "标题表达判断，副标题解释意义，图表或表格承担证据",
    palette: {
      structure: `#${VC_PRESENTATION_THEME.colors.navy}`,
      overseas: `#${VC_PRESENTATION_THEME.colors.overseas}`,
      china: `#${VC_PRESENTATION_THEME.colors.china}`,
      positive: `#${VC_PRESENTATION_THEME.colors.positive}`,
      risk: `#${VC_PRESENTATION_THEME.colors.negative}`
    },
    typography: {
      deckTitleMinimumPt: VC_PRESENTATION_THEME.minimumFontSizes.deckTitle,
      slideTitleMinimumPt: VC_PRESENTATION_THEME.minimumFontSizes.slideTitle,
      bodyMinimumPt: VC_PRESENTATION_THEME.minimumFontSizes.body,
      titleMustNotWrap: true
    }
  },
  renderingContract: {
    planner: "只决定核心判断、页面角色、内容取舍和有证据的可见文案",
    storyboard: "决定章节、页序、页面类型和确定性分析页，不重复 AI 已规划的内容",
    renderer: "只决定坐标、字号、颜色和原生对象，不补写事实或改变页面结论",
    externalRenderer: "必须逐页服从 slide plan；不得增加、删除、合并、拆分或改写事实",
    fallback: "外部排版失败、事实漂移或结果检查失败时，自动回退到本地确定性渲染"
  },
  qualityGates: [
    "所有可见数字必须由本页证据或确定性分析数据支持",
    "图表口径必须一致且保留单位，禁止把不同币种直接相加",
    "公司、轮次、金额和风险不得由排版模型补写",
    "标题必须与本页证据和图形表达同一个判断",
    "生成后必须检查 OOXML、页数、画布溢出和逐页视觉预览"
  ]
});

function buildVcDesignPrompt() {
  const playbook = VC_PRESENTATION_DESIGN_PLAYBOOK;
  return [
    `设计规范版本：${playbook.version}`,
    `沟通对象：${playbook.communicationJob.audience}`,
    `沟通任务：${playbook.communicationJob.purpose}`,
    `主判断规则：${playbook.communicationJob.centralTakeawayRule}`,
    "编辑顺序：",
    ...playbook.editorialProcess.map((item, index) => `${index + 1}. ${item}`),
    "内容转视觉规则：",
    ...Object.entries(playbook.contentDecisions).map(([kind, rule]) => `- ${kind}: ${rule}`),
    "内容密度规则：",
    `- 总页数不超过 ${playbook.density.maximumSlides} 页`,
    `- AI 判断页以 ${playbook.density.minimumAiContentSlides} 至 ${playbook.density.targetMaximumAiContentSlides} 页为目标`,
    `- 页面标题最多 ${playbook.density.maximumTitleVisualUnits} 个视觉单位（中文按 2、英文和数字按 1），必须保持单行`,
    `- 单页最多 ${playbook.density.maximumBullets} 条要点，每条不超过 ${playbook.density.maximumBulletChars} 个汉字`,
    `- 表格最多 ${playbook.density.maximumTableColumns} 列、${playbook.density.maximumTableRows} 行，指标卡最多 ${playbook.density.maximumMetrics} 个`,
    `收束规则：${playbook.narrative.closingRule}`,
    `视觉规则：${playbook.visualSystem.base}；${playbook.visualSystem.hierarchy}`,
    `职责边界：${playbook.renderingContract.planner}；${playbook.renderingContract.renderer}`
  ].join("\n");
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

module.exports = {
  VC_PRESENTATION_DESIGN_PLAYBOOK,
  VC_PRESENTATION_DESIGN_VERSION,
  buildVcDesignPrompt
};
