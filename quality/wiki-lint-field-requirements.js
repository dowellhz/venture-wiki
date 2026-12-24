"use strict";

const DEFAULT_REQUIREMENT = {
  field: "",
  label: "",
  purpose: "补充该字段中缺失但来源可直接证明的事实。",
  shouldContain: [],
  mustNotContain: [
    "来源无法直接证明的推断",
    "待补充、待核验、未披露、暂无、不详等占位内容",
    "只改变表述但没有新增事实的信息"
  ],
  evidenceRequirement: "候选内容必须由本次 retrievedMaterials 中的 quote/snippet 直接支撑。",
  autoApplyPreference: "review_required"
};

const FIELD_REQUIREMENTS = {
  "summary": {
    label: "摘要",
    purpose: "用一两句话概括公司是谁、做什么、服务哪些客户或场景。",
    shouldContain: ["公司定位", "核心产品或服务", "主要客户/行业场景，如来源有"],
    mustNotContain: ["融资历史堆叠", "未经来源支持的行业领先判断", "营销口号"],
    evidenceRequirement: "必须由官网、公司介绍、融资新闻或可信报道直接支撑。",
    autoApplyPreference: "review_required"
  },
  "sections.公司简介": {
    label: "公司简介",
    purpose: "说明公司基本定位、核心能力、主要业务和服务场景。",
    shouldContain: ["公司定位", "核心能力", "服务对象或应用场景"],
    mustNotContain: ["无来源的市场规模判断", "重复融资列表"],
    evidenceRequirement: "优先使用官网、公司介绍、融资新闻或权威报道。",
    autoApplyPreference: "review_required"
  },
  "sections.投资领域": {
    label: "投资领域",
    purpose: "归纳公司所属投资赛道和细分方向。",
    shouldContain: ["一级/二级领域", "细分应用方向"],
    mustNotContain: ["过宽泛的单词标签", "与公司业务无关的热门赛道"],
    evidenceRequirement: "必须能从公司产品、客户或业务描述中直接归纳。",
    autoApplyPreference: "review_required"
  },
  "sections.CEO": {
    label: "CEO",
    purpose: "记录来源明确披露的 CEO/首席执行官及其关键背景。",
    shouldContain: ["姓名", "CEO/首席执行官头衔", "教育或过往履历，如来源有"],
    mustNotContain: ["仅由法定代表人、董事长、总经理、股东、高管推断为 CEO", "没有 CEO 头衔来源支撑的人名", "把创始团队整体写入 CEO"],
    evidenceRequirement: "来源必须明确写 CEO、首席执行官或英文 Chief Executive Officer；工商身份不能替代 CEO。",
    autoApplyPreference: "review_required"
  },
  "sections.创始团队": {
    label: "创始团队",
    purpose: "记录创始人、联合创始人、核心团队、带队负责人或关键技术/商业负责人。",
    shouldContain: ["创始人/联合创始人姓名", "核心团队成员及职责", "关键履历，如来源有"],
    mustNotContain: ["仅由法定代表人、股东、高管推断为创始团队", "只列投资方或出资股东", "覆盖原有团队重要事实"],
    evidenceRequirement: "来源必须明确写创始人、联合创始人、核心团队、带队、负责人、管理团队或相当表述。",
    autoApplyPreference: "review_required"
  },
  "sections.核心业务": {
    label: "核心业务",
    purpose: "说明公司实际做的核心业务和交付内容。",
    shouldContain: ["主要产品/服务", "核心技术或能力", "目标客户/应用场景"],
    mustNotContain: ["空泛愿景", "没有来源的商业化判断"],
    evidenceRequirement: "必须由官网、产品介绍、融资新闻或客户案例支撑。",
    autoApplyPreference: "quality_gate"
  },
  "sections.商业模式": {
    label: "商业模式",
    purpose: "说明公司如何收费或创造收入。",
    shouldContain: ["收入来源", "销售/订阅/服务/硬件/平台模式", "客户类型"],
    mustNotContain: ["没有来源的盈利能力判断", "只写业务介绍不写收入逻辑"],
    evidenceRequirement: "优先使用公司披露、融资报道、客户案例；没有明确来源时不要猜。",
    autoApplyPreference: "review_required"
  },
  "sections.本轮融资": {
    label: "本轮融资",
    purpose: "记录最近一轮融资事件。",
    shouldContain: ["融资时间", "轮次", "金额", "投资方", "资金用途或业务背景，如来源有"],
    mustNotContain: ["历史多轮融资堆叠", "没有来源的估值推断", "把传闻当成已完成融资"],
    evidenceRequirement: "必须有融资新闻、公司公告、投资机构披露或可信数据库直接支撑；金额/轮次/投资方冲突时不要自动修补。",
    autoApplyPreference: "review_required"
  },
  "sections.融资历史": {
    label: "融资历史",
    purpose: "按时间记录多轮融资。",
    shouldContain: ["时间", "轮次", "金额", "投资方"],
    mustNotContain: ["重复本轮融资", "无来源的轮次补全", "互相冲突的融资金额混写"],
    evidenceRequirement: "每条融资都必须有明确来源；冲突时进入人工审核。",
    autoApplyPreference: "review_required"
  },
  "sections.财务与经营数据": {
    label: "财务与经营数据",
    purpose: "记录来源披露的收入、订单、客户数、产能、交付量等经营指标。",
    shouldContain: ["指标名称", "数值", "时间范围", "来源语境"],
    mustNotContain: ["无时间范围的估算", "模型推断的财务数据", "行业数据冒充公司数据"],
    evidenceRequirement: "必须有逐字可追溯的公开披露或材料证据。",
    autoApplyPreference: "review_required"
  },
  "sections.风险与问题": {
    label: "风险与问题",
    purpose: "记录真正需要核验或公开披露的风险。",
    shouldContain: ["来源缺失", "融资金额/轮次冲突", "投资方未披露", "公开争议/监管事项"],
    mustNotContain: ["仅因为某个业务字段为空就列风险", "无来源的主观唱空", "泛泛而谈的竞争风险"],
    evidenceRequirement: "只有来源缺失、融资冲突、投资方未披露、监管/争议等真实风险才写入。",
    autoApplyPreference: "review_required"
  },
  "sections.观点": {
    label: "观点",
    purpose: "基于已证实事实给出简短投资观察或关注点。",
    shouldContain: ["事实依据", "机会或关注点", "不确定性"],
    mustNotContain: ["无依据的推荐", "夸张判断", "和来源无关的宏观评论"],
    evidenceRequirement: "观点必须显式依托条目已有事实或本次 evidence。",
    autoApplyPreference: "review_required"
  },
  "sections.公司定位": {
    label: "公司定位",
    purpose: "一句话说明公司在产业链和市场中的角色。",
    shouldContain: ["赛道", "产品/技术", "服务对象"],
    mustNotContain: ["过宽泛标签", "未被来源支撑的领先地位"],
    evidenceRequirement: "必须由公司业务材料直接支撑。",
    autoApplyPreference: "quality_gate"
  },
  "sections.产品与服务": {
    label: "产品与服务",
    purpose: "列出主要产品、服务和解决方案。",
    shouldContain: ["产品名称", "功能", "客户/应用场景"],
    mustNotContain: ["没有公司主体关系的行业产品", "纯营销话术"],
    evidenceRequirement: "必须来自官网产品页、新闻报道或材料说明。",
    autoApplyPreference: "quality_gate"
  },
  "sections.经营进展": {
    label: "经营进展",
    purpose: "记录近期可证实的业务、融资、客户、产品、交付或研发进展。",
    shouldContain: ["时间", "事件", "业务含义", "来源"],
    mustNotContain: ["过期旧闻伪装成最新进展", "无来源的业务状态", "单纯字段为空导致的待核验"],
    evidenceRequirement: "来源必须明确披露事件；不确定时间或主体时不要自动修补。",
    autoApplyPreference: "review_required"
  },
  "sections.官网": {
    label: "官网",
    purpose: "记录公司官方网站。",
    shouldContain: ["官网 URL"],
    mustNotContain: ["招聘页/新闻页冒充官网", "投资方页面冒充官网"],
    evidenceRequirement: "优先使用搜索结果官网、公司材料或已验证来源。",
    autoApplyPreference: "quality_gate"
  },
  "sections.成立时间": {
    label: "成立时间",
    purpose: "记录公司成立时间。",
    shouldContain: ["年份或具体日期"],
    mustNotContain: ["融资日期冒充成立时间"],
    evidenceRequirement: "必须由工商信息、官网或可信报道直接支撑。",
    autoApplyPreference: "quality_gate"
  },
  "sections.总部/所在地": {
    label: "总部/所在地",
    purpose: "记录总部或主要所在地。",
    shouldContain: ["城市/地区/国家"],
    mustNotContain: ["活动地点冒充总部", "投资方所在地冒充公司所在地"],
    evidenceRequirement: "必须由公司介绍、工商信息或可信报道直接支撑。",
    autoApplyPreference: "quality_gate"
  },
  "sections.客户/案例": {
    label: "客户/案例",
    purpose: "记录已披露客户、合作方、落地案例或服务行业。",
    shouldContain: ["客户/合作方名称", "应用场景", "合作/部署事实"],
    mustNotContain: ["潜在客户推断", "行业泛称冒充客户名单"],
    evidenceRequirement: "必须有公司披露、客户案例或新闻报道直接支撑。",
    autoApplyPreference: "review_required"
  }
};

function getFieldRequirement(field) {
  const key = String(field || "").trim();
  const spec = FIELD_REQUIREMENTS[key] || {};
  return {
    ...DEFAULT_REQUIREMENT,
    ...spec,
    field: key,
    label: spec.label || key
  };
}

function buildFieldRequirementPrompt(field) {
  const spec = getFieldRequirement(field);
  return {
    field: spec.field,
    label: spec.label,
    purpose: spec.purpose,
    shouldContain: spec.shouldContain,
    mustNotContain: spec.mustNotContain,
    evidenceRequirement: spec.evidenceRequirement,
    autoApplyPreference: spec.autoApplyPreference
  };
}

module.exports = {
  FIELD_REQUIREMENTS,
  getFieldRequirement,
  buildFieldRequirementPrompt
};
