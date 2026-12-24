const COMPANY_INTRO_MODULE_ORDER = [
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
];

const COMPANY_INTRO_FIELD_ORDER = {
  一句话简介: ["一句话简介"],
  公司基本信息: ["公司名称", "成立时间", "总部地点", "所属行业", "公司阶段", "官网 / 产品链接", "官网", "产品链接"],
  创始团队: ["创始人背景", "核心团队背景", "团队能力特点"],
  公司定位: ["目标客户", "核心场景", "解决的问题", "公司愿景"],
  产品与服务: ["核心产品", "产品功能", "使用场景", "产品形态"],
  技术与能力: ["核心技术", "数据能力", "研发能力", "关键壁垒"],
  商业模式: ["收入来源", "定价方式", "销售模式", "交付方式"],
  市场与行业: ["所属赛道", "市场规模", "行业趋势", "主要竞品"],
  客户与案例: ["目标客户类型", "代表客户", "典型案例", "客户反馈"],
  经营进展: ["收入情况", "用户 / 客户数量", "用户/客户数量", "增长数据", "重要里程碑"],
  融资与股东: ["融资历史", "主要投资方", "当前轮次", "估值情况"]
};

function companyIntroModuleIndex(heading) {
  const title = String(heading || "").replace(/^\d{1,2}\.\s*/, "").trim();
  const index = COMPANY_INTRO_MODULE_ORDER.indexOf(title);
  return index === -1 ? 999 : index;
}

function companyIntroFieldIndex(field, order) {
  const label = String(field || "").split(/[:：]/)[0].trim();
  const index = order.indexOf(label);
  return index === -1 ? 999 : index;
}

module.exports = {
  COMPANY_INTRO_MODULE_ORDER,
  COMPANY_INTRO_FIELD_ORDER,
  companyIntroModuleIndex,
  companyIntroFieldIndex
};
