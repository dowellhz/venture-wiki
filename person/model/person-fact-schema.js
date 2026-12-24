const PERSON_FACT_ROW_DEFINITIONS = {
  current_role: {
    label: "当前身份",
    fields: {
      rawOrganization: "来源原文里出现的组织相关短语，保留别名括号但不要扩写。",
      canonicalOrganization: "确认后的公司实体名；无法确认时留空。",
      organizationType: "组织短语类型，只能是 company、alias、product、headline、technology、event、unknown。",
      matchesContextCompany: "该组织是否匹配本次关联公司上下文，布尔值。",
      organization: "仅当确认是公司实体时填写规范公司名；产品、技术路线、新闻标题、英文缩写别名不要填。",
      role: "当前职位或头衔，例如 CEO、创始人兼 CEO。",
      period: "任期，只在来源明确写出时填写；当前任职可写“当前任职”。",
      location: "地点，只在来源明确写出时填写。"
    },
    display: "第一行显示 role；第二行显示 organization；第三行显示 period/location。"
  },
  work_experience: {
    label: "工作经历",
    fields: {
      organization: "曾任或现任组织名称，只能是机构名，不包含“曾任/负责/他在”等叙述。",
      role: "职位、职责或头衔，只能是职位短语。",
      period: "任期，例如 2020 - 2023、当前任职；没有证据则留空。",
      location: "地点，只在来源明确写出时填写。"
    },
    display: "第一行显示 role；第二行显示 organization；第三行显示 period/location。"
  },
  education: {
    label: "教育经历",
    fields: {
      school: "学校或教育机构名称，只能是机构名；不能包含“他/她拥有/毕业于/获得/就读于”等叙述。",
      degree: "学位或学历层级，例如 本科、学士、硕士、博士、MBA。",
      field: "专业或研究方向，例如 化学、计算机科学；没有证据则留空。",
      period: "就读或毕业时间；没有证据则留空。"
    },
    display: "第一行显示 degree + field；第二行显示 school；第三行显示 period。"
  }
};

const PERSON_FACT_EXTRACTION_PRINCIPLE = [
  "人物事实抽取遵循：AI 负责理解和抽取，程序负责定义 schema、校验、去重、排序和展示。",
  "不要用正则从自然语言段落中拆出学校、学历、工作经历、观点或成果。",
  "如果来源不是明确的结构化行，必须由 AI cleaner 输出结构化 fact；AI 没有输出时程序不补猜。"
].join("\n");

function buildPersonFactRowDefinitionPrompt() {
  return [
    PERSON_FACT_EXTRACTION_PRINCIPLE,
    Object.entries(PERSON_FACT_ROW_DEFINITIONS)
      .map(([type, definition]) => [
      `${type}（${definition.label}）`,
      ...Object.entries(definition.fields).map(([field, text]) => `- ${field}: ${text}`),
      `- display: ${definition.display}`
      ].join("\n"))
      .join("\n\n")
  ].join("\n\n");
}

module.exports = {
  PERSON_FACT_ROW_DEFINITIONS,
  PERSON_FACT_EXTRACTION_PRINCIPLE,
  buildPersonFactRowDefinitionPrompt
};
