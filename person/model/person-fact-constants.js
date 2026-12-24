(function initWikiPersonFactConstants(global) {
  const FACT_SECTION_MAP = {
    profile: "人物简介",
    current_role: "当前身份",
    work_experience: "工作经历",
    education: "教育经历",
    news: "相关新闻",
    opinion: "发表观点",
    external_link: "外部链接",
    risk: "风险与争议"
  };

  const MANAGED_PERSON_SECTIONS = new Set([
    "人物摘要",
    "人物档案",
    "人物简介",
    "关联公司",
    "当前任职",
    "当前身份",
    "工作经历",
    "教育经历",
    "教育背景",
    "创业/项目经历",
    "观点与成果",
    "研究与成果",
    "相关新闻",
    "发表观点",
    "公开链接",
    "外部链接",
    "来源备注",
    "一句话简介",
    "公司基本信息",
    "创始团队",
    "公司定位",
    "产品与服务",
    "技术与能力",
    "商业模式",
    "市场与行业",
    "客户与案例",
    "经营进展",
    "融资与股东"
  ]);

  const SOURCE_RELIABILITY = {
    internal: "medium",
    official: "high",
    career_profile: "high",
    database: "medium",
    media: "medium",
    social: "low",
    academic: "high",
    regulatory: "high",
    manual: "medium"
  };

  const api = {
    FACT_SECTION_MAP,
    MANAGED_PERSON_SECTIONS,
    SOURCE_RELIABILITY
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactConstants = api;
})(typeof window !== "undefined" ? window : globalThis);
