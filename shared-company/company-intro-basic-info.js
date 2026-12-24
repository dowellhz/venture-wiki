const {
  COMPANY_INTRO_MODULES,
  BASIC_INFO_KIND,
  BASIC_INFO_FIELDS,
  BASIC_INFO_LABEL_SOURCE,
  COMPANY_INTRO_HEADING_SOURCE,
  MISSING_VALUE_RE,
  CHINESE_PERSON_NAME_RE,
  ENGLISH_PERSON_NAME_RE
} = require("./company-intro-schema-definition.js");
const {
  cleanValue,
  escapeRegExp,
  stripMissingValuePhrases
} = require("./company-intro-text-utils.js");

const COMPANY_STAGE_EXTRACTION_RULE = "公司阶段只表示融资轮次或资本市场阶段，例如种子轮、A轮、B轮、Pre-IPO、已上市；“临床阶段”“研发阶段”“商业化阶段”属于产品或经营进展，禁止写入公司阶段。没有明确融资轮次时不要输出公司阶段。";

function normalizeBasicInfoFields(value, options = {}) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value : { content: String(value || "") };
  const fields = {};
  for (const field of BASIC_INFO_FIELDS) {
    const fieldOptions = field === "CEO"
      ? { ...options, companyName: fields["公司名称"] || raw.公司名称 || raw.companyName || options.companyName }
      : options;
    const fieldValue = cleanBasicInfoFieldValue(field, raw[field] || raw[normalizeBasicInfoAlias(field)] || "", fieldOptions);
    if (fieldValue) {
      fields[field] = field === "CEO"
        ? cleanCeoName(fieldValue, { ...options, companyName: fields["公司名称"] || raw.公司名称 || raw.companyName })
        : fieldValue;
    }
  }
  return fields;
}

function normalizeBasicInfoDataStructure(value, options = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value.kind === BASIC_INFO_KIND
    ? value.fields || value.basicInfo || value.data || {}
    : value.basicInfo || value.fields || value;
  const fields = normalizeBasicInfoFields(source, options);
  return Object.keys(fields).length ? { kind: BASIC_INFO_KIND, fields } : null;
}

function normalizeAiBasicInfo(parsed = {}) {
  const basicInfo = parsed.basicInfo && typeof parsed.basicInfo === "object" && !Array.isArray(parsed.basicInfo)
    ? parsed.basicInfo
    : {};
  return Object.fromEntries(Object.entries(basicInfo).flatMap(([field, value]) => {
    const text = String(value || "").trim();
    if (!text) return [];
    if (field !== "公司阶段") return [[field, text]];
    const stage = cleanBasicInfoFieldValue("公司阶段", text);
    return stage ? [[field, stage]] : [];
  }));
}

function basicInfoDataToMarkdownText(value, options = {}) {
  const structured = normalizeBasicInfoDataStructure(value, options);
  if (!structured) return "";
  return BASIC_INFO_FIELDS
    .map((field) => structured.fields[field] ? `${field}：${structured.fields[field]}` : "")
    .filter(Boolean)
    .join("\n");
}

function parseBasicInfoFromText(text, title = "") {
  const value = String(text || "");
  const fields = {};
  if (title) fields["公司名称"] = title;
  const founded = value.match(/(?:成立于|成立时间[:：]?)\s*(\d{4}年(?:\d{1,2}月(?:\d{1,2}日)?)?)/);
  if (founded) fields["成立时间"] = founded[1];
  const headquarter = value.match(/(?:总部(?:位于|地址[:：]?|地点[:：]?)|总部所在地[:：]?)([^。；;\n]{2,80})/);
  if (headquarter) fields["总部地址"] = cleanBasicInfoFieldValue("总部地址", headquarter[1]);
  const industry = value.match(/(?:所属行业[:：]?)([^。；;\n]{2,80})/);
  if (industry) fields["所属行业"] = cleanBasicInfoFieldValue("所属行业", industry[1]);
  const stage = value.match(/(?:公司阶段[:：]?)([^。；;\n]{2,80})/);
  if (stage) fields["公司阶段"] = cleanBasicInfoFieldValue("公司阶段", stage[1]);
  const website = value.match(/(?:官网|产品链接)[:：]?\s*((?:https?:\/\/)?[A-Za-z0-9.-]+\.[A-Za-z]{2,}[^\s。；;\n]*)/);
  if (website) fields["官网 / 产品链接"] = cleanValue(website[1]);
  return fields;
}

function cleanCeoName(value, options = {}) {
  const raw = cleanValue(value);
  const companyName = cleanValue(options.companyName || options.title || "");
  const sentenceName = extractCeoNameFromCompanySentence(raw, companyName);
  if (sentenceName) return sentenceName;
  const name = raw
    .replace(/^(现任|担任|由|为|是|创始人|联合创始人|兼任)+/, "")
    .replace(/(?:担任|出任|现任|兼任|负责).*$/, "")
    .replace(/[，,。；;：:].*$/, "")
    .replace(/(?:为|是|任)$/g, "")
    .replace(/(博士后|博士|教授|研究员|院士|老师|先生|女士|总|董|经理)$/g, "")
    .trim();
  const title = cleanValue(options.title || "");
  if (!name || (title && name === title)) return "";
  if (/公司|团队|当前来源|未找到|负责|担任|毕业|曾任|拥有|董事|总经理|负责人|首席|CEO|医疗|科技|药物|机器人|智能|生物|资本|基金|集团|股份|有限|创立|成立|\d{4}年|年/.test(name)) return "";
  if (/^[\u4e00-\u9fa5]{2,4}$/.test(name)) return name;
  if (/^[A-Za-z][A-Za-z\s.-]{1,40}$/.test(name)) return name;
  return "";
}

function extractCeoNameFromCompanySentence(value, companyName = "") {
  const text = cleanValue(value);
  const company = cleanValue(companyName);
  if (!text || !company) return "";
  for (const alias of buildCompanyNameAliases(company)) {
    const escapedCompany = escapeRegExp(alias);
    const patterns = [
      new RegExp(`^(${CHINESE_PERSON_NAME_RE})(?:是|为|现任|担任)${escapedCompany}(?:的)?(?:创始人|联合创始人|CEO|首席执行官|董事长)`),
      new RegExp(`^(${CHINESE_PERSON_NAME_RE})，?${escapedCompany}(?:的)?(?:创始人|联合创始人|CEO|首席执行官|董事长)`),
      new RegExp(`^${escapedCompany}(?:的)?(?:创始人兼CEO|创始人兼首席执行官|创始人|联合创始人|CEO|首席执行官|董事长)(?:为|是|：|:)?\\s*(${CHINESE_PERSON_NAME_RE})`),
      new RegExp(`^(${ENGLISH_PERSON_NAME_RE})(?: is| serves as|,)?\\s+${escapedCompany}(?:'s)?\\s+(?:founder|co-founder|CEO)`, "i")
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      const name = cleanValue(match?.[1] || "");
      if (/^[\u4e00-\u9fa5]{2,4}$/.test(name) || /^[A-Za-z][A-Za-z\s.-]{1,40}$/.test(name)) return name;
    }
  }
  return "";
}

function buildCompanyNameAliases(companyName = "") {
  const aliases = new Set();
  const value = cleanValue(companyName);
  if (!value) return [];
  aliases.add(value);
  const noParen = cleanValue(value.replace(/[（(][^（）()]*[）)]/g, ""));
  if (noParen) aliases.add(noParen);
  for (const item of Array.from(aliases)) {
    const shortName = cleanValue(item.replace(/(?:有限责任公司|股份有限公司|有限公司|集团|公司)$/g, ""));
    if (shortName && shortName.length >= 2) aliases.add(shortName);
  }
  return Array.from(aliases).sort((a, b) => b.length - a.length);
}

function normalizeBasicInfoLabel(label) {
  const value = String(label || "").trim().replace(/\s+/g, " ");
  const aliases = {
    首席执行官: "CEO",
    总部地点: "总部地址",
    总部所在地: "总部地址",
    官网: "官网 / 产品链接",
    产品链接: "官网 / 产品链接",
    "官网/产品链接": "官网 / 产品链接",
    官网链接: "官网 / 产品链接"
  };
  return COMPANY_INTRO_MODULES[1].fields.includes(value) ? value : aliases[value] || "";
}

function cleanBasicInfoFieldValue(field, value, options = {}) {
  const label = normalizeBasicInfoLabel(field) || field;
  let text = stripMissingValuePhrases(value);
  if (!text || MISSING_VALUE_RE.test(text)) return "";
  text = text
    .split(new RegExp(`\\s+(?=(?:${BASIC_INFO_LABEL_SOURCE})[:：]|\\d{1,2}\\.\\s*(?:${COMPANY_INTRO_HEADING_SOURCE})[:：]?)`))[0]
    .replace(/[；;。]\s*$/, "")
    .trim();
  if (!text || MISSING_VALUE_RE.test(text)) return "";
  if (label === "CEO") return cleanCeoName(text, options);
  if (label === "成立时间") return cleanBasicInfoDate(text);
  if (label === "公司阶段") return cleanCompanyStageValue(text);
  if (label === "所属行业") return cleanIndustryValue(text);
  if (label === "总部地址") return cleanHeadquarterValue(text);
  if (label === "官网 / 产品链接") return cleanWebsiteValue(text);
  return text.length > 80 ? "" : text;
}

function cleanBasicInfoDate(value) {
  const text = cleanValue(value);
  const match = text.match(/\d{4}年(?:\d{1,2}月(?:\d{1,2}日)?)?/);
  return match?.[0] || (text.length <= 20 ? text : "");
}

function cleanCompanyStageValue(value) {
  const text = cleanValue(value);
  if (/\bpre[-\s]?seed(?:\s+round)?\b(?:轮)?/i.test(text)) return "Pre-Seed轮";
  if (/\bseed(?:\s+round)?\b(?:轮)?/i.test(text)) return "种子轮";
  if (/\bangel(?:\s+round)?\b(?:轮)?/i.test(text)) return "天使轮";
  const preSeries = text.match(/\bpre[-\s]?(?:series\s+)?([A-J])(?:[-\s]?(\d+))?(\+{0,3})(?:\s+round)?\b/i);
  if (preSeries) return `Pre-${preSeries[1].toUpperCase()}${preSeries[2] || ""}${preSeries[3] || ""}轮`;
  const series = text.match(/\bseries\s+([A-J])(?:[-\s]?(\d+))?(\+{0,3})(?:\s+round)?\b/i);
  if (series) return `${series[1].toUpperCase()}${series[2] || ""}${series[3] || ""}轮`;
  const match = text.match(/(?:^|[^A-Za-z])((?:种子|天使|Pre-[A-J](?:-?\d+)?|[A-J](?:-?\d+)?|pre-IPO|IPO|战略)(?:\+{0,3})轮|上市申请阶段|已上市|连续多轮|多轮融资)/i);
  if (match) return cleanValue(match[1]);
  return "";
}

function cleanIndustryValue(value) {
  const text = cleanValue(value);
  if (containsBasicInfoBoundaryText(text)) return "";
  if (isInvalidIndustryValue(text)) return "";
  return text.length <= 30 ? text : "";
}

function isInvalidIndustryValue(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  if (/^(?:未披露|未提供|暂无|未知|不详|无)(?:\s|$|[，,。；;：:]|新闻|消息|报道)/.test(text)) return true;
  if (/[。；;]|\.{3}|…/.test(text)) return true;
  if (/(?:新闻|消息|报道).*(?:是一个|是一家|业务|平台|融资|完成|宣布)/.test(text)) return true;
  if (/(?:是一个|是一家|业务涵盖|核心业务|完成.*融资|获得.*投资|由.*投资)/.test(text)) return true;
  return false;
}

function cleanHeadquarterValue(value) {
  const text = cleanValue(value);
  if (containsBasicInfoBoundaryText(text)) return "";
  return text.length <= 40 ? text : "";
}

function cleanWebsiteValue(value) {
  const text = cleanValue(value);
  const match = text.match(/(?:https?:\/\/)?[A-Za-z0-9.-]+\.[A-Za-z]{2,}[^\s。；;]*/);
  return match?.[0] || "";
}

function containsBasicInfoBoundaryText(value) {
  return new RegExp(`(?:${BASIC_INFO_LABEL_SOURCE})[:：]|\\d{1,2}\\.\\s*(?:${COMPANY_INTRO_HEADING_SOURCE})`).test(String(value || ""));
}

function normalizeBasicInfoAlias(field) {
  if (field === "官网 / 产品链接") return "官网";
  if (field === "总部地址") return "总部地点";
  return field;
}

module.exports = {
  COMPANY_STAGE_EXTRACTION_RULE,
  normalizeBasicInfoFields,
  normalizeAiBasicInfo,
  normalizeBasicInfoDataStructure,
  basicInfoDataToMarkdownText,
  parseBasicInfoFromText,
  cleanCeoName,
  cleanBasicInfoFieldValue,
  normalizeBasicInfoLabel,
  normalizeBasicInfoAlias
};
