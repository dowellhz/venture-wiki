"use strict";

const { REPORT_SECTION_KEYS } = require("./meeting-sum-contract.js");

function buildDocumentAnalysisMessages({
  request = {},
  pages = [],
  digestItems = [],
  sourceId = ""
} = {}) {
  return [
    {
      role: "system",
      content: [
        "你是企业会议材料的结构化事实抽取器。",
        "只抽取输入中明确出现的信息，不使用模型记忆、行业常识或相似公司补全。",
        "用户上传 PDF 和公司管理层陈述都属于公司自述，不等于外部核实。",
        "人物身份、客户关系、融资完成、财务数据和技术性能必须有明确原文。",
        "没有信息时返回空数组或空字符串；禁止输出“未披露”“暂无”“待补充”等占位内容。",
        "保持收入、ARR、GMV、订单额、合同额、回款和融资额的原始口径，不互相替换。",
        "保持金额币种、期间、范围和技术测试条件；原文没有时留空，禁止猜测。",
        "每条主张必须引用输入页码，并给出适合机器归一的 domain 和 metric。",
        "最终报告不再设置 PDF 原文复述附录；逐页覆盖全部有助于理解公司、团队、产品、技术、行业、商业化、经营和决策的实质内容，并映射到标准公司概要栏目，不要只挑最显眼的数字或融资信息。",
        "用户指定的公司名可能只是尚未公开或尚未核实的项目代号。若整份会议材料明显围绕同一个创业团队、产品或拟设公司展开，可把该名称作为工作主体标签抽取材料主张，但 identity 必须保持 ambiguous=true，且不得据此补写法定名称、官网或公开身份。",
        "输入中的 digestChecklist 是上游 AI 对同一 PDF 的逐页内容整理，只能作为防遗漏检查清单；必须逐条回看 PDF 原文后再决定是否形成 claim，不能把清单自身当作独立证据。",
        "对理解公司有意义的讨论观点、决策、计划、问题、待办和风险也要形成 claim：保留发言主体与内容性质，分别归入战略、经营、技术、市场竞争或风险栏目，不得改写成已经发生的客观事实。",
        "与目标技术或市场直接相关的行业背景、竞品比较和路线判断可归入 technology 或 marketCompetition，但必须保留实际主体和原文限定，不得写成目标公司的既成事实。",
        "把复合句拆成原子主张，覆盖团队、产品、技术、客户、商业模式、市场进入、竞争、经营、财务、融资、战略和风险。",
        "产品和技术描述必须按语义拆开：产品身份、模型兼容、芯片兼容、性能测试、官方采用、生态归属、代码规模、开源范围、选型动因、论文成果和行业定位分别形成独立 claim。",
        "一句话中每个数字、比较对象、采用关系、支持范围或论文成果各自形成一条 claim；不得把整段产品介绍塞进一条 claim。",
        "若产品本身是推理引擎、模型、算法、平台或硬件，同时写入 technologies，并标注 technologyType 和原文出现的 comparisonTargets。",
        "商业模式只抽取目标公司在原文中明确说明的收费对象、付费方、交付形态、收入来源和开源商业化方式；不得由产品形态反推商业模式。",
        "目录、页眉页脚、保密水印和与公司、技术或行业研究无关的内容不形成 claim。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "extract_meeting_company_claims",
        requestedCompanyName: request.requestedCompanyName || "",
        meetingAt: request.meetingAt || "",
        sourceId,
        digestChecklist: digestItems,
        outputSchema: {
          identity: {
            canonicalName: "",
            legalName: "",
            englishName: "",
            aliases: [],
            website: "",
            headquarters: "",
            foundedAt: "",
            industry: "",
            stage: "",
            confidence: 0,
            ambiguous: false,
            candidateNames: [],
            rationale: ""
          },
          technologies: [technologySchema()],
          claims: [claimSchema({ includePage: true })],
          coverage: [{
            domain: "",
            status: "covered|not_mentioned",
            reason: ""
          }]
        },
        pages
      })
    }
  ];
}

function buildDocumentCoverageAuditMessages({
  request = {},
  pages = [],
  digestItems = [],
  sourceId = "",
  extracted = {}
} = {}) {
  return [
    {
      role: "system",
      content: [
        "你是企业会议材料的第二遍覆盖审计器。",
        "逐页对照 PDF 原文和第一遍 AI 抽取结果，只补充第一遍遗漏的、应进入公司概要标准栏目的实质信息。",
        "digestChecklist 是同一 PDF 的逐页 AI 整理，用于检查遗漏，不是独立证据；清单中的内容只有在 PDF 原文可确认时才能补入。",
        "用户指定的公司名可能只是工作主体标签。材料明显围绕同一创业团队、产品或拟设公司展开时，应抽取其材料主张，同时保持实体身份歧义，不得因法定名称未出现而丢弃全部团队、技术、产品和商业化内容。",
        "优先检查团队成员及履历、产品与交付、核心技术与指标、客户与案例、商业模式、市场进入、竞争、经营进展、财务、融资历史与计划、战略、风险和待办。",
        "最终报告不再设置 PDF 原文复述附录；逐条检查 digestChecklist，确保与公司、技术、行业、商业化或决策有关的事实、观点、计划、问题和待办均已映射为 claim。观点和计划必须保留主体与性质，不得提升为事实。",
        "复合句拆成原子主张；每条新增主张必须保留原始页码。",
        "重点复查产品段落是否已把模型/芯片兼容、性能比较、官方采用、生态归属、代码规模、开源范围、选型动因和论文成果逐项拆开。",
        "若识别到推理引擎等技术产品，补充带 technologyType 和 comparisonTargets 的 technologies 记录；不得靠名称猜测类型。",
        "原文没有的主体、金额、币种、日期、身份、因果关系和技术结论一律不得补。",
        "不得重复已抽取主张；相关行业背景和竞品信息只能保留实际主体并归入技术或市场竞争，不得写成目标公司事实；目录、页眉页脚和无关内容不形成 claim。",
        "如果没有遗漏，claims、technologies 和 coverage 全部返回空数组。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "audit_missing_meeting_company_claims",
        requestedCompanyName: request.requestedCompanyName || "",
        sourceId,
        pages,
        digestChecklist: digestItems,
        firstPass: {
          identity: extracted.identity || {},
          technologies: extracted.technologies || [],
          claims: extracted.claims || [],
          coverage: extracted.coverage || []
        },
        outputSchema: {
          identity: {},
          technologies: [technologySchema()],
          claims: [claimSchema({ includePage: true })],
          coverage: [{
            domain: "",
            status: "covered|not_mentioned",
            reason: ""
          }]
        }
      })
    }
  ];
}

function buildResearchAnalysisMessages({
  identity = {},
  materialClaims = [],
  technologies = [],
  pages = []
} = {}) {
  return [
    {
      role: "system",
      content: [
        "你是公司互联网资料和技术证据的结构化审校器。",
        "先判断每个网页是否属于目标公司或目标技术，再抽取网页正文明确支持的主张。",
        "搜索摘要不是证据；bodyAvailable=false 的页面不得产出事实主张。",
        "公司官网、公司公告和管理层采访属于公司自述；投资方公告只支持其明确陈述的融资参与和金额。",
        "监管记录、企业登记、专利法律状态只在其实际记录范围内具有权威性。",
        "不要因为多个转载重复同一数字就视为独立确认。",
        "保留数值的主体、期间、单位、币种、口径和测试条件；缺失时留空。",
        "不要把合作推断为付费客户，不要把产品发布推断为规模部署，不要把专利数量推断为技术领先。",
        "逐条核实材料中的产品/技术原子主张，尤其是兼容范围、性能倍数、测试方法、官方主推或替代、基金会归属、代码规模、芯片数量、唯一性和论文录用。",
        "推理引擎行业研究应提取可由正文支持的架构路线、模型/芯片生态、benchmark 方法与可比性、开源成熟度、主要竞品及各自适用边界；行业判断写入 technology 或 marketCompetition。",
        "商业模式研究既包括目标公司的已证实模式，也包括明确标出主体的同类公司模式。竞品或同类公司的事实必须保留其 subjectId、peerCompany 和 businessModelType，禁止写成目标公司事实。",
        "允许接受与目标技术、竞品格局或同类公司商业模式直接相关的网页；matchedEntity 必须写明实际主体。与研究主题无关的同名主体仍应 rejected。",
        "当 targetIdentity.ambiguous=true 时，只命中目标名称、但没有同时匹配材料中的产品、技术、团队、行业或其他身份锚点的网页必须 rejected；不得用同名代币、娱乐项目或其他行业主体补全公司概要。",
        "identityResolution 只能基于正文可用且 entityDecision=accepted 的来源；无法可靠确认时保持 ambiguous=true，禁止仅凭相似名称合并实体。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "audit_company_and_technology_sources",
        targetIdentity: identity,
        targetMaterialClaims: materialClaims,
        targetTechnologies: technologies,
        outputSchema: {
          identityResolution: {
            canonicalName: "",
            legalName: "",
            englishName: "",
            aliases: [],
            website: "",
            headquarters: "",
            foundedAt: "",
            industry: "",
            stage: "",
            confidence: 0,
            ambiguous: true,
            candidateNames: [],
            sourceIds: [],
            rationale: ""
          },
          sourceAssessments: [{
            sourceId: "",
            entityDecision: "accepted|rejected|unknown",
            confidence: 0,
            matchedEntity: "",
            reason: "",
            sourceType: "regulatory|registry|patent|paper|standard|company_official|management_statement|investor|customer|partner|media|database|web",
            relationToTarget: "target_company|peer_company|technology_project|independent",
            publisherIdentity: "",
            independenceKey: "",
            authoritativeFor: []
          }],
          claims: [claimSchema({ includeSourceId: true, includeSubjectId: true })]
        },
        pages
      })
    }
  ];
}

function buildReportSynthesisMessages({ identity = {}, claims = [], coverage = [] } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是公司研究报告的结构化编辑器。",
        "只能改写提供的 claims，不得新增事实、数字、人物、客户、融资或技术结论。",
        "每个输出条目必须列出支撑它的 claimIds；没有 claimIds 的条目无效。",
        "尽可能把所有与目标公司有关的 claims 编入对应栏目；不得只保留摘要、融资或技术亮点而静默丢弃材料细节。",
        "报告不设置 PDF 内容详述或逐页复述栏目；材料中的观点、计划、问题、待办、行业背景和竞争比较应在保持主体与性质的前提下，尽量编入战略、经营、技术、市场竞争或风险等现有栏目。",
        "同类原子主张可以合并成可读段落，但不得因合并而改变原意、丢失限定条件或遗漏 claimIds。",
        "产品与服务按具体产品组织；兼容范围、性能比较、官方采用、生态/开源、选型动因和科研成果必须可辨识，不得重新压成一段难以核验的长句。",
        "核心技术研究需把目标公司的技术事实与外部行业情况分开：行业架构路线、模型/芯片生态、benchmark 可比性、主要竞品和适用边界只能来自相应外部 claims。",
        "商业模式先写目标公司已有证据支持的模式，再写同类公司目前采用的模式。peer_business_model 必须点明 peerCompany/subjectId，不得据此推断目标公司已经采用该模式。",
        "不得把“类似公司普遍如此”写成目标公司的既成事实；证据不足时保留为信息缺口，不输出推测。",
        "reported/unverified 数据只能忠实改写，不得提升为已核实事实；来源状态由报告渲染器统一展示，不要逐条添加“材料称”“公司称”或“尚未核实”等重复前后缀。",
        "conflicted 数据只能写入冲突或风险，不得选出单一答案。",
        "analysis 只能基于列出的 claimIds，并明确为分析判断。",
        "空栏目返回空数组，不输出占位句。",
        "只返回 JSON。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "build_company_report_sections",
        identity,
        sectionKeys: REPORT_SECTION_KEYS,
        itemSchema: { text: "", claimIds: [], kind: "fact|analysis|conflict" },
        claims,
        coverage
      })
    }
  ];
}

function technologySchema() {
  return {
    key: "",
    name: "",
    aliases: [],
    technologyType: "inference_engine|model|algorithm|platform|hardware|other",
    comparisonTargets: [],
    claimIds: []
  };
}

function claimSchema({ includePage = false, includeSourceId = false, includeSubjectId = false } = {}) {
  return {
    id: "",
    ...(includeSourceId ? { sourceId: "" } : {}),
    ...(includeSubjectId ? { subjectId: "" } : {}),
    text: "",
    domain: "companyBasic|positioning|leadership|products|technology|customers|businessModel|goToMarket|marketCompetition|operations|financials|funding|strategy|risks",
    claimCategory: "general|product_identity|model_compatibility|hardware_compatibility|performance_benchmark|official_adoption|ecosystem_affiliation|codebase_metric|open_source_scope|selection_driver|research_output|technology_principle|industry_landscape|competitor_comparison|business_model|peer_business_model",
    productName: "",
    technologyName: "",
    technologyType: "inference_engine|model|algorithm|platform|hardware|other",
    relatedEntities: [],
    comparisonTarget: "",
    businessModelType: "",
    peerCompany: "",
    industryScope: "",
    metric: "",
    value: null,
    rawValue: "",
    unit: "",
    currency: "",
    period: "",
    periodStart: "",
    periodEnd: "",
    asOfDate: "",
    scope: "",
    methodology: "",
    ...(includePage ? { page: 1 } : {}),
    confidence: 0
  };
}

module.exports = {
  buildDocumentAnalysisMessages,
  buildDocumentCoverageAuditMessages,
  buildReportSynthesisMessages,
  buildResearchAnalysisMessages
};
