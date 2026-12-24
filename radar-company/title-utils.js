const {
  inspectCompanyNameText,
  looksLikeCompanyDescriptionName
} = require("../company/public.js");
const { hasFinancingHeadlineNoise } = require("../shared-company/financing-headline-policy.js");

function inferItjuziCompanyName(title, description = "") {
  const text = cleanCell(title || description);
  const descriptionName = inferCompanyNameFromDescription(description);
  const inferred = inferCompanyNameFromText(text);
  return chooseDescriptionValidatedName(inferred, descriptionName, description);
}

function inferCompanyNameFromText(text) {
  const quoted = text.match(/[“"']([^”"']{2,40})[”"']/);
  if (quoted?.[1] && !/(融资|投资|领投|完成|获得|宣布)/.test(quoted[1])) {
    return cleanCompanyName(quoted[1]);
  }
  const announced = text.match(/^(.+?)(?:宣布已|宣布|已)(?:完成|获得|获)/);
  if (announced?.[1]) return cleanCompanyName(trimCompanyDescriptorPrefix(announced[1]));
  const patterns = [
    /^(.+?)(?:一个月内)?连续完成(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|融资|投资)/i,
    /^(.+?)再(?:获|获得|完成|取得|拿到|得到|得)(?:新一轮|首轮|数[^，,]*|近[^，,]*|超[^，,]*|\d[^，,]*|千万级|亿元)?(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|融资|投资)/i,
    /^(.+?)(?:宣布)?(?:完成|获得|获|取得|拿到|得到|得)(?:新一轮|首轮|数[^，,]*|近[^，,]*|超[^，,]*|\d[^，,]*|千万级|亿元)?(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|融资|投资)/i,
    /^(.+?)(?:新一轮|首轮)?(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F]\+?轮|战略轮融资|战略融资|战略投资|融资|投资)(?:\d|数|超|近|约|，|,|$)/i,
    /^(.+?)(?:完成|获得|获|取得|拿到|得到|得|宣布完成)/,
    /^(.+?)(?:以|是一家|专注|近日)/
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return cleanCompanyName(trimCompanyDescriptorPrefix(match[1]));
  }
  return cleanCompanyName(trimCompanyDescriptorPrefix(text.split(/[，,：:]/)[0] || ""));
}

function inferCompanyNameFromDescription(description = "") {
  const text = cleanCell(description);
  if (!text) return "";
  const basedIntro = text.match(/^([\u4e00-\u9fa5A-Za-z0-9（）()]{2,24}?)(?:以[^，。；;]{1,80}为(?:基础|核心|支撑)|基于|依托)/);
  if (basedIntro?.[1]) return sanitizeDescriptionCompanyName(basedIntro[1]);
  const explicitIntro = text.match(/^([\u4e00-\u9fa5A-Za-z0-9（）()]{2,30}?)(?:是(?:一家|一款|一个|由|面向|专注|美国|中国|全球)|为一家)/);
  if (explicitIntro?.[1]) return sanitizeDescriptionCompanyName(explicitIntro[1]);
  const ownedPlatform = text.match(/^([\u4e00-\u9fa5A-Za-z0-9（）()]{2,30}?)(?:是[^，。；;]{0,30}?(?:平台|产品|工具|公司|企业|项目|品牌))/);
  if (ownedPlatform?.[1]) return sanitizeDescriptionCompanyName(ownedPlatform[1]);
  const intro = text.match(/^([\u4e00-\u9fa5A-Za-z0-9（）()]{2,30}?)(?:是一家|为一家|致力于|聚焦|依托|专注于?|主要从事|以[^，。；;]{0,12}为核心|推出|研发|提供)/);
  if (intro?.[1]) return sanitizeDescriptionCompanyName(intro[1]);
  const event = text.match(/(?:近日|日前|今日|据悉)[，,]?\s*([\u4e00-\u9fa5A-Za-z0-9（）()]{2,30}?)(?:已正式|正式|宣布已|宣布|已)?(?:再获|再获得|再完成|完成|获得|获)/);
  if (event?.[1]) return sanitizeDescriptionCompanyName(event[1]);
  return "";
}

function chooseDescriptionValidatedName(inferred, descriptionName, description = "") {
  const titleName = cleanCompanyName(inferred);
  const bodyName = cleanCompanyName(descriptionName);
  if (!titleName) return bodyName;
  if (!bodyName) return titleName;
  if (titleName === bodyName) return titleName;
  if (bodyName.includes(titleName) && /(?:有限责任公司|股份有限公司|有限公司)$/.test(bodyName)) {
    return bodyName;
  }
  if (titleName.startsWith(bodyName)) {
    const suffix = titleName.slice(bodyName.length);
    if (!suffix || /^(?:已正式|正式|宣布|已|连续|公司|项目|品牌)$/.test(suffix)) return bodyName;
    if (countTextOccurrences(description, bodyName) >= 2) return bodyName;
  }
  if (titleName.endsWith(bodyName)) {
    const prefix = titleName.slice(0, -bodyName.length);
    if (prefix && prefix.length <= 8 && countTextOccurrences(description, bodyName) >= 2) return bodyName;
  }
  return titleName;
}

function needsAiCompanyNameNormalization(candidate = {}) {
  const companyName = cleanCompanyName(candidate.companyName || "");
  if (!companyName) return false;
  const title = cleanCell(candidate.sourceTitle || "");
  const description = cleanCell(candidate.sourceText || candidate.summary || "");
  const descriptionName = inferCompanyNameFromDescription(description);
  if (looksLikeCompanyDescriptionName(companyName)) return true;
  if (hasFinancingHeadlineNoise(companyName)) return true;
  if (companyName.length > 24 && /(融资|投资|估值|轮|金额|参投|领投)/.test(title || description)) return true;
  if (descriptionName && descriptionName !== companyName) {
    if (companyName.includes(descriptionName) || descriptionName.includes(companyName)) return true;
    if (countTextOccurrences(description, descriptionName) >= 2 && /(融资|投资|估值|轮|金额|参投|领投)/.test(companyName)) return true;
  }
  const investors = cleanCell(candidate.investors || "");
  if (investors && investors.includes(companyName) && hasFinancingHeadlineNoise(investors)) return true;
  return false;
}

function applyAiCompanyNameNormalization(candidate = {}, aiResult = {}, options = {}) {
  const minConfidence = Number.isFinite(Number(options.minConfidence)) ? Number(options.minConfidence) : 0.7;
  const currentName = cleanCompanyName(candidate.companyName || "");
  const companyName = cleanCompanyName(aiResult.companyName || aiResult.name || "");
  const confidence = Number(aiResult.confidence ?? 0);
  if (!companyName || companyName.length > 30 || confidence < minConfidence) return { applied: false, candidate, reason: "low-confidence-or-empty-name" };
  if (hasFinancingHeadlineNoise(companyName)) return { applied: false, candidate, reason: "ai-name-still-noisy" };
  const next = {
    ...candidate,
    companyName,
    aiNameNormalized: true,
    aiNameNormalization: {
      previousCompanyName: currentName,
      companyName,
      confidence,
      reason: cleanCell(aiResult.reason || "")
    }
  };
  const investors = normalizeAiInvestors(aiResult.investors);
  if (investors) next.investors = investors;
  return { applied: companyName !== currentName || Boolean(investors && investors !== candidate.investors), candidate: next, reason: "applied" };
}

function normalizeAiInvestors(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(/[、,，;；]/);
  return list
    .map((item) => cleanCell(item))
    .filter(Boolean)
    .filter((item) => !hasFinancingHeadlineNoise(item))
    .join("、");
}

function sanitizeDescriptionCompanyName(value) {
  const name = cleanCompanyName(trimCompanyDescriptorPrefix(value).replace(/[（(][^（）()]{1,40}[）)]/g, ""));
  if (!name || name.length < 2 || name.length > 24) return "";
  if (/^(?:该|该公司|公司|企业|项目|品牌|平台|本公司|上述公司)$/.test(name)) return "";
  if (inspectCompanyNameText(name).looksLikeDescription) return "";
  if (/(?:是一家|是美国|是中国|是全球|服务提供|解决方案|主要从事|致力于|专注于)/.test(name)) return "";
  if (/(融资|投资|领投|完成|获得|宣布|近日|日前|今日|据悉)/.test(name)) return "";
  return name;
}

function cleanCompanyName(value) {
  const cleaned = cleanCell(value)
    .replace(/^(近日|今日|日前|据悉)/, "")
    .replace(/(?:宣布已?|已正式|正式|已|连续|再)?(?:完成|获得|获|取得|拿到|得到|得)了?(?:新一轮|首轮)?(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?\s*(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F](?:\d+)?\+?轮|融资|投资).*$/i, "")
    .replace(/(?:宣布已?|已正式|正式|已|连续|再)?(?:完成|获得|获|取得|拿到|得到|得)了?(?:新一轮|首轮)?(?:种子\+\+轮|种子\+轮|种子轮|天使\+轮|天使轮|Pre[-\s]?[ABC]\+?轮?|[A-F](?:\d+)?\+?轮|融资|投资)(?:超|近|约|数|\d|千|万|亿|元|人民币|美元|美金|港元).*$/i, "")
    .replace(/(?:宣布已?|已正式|正式|已)?(?:完成|获得|获)(?:战略(?:轮融资|融资|投资|轮)?|新一轮融资|首轮融资|股权融资|融资|投资)$/g, "")
    .replace(/(?:宣布已?|已正式|正式|已|连续|再|项目|品牌)$/g, "")
    .replace(/((?:有限责任公司|股份有限公司|有限公司))[是为]$/g, "$1")
    .replace(/[《》“”"']/g, "")
    .trim();
  if (/(?:有限责任公司|股份有限公司|有限公司)$/.test(cleaned)) return cleaned;
  return cleaned.replace(/公司$/g, "").trim();
}

function countTextOccurrences(text, needle) {
  const value = cleanCell(text);
  const target = cleanCell(needle);
  if (!value || !target) return 0;
  return value.split(target).length - 1;
}

function trimCompanyDescriptorPrefix(value) {
  const text = cleanCell(value);
  const descriptor = text.match(/(?:破局者|服务商|提供商|解决方案商|平台|企业|厂商|品牌|项目|公司)[：:、，,\s-]*([\u4e00-\u9fa5A-Za-z0-9][\u4e00-\u9fa5A-Za-z0-9（）()]{1,24})$/);
  return descriptor?.[1] || text;
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  inferItjuziCompanyName,
  inferCompanyNameFromDescription,
  needsAiCompanyNameNormalization,
  applyAiCompanyNameNormalization,
  hasFinancingHeadlineNoise,
  cleanCompanyName,
  trimCompanyDescriptorPrefix
};
