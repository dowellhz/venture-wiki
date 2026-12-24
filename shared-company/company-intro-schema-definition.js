const COMPANY_INTRO_MODULES = [
  { key: "oneLine", title: "一句话简介", fields: ["content"] },
  { key: "basicInfo", title: "公司基本信息", fields: ["公司名称", "CEO", "成立时间", "总部地址", "所属行业", "公司阶段", "官网 / 产品链接"] },
  { key: "foundingTeam", title: "创始团队", fields: ["content"] },
  { key: "positioning", title: "公司定位", fields: ["content"] },
  { key: "products", title: "产品与服务", fields: ["content"] },
  { key: "technology", title: "技术与能力", fields: ["content"] },
  { key: "businessModel", title: "商业模式", fields: ["content"] },
  { key: "market", title: "市场与行业", fields: ["content"] },
  { key: "customers", title: "客户与案例", fields: ["content"] },
  { key: "progress", title: "经营进展", fields: ["rows", "content"] },
  { key: "financing", title: "融资与股东", fields: ["rounds", "content"] }
];

const BASIC_INFO_SECTION = "公司基本信息";
const BASIC_INFO_KIND = "basicInfoData";
const BASIC_INFO_FIELDS = COMPANY_INTRO_MODULES.find((module) => module.key === "basicInfo").fields;
const TITLE_TO_KEY = {
  ...Object.fromEntries(COMPANY_INTRO_MODULES.map((module) => [module.title, module.key])),
  融资信息: "financing"
};
const PROGRESS_SUBSECTIONS = [
  { key: "overall", title: "总体经营情况", aliases: ["总体经营情况"] },
  { key: "mainBusiness", title: "主营业务进展", aliases: ["主营业务进展"] },
  { key: "financialMetrics", title: "经营指标概述", aliases: ["经营指标概述", "财务指标情况"] },
  { key: "marketCustomers", title: "市场与客户拓展", aliases: ["市场与客户拓展"] },
  { key: "productTechProjects", title: "产品/技术/项目进展", aliases: ["产品/技术/项目进展", "产品技术项目进展", "产品与技术项目进展"] },
  { key: "managementTeam", title: "内部管理与团队建设", aliases: ["内部管理与团队建设"] },
  { key: "issuesRisks", title: "存在问题及风险", aliases: ["存在问题及风险", "问题及风险"] },
  { key: "nextPlan", title: "下一步工作计划", aliases: ["下一步工作计划", "后续工作计划"] }
];
const PROGRESS_TITLE_TO_KEY = Object.fromEntries(PROGRESS_SUBSECTIONS.flatMap((item) => [item.title, ...item.aliases].map((title) => [title, item.key])));
const MISSING_VALUE_RE = /^(?:未提供|暂无(?:具体信息|量化数据|相关信息|公开信息|披露信息|信息|数据)?|未披露|不详|无|当前来源未找到|需补充材料|需人工核验|参见(?:风险与问题|相关章节|上文|下文))[。.\s]*$/;
const COMPANY_INTRO_HEADING_SOURCE = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息";
const BASIC_INFO_LABEL_SOURCE = "公司名称|CEO|首席执行官|成立时间|总部地址|总部地点|总部所在地|所属行业|公司阶段|官网 / 产品链接|官网/产品链接|官网链接|官网|产品链接";
const FOUNDER_ROLE_RE = "(?:创始人|联合创始人|CEO|首席执行官|董事长|总经理)";
const CHINESE_PERSON_NAME_RE = "[\\u4e00-\\u9fa5]{2,4}";
const ENGLISH_PERSON_NAME_RE = "[A-Z][A-Za-z.-]+(?:\\s+[A-Z][A-Za-z.-]+){0,2}";
const FOUNDER_NAME_PATTERNS = [
  new RegExp(`${FOUNDER_ROLE_RE}[^。；\\n]{0,24}${CHINESE_PERSON_NAME_RE}`),
  new RegExp(`${CHINESE_PERSON_NAME_RE}[^。；\\n]{0,16}${FOUNDER_ROLE_RE}`),
  new RegExp(`${ENGLISH_PERSON_NAME_RE}[^。；\\n]{0,24}(?:founder|co-founder|CEO)`, "i")
];

module.exports = {
  COMPANY_INTRO_MODULES,
  BASIC_INFO_SECTION,
  BASIC_INFO_KIND,
  BASIC_INFO_FIELDS,
  TITLE_TO_KEY,
  PROGRESS_SUBSECTIONS,
  PROGRESS_TITLE_TO_KEY,
  MISSING_VALUE_RE,
  COMPANY_INTRO_HEADING_SOURCE,
  BASIC_INFO_LABEL_SOURCE,
  CHINESE_PERSON_NAME_RE,
  ENGLISH_PERSON_NAME_RE,
  FOUNDER_NAME_PATTERNS
};
