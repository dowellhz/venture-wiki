const {
  COMPANY_INTRO_MODULES,
  COMPANY_INTRO_HEADING_SOURCE,
  PROGRESS_SUBSECTIONS
} = require("./company-intro-schema-definition.js");
const {
  cleanCeoName,
  normalizeBasicInfoFields
} = require("./company-intro-basic-info.js");
const {
  dedupeFinancingRounds,
  containsFinancingMarkdownTable,
  looksLikeFinancingRound,
  normalizeFinancingRound,
  parseFinancingRound,
  parseMarkdownFinancingTableRows
} = require("./company-intro-financing.js");
const {
  dedupeProgressSentences,
  dedupeFinancialRows,
  extractFinancialRows,
  firstAliasValue,
  isFinancialProgressText,
  moveFinancialProgressText,
  normalizeFinancialRow,
  parseProgressSubsectionsFromText
} = require("./company-intro-progress.js");
const { parseCompanyIntroText } = require("./company-intro-parser.js");
const {
  cleanValue,
  normalizeComparableText,
  objectToContent,
  textSimilarity
} = require("./company-intro-text-utils.js");

function normalizeCompanyIntroData(input, options = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input)
    ? input
    : parseCompanyIntroText(String(input || ""));
  const data = {};
  for (const module of COMPANY_INTRO_MODULES) {
    const value = source[module.key] || source[module.title] || {};
    data[module.key] = normalizeModuleValue(module, value, options);
  }
  repairEmbeddedCompanyIntroModules(data, options);
  repairBasicInfoCeo(data, options);
  repairDuplicateProductTechnology(data);
  return pruneCompanyIntroData(data);
}

function repairBasicInfoCeo(data, options = {}) {
  if (!data?.basicInfo) return;
  const current = cleanCeoName(data.basicInfo.CEO || "", { ...options, companyName: data.basicInfo.公司名称 || options.companyName });
  if (current) {
    data.basicInfo.CEO = current;
    return;
  }
  delete data.basicInfo.CEO;
}

function repairDuplicateProductTechnology(data) {
  const products = cleanValue(data?.products?.content || "");
  const technology = cleanValue(data?.technology?.content || "");
  if (!products || !technology) return;
  if (textSimilarity(products, technology) < 0.86) return;
  const split = splitProductTechnologyText(products);
  if (split.products) data.products = { content: split.products };
  if (split.technology) data.technology = { content: split.technology };
  else delete data.technology;
}

function splitProductTechnologyText(text) {
  const sentences = splitIntroSentences(text);
  const technologySentences = [];
  const productSentences = [];
  for (const sentence of sentences) {
    if (isStrongTechnologySentence(sentence)) technologySentences.push(sentence);
    else if (isProductSentence(sentence)) productSentences.push(sentence);
    else if (isTechnologySentence(sentence)) technologySentences.push(sentence);
  }
  const technology = dedupeSentences(technologySentences).join(" ");
  let products = dedupeSentences(productSentences).join(" ");
  if (!products) {
    products = dedupeSentences(sentences.filter((sentence) => !technologySentences.includes(sentence))).join(" ");
  }
  if (textSimilarity(products, technology) >= 0.86) return { products: cleanValue(text), technology: "" };
  return { products: cleanValue(products || text), technology: cleanValue(technology) };
}

function splitIntroSentences(text) {
  return cleanValue(text)
    .split(/(?<=[。.!！？?；;])\s*|\n+/)
    .map((sentence) => cleanValue(sentence))
    .filter(Boolean);
}

function isTechnologySentence(sentence) {
  const text = cleanValue(sentence);
  if (!text) return false;
  return /(核心技术|技术平台|技术路线|技术能力|底层技术|算法|模型|大模型|架构|系统架构|芯片架构|操作系统|引擎|平台能力|数据能力|数据引擎|研发能力|专利|壁垒|算力|传感器|控制器|自研|软硬协同|端到端|强化学习|世界模型|推理|训练|闭环|精度|性能|低功耗|高能效|工艺|材料|抗体|靶点|管线|临床|研发)/i.test(text);
}

function isStrongTechnologySentence(sentence) {
  return /^(?:公司)?(?:核心技术|技术平台|技术路线|技术能力|底层技术|自研|采用|基于|依托|通过|研发能力|算法|模型|芯片架构|系统架构)/i.test(cleanValue(sentence));
}

function isProductSentence(sentence) {
  const text = cleanValue(sentence);
  if (!text) return false;
  return /(产品|服务|解决方案|硬件|软件|平台|系统|工具|套件|机器人|设备|芯片|计算卡|传感器|业务|客户|场景|应用|交付|面向|提供|覆盖|包括|推出|主要用于|产品线|矩阵|SaaS|API)/i.test(text);
}

function dedupeSentences(sentences = []) {
  const seen = new Set();
  const result = [];
  for (const sentence of sentences) {
    const key = normalizeComparableText(sentence);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(sentence);
  }
  return result;
}

function repairEmbeddedCompanyIntroModules(data, options = {}) {
  const oneLine = cleanValue(data?.oneLine?.content || "");
  if (!oneLine || !new RegExp(`\\b\\d{1,2}\\.\\s*(?:${COMPANY_INTRO_HEADING_SOURCE})`).test(oneLine)) return;
  const parsed = parseCompanyIntroText(oneLine);
  let foundEmbeddedModule = false;
  for (const module of COMPANY_INTRO_MODULES) {
    if (module.key === "oneLine") continue;
    const parsedValue = parsed[module.key];
    if (!parsedValue) continue;
    foundEmbeddedModule = true;
    const normalized = normalizeModuleValue(module, parsedValue, options);
    if (!moduleValueHasContent(data[module.key])) data[module.key] = normalized;
  }
  if (!foundEmbeddedModule) return;
  const prefix = cleanValue(oneLine.split(new RegExp(`\\b\\d{1,2}\\.\\s*(?:${COMPANY_INTRO_HEADING_SOURCE})`))[0] || "");
  if (prefix && !/^(?:当前来源未找到|需补充材料|需人工核验)/.test(prefix)) data.oneLine = { content: prefix };
  else delete data.oneLine;
}

function moduleValueHasContent(value) {
  if (!value || typeof value !== "object") return false;
  return Object.values(value).some((fieldValue) => {
    if (Array.isArray(fieldValue)) return fieldValue.length > 0;
    return cleanValue(fieldValue);
  });
}

function normalizeModuleValue(module, value, options = {}) {
  if (module.key === "basicInfo") {
    return normalizeBasicInfoFields(value, options);
  }
  if (module.key === "financing") {
    const raw = value && typeof value === "object" && !Array.isArray(value) ? value : { content: String(value || "") };
    const contentText = String(raw.content || "");
    const markdownRows = parseMarkdownFinancingTableRows(contentText);
    const textRounds = contentText
      .split(/\n+/)
      .map((line) => line.trim())
      .filter((line) => !line.includes("|") && looksLikeFinancingRound(line))
      .map(parseFinancingRound)
      .filter(Boolean);
    const rounds = dedupeFinancingRounds([
      ...(Array.isArray(raw.rounds) ? raw.rounds.map(normalizeFinancingRound).filter(Boolean) : []),
      ...markdownRows,
      ...textRounds
    ]);
    const content = cleanValue(raw.content || "");
    const containsTable = containsFinancingMarkdownTable(contentText);
    return { rounds, ...(content && !containsTable && !markdownRows.length && !textRounds.length ? { content } : {}) };
  }
  if (module.key === "progress") {
    const raw = value && typeof value === "object" && !Array.isArray(value) ? value : { content: value };
    const content = cleanValue(raw.content || raw.text || "");
    const rows = [
      ...(Array.isArray(raw.rows) ? raw.rows.map(normalizeFinancialRow).filter(Boolean) : []),
      ...(Array.isArray(raw.financialRows) ? raw.financialRows.map(normalizeFinancialRow).filter(Boolean) : []),
      ...extractFinancialRows(content)
    ];
    const normalized = {};
    for (const section of PROGRESS_SUBSECTIONS) {
      const fieldValue = cleanValue(raw[section.key] || firstAliasValue(raw, section.aliases));
      if (fieldValue) normalized[section.key] = fieldValue;
    }
    Object.assign(normalized, parseProgressSubsectionsFromText(content));
    for (const section of PROGRESS_SUBSECTIONS) {
      if (normalized[section.key]) {
        normalized[section.key] = dedupeProgressSentences(normalized[section.key]);
      }
    }
    moveFinancialProgressText(normalized);
    if (content && !Object.keys(normalized).length) {
      if (isFinancialProgressText(content)) normalized.financialMetrics = content;
      else normalized.overall = content;
    }
    if (rows.length) normalized.rows = dedupeFinancialRows(rows);
    return normalized;
  }
  const content = cleanValue(value?.content || value?.text || objectToContent(value));
  return content ? { content } : {};
}

function pruneCompanyIntroData(data) {
  const next = {};
  for (const module of COMPANY_INTRO_MODULES) {
    const value = data[module.key];
    if (!value || typeof value !== "object") continue;
    if (module.key === "financing") {
      const rounds = Array.isArray(value.rounds) ? value.rounds.filter(Boolean) : [];
      const content = cleanValue(value.content || "");
      if (rounds.length || content) next[module.key] = { ...(rounds.length ? { rounds } : {}), ...(content ? { content } : {}) };
      continue;
    }
    const entries = Object.entries(value).filter(([, fieldValue]) => {
      if (Array.isArray(fieldValue)) return fieldValue.length > 0;
      return cleanValue(fieldValue);
    });
    if (entries.length) next[module.key] = Object.fromEntries(entries);
  }
  return next;
}

module.exports = {
  normalizeCompanyIntroData,
  normalizeModuleValue,
  pruneCompanyIntroData,
  moduleValueHasContent
};
