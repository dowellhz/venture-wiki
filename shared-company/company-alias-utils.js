const {
  normalizeCompanyLookupName,
  stripCompanySuffix
} = require("../shared/company-name-normalizer.js");

const GENERIC_ALIAS_PATTERN = /^(?:ceo|cto|cfo|coo|cmo|ai|agi|api|saas|paas|iaas|ipo|preipo|b2b|b2c|to[b c]?|arr|mrr|gmv|roi|kpi|okr|pdf|docx|ppt|www|com|cn|net|io|inc|ltd|llc|corp|group|销售|数据|收入|客户|融资|风险)$/i;

function companyAliasCandidates(record = {}) {
  const values = new Set();
  const add = (value) => {
    const text = String(value || "").trim();
    if (text) values.add(text);
  };
  add(record.title);
  for (const alias of normalizeCompanyAliases(record.companyAliases)) add(alias);
  return Array.from(values)
    .flatMap(expandCompanyAlias)
    .filter(isUsefulCompanyAlias);
}

// An ambiguous published match must not fall through to a draft or depend on database order.
function selectCompanyMatch(candidates) {
  let best = null;
  let ambiguous = false;
  for (const candidate of candidates) {
    if (!(candidate.score > 0)) continue;
    if (!best || candidate.score > best.score) {
      best = candidate;
      ambiguous = false;
    } else if (candidate.score === best.score && candidate.record !== best.record) {
      ambiguous = true;
    }
  }
  return { record: ambiguous ? null : best?.record || null, ambiguous };
}

function matchCompanyAlias(records, query, { allowAsciiFallback = false } = {}) {
  const normalized = normalizeCompanyLookupName(query);
  if (!normalized) return { record: null, ambiguous: false };
  const ascii = allowAsciiFallback ? normalizeAsciiAlias(query) : "";
  return selectCompanyMatch(records.map(record => {
    const aliases = companyAliasCandidates(record);
    let score = 0;
    if (aliases.some(alias => normalizeCompanyLookupName(alias) === normalized)) {
      score = aliases.includes(record.title) && normalizeCompanyLookupName(record.title) === normalized ? 2 : 1;
    } else if (ascii && aliases.some(alias => normalizeAsciiAlias(alias) === ascii)) {
      score = 0.5;
    }
    return { record, score };
  }));
}

function generateCompanyAliases(record = {}) {
  const values = new Set();
  const title = String(record.title || "").trim();
  const add = (value) => {
    const text = cleanCompanyAliasPhrase(value);
    if (!text || text === title) return;
    values.add(text);
  };
  const strippedTitle = stripCompanySuffix(title);
  if (strippedTitle && strippedTitle !== title) add(strippedTitle);
  for (const alias of normalizeCompanyAliases(record.companyAliases)) add(alias);
  const basicInfo = record.companyIntroData?.basicInfo || {};
  add(basicInfo["公司名称"]);

  const text = [record.summary, record.companyIntro, JSON.stringify(record.sections || {})]
    .filter(Boolean)
    .join("\n");
  for (const match of text.matchAll(/(?:简称|英文名|英文名称|英文缩写)[：:]\s*([^。\n；;，,]{2,80})/g)) {
    const value = String(match[1] || "").trim();
    for (const part of splitAliasParts(value)) add(part);
  }
  for (const match of text.matchAll(/(^|[。\n])\s*([\u4e00-\u9fa5A-Za-z0-9·・\- ]{2,18})[（(]([^（）()]{2,40})[）)]/g)) {
    const prefix = cleanCompanyAliasPhrase(match[2]);
    const prefixOk = shouldKeepChineseAliasPrefix(prefix, title);
    if (prefixOk) add(prefix);
    if (prefixOk) {
      for (const part of splitAliasParts(match[3])) {
        if (shouldKeepParentheticalAlias(part)) add(part);
      }
    }
  }
  return Array.from(values)
    .flatMap(expandCompanyAlias)
    .map(cleanCompanyAliasPhrase)
    .filter((alias) => alias && alias !== title && isUsefulCompanyAlias(alias))
    .filter(uniqueByNormalizedAlias)
    .slice(0, 12);
}

function mergePublishedCompanyAliases(entry) {
  if (!entry || entry.type !== "公司") return normalizeCompanyAliases(entry?.companyAliases || "");
  const existingAliases = normalizeCompanyAliases(entry.companyAliases || "");
  const generatedAliases = generateCompanyAliases({ ...entry, companyAliases: existingAliases });
  return Array.from(new Set([...existingAliases, ...generatedAliases]));
}

function expandCompanyAlias(value) {
  const text = String(value || "").trim();
  if (!text) return [];
  const values = new Set([text]);
  if (isUrlOrDomainAlias(text)) return [];
  for (const part of text.split(/[、,，;；/｜|]/).map((item) => item.trim()).filter(Boolean)) values.add(part);
  const stripped = stripCompanySuffix(text);
  if (stripped && stripped !== text) values.add(stripped);
  return Array.from(values);
}



function shouldKeepChineseAliasPrefix(prefix, title) {
  const value = String(prefix || "").trim();
  if (!value) return false;
  if (value === title) return true;
  if (/[。；;，,]/.test(value) || value.length > 18) return false;
  if (/(?:是一家|专注于|获得|代表型号|产品|服务|业务|如|和行业|由|被|曾任|创始人|董事|总经理|先生|女士)/.test(value)) return false;
  const normalizedPrefix = normalizeCompanyLookupName(value);
  const normalizedTitle = normalizeCompanyLookupName(title);
  return Boolean(normalizedPrefix && normalizedTitle && (normalizedPrefix.includes(normalizedTitle) || normalizedTitle.includes(normalizedPrefix) || commonChinesePrefixLength(value, title) >= 2));
}

function shouldKeepParentheticalAlias(value) {
  const text = cleanCompanyAliasPhrase(value);
  if (!text || /[。；;，,]/.test(text)) return false;
  if (/^[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z][A-Za-z0-9-]*){0,2}$/.test(text)) return true;
  if (/^[\u4e00-\u9fa5]{2,12}$/.test(text) && /(?:简称|品牌|中文名)/.test(text)) return true;
  return false;
}

function commonChinesePrefixLength(a, b) {
  const left = String(a || "").replace(/[^\u4e00-\u9fa5]/g, "");
  const right = String(b || "").replace(/[^\u4e00-\u9fa5]/g, "");
  let count = 0;
  while (count < left.length && count < right.length && left[count] === right[count]) count += 1;
  return count;
}

function splitAliasParts(value) {
  return String(value || "")
    .split(/[、,，;；/｜|]/)
    .map(cleanCompanyAliasPhrase)
    .filter(Boolean);
}

function cleanCompanyAliasPhrase(value) {
  return String(value || "")
    .replace(/^https?:\/\/\S+/i, "")
    .replace(/^(?:即|为|是|简称为|简称|英文名|英文名称|英文缩写|品牌名|产品名)[:：]?/, "")
    .replace(/^(?:北京|北京市|上海|上海市|深圳|深圳市|广州|广州市|杭州|杭州市|成都|成都市|苏州|苏州市|南京|南京市)$/, "")
    .replace(/^(?:成立于|创立于|总部位于|注册于).*/, "")
    .replace(/[。；;，,：:]+$/, "")
    .trim();
}

function uniqueByNormalizedAlias(value, index, list) {
  const key = normalizeHintText(value);
  return key && list.findIndex((item) => normalizeHintText(item) === key) === index;
}

function normalizeCompanyAliases(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[、,，;；\n\r/｜|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeAsciiAlias(value) {
  const alias = String(value || "").toLowerCase().match(/[a-z][a-z0-9-]{1,30}/g)?.join("") || "";
  return isGenericAliasToken(alias) ? "" : alias;
}

function normalizeHintText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[\s_\-·・.。"'“”‘’（）()【】\[\]《》<>]/g, "")
    .trim();
}

function isUsefulCompanyAlias(value) {
  const text = String(value || "").trim();
  if (!text || isGenericAliasToken(text)) return false;
  if (isUrlOrDomainAlias(text)) return false;
  if (text.length > 40) return false;
  if (/^[A-Za-z][A-Za-z0-9-]{1,30}$/.test(text)) return true;
  const compact = text.replace(/\s+/g, "");
  if (compact.length > 24) return false;
  if (/[。；;，,]/.test(text)) return false;
  if (/(?:是一家|是全球|被誉为|核心业务|致力于|专注于|提供|推出|入选|实现|成为|公司是|公司为)/.test(text)) return false;
  if (/(?:用于|支持|提供|包括|覆盖|完成|注册|地址|股票代码|主要|当前|报告期|客户|收入|融资|风险|产品|服务|数据|系统|平台)/.test(text) && !/(?:公司|有限|股份|科技|智能|机器人|集团)$/.test(text)) return false;
  return /[\u4e00-\u9fa5A-Za-z0-9]/.test(text);
}

function isUrlOrDomainAlias(value) {
  const text = String(value || "").trim();
  return /^https?:\/\//i.test(text) || /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/i.test(text);
}

function isGenericAliasToken(value) {
  return GENERIC_ALIAS_PATTERN.test(String(value || "").trim());
}

module.exports = {
  matchCompanyAlias,
  selectCompanyMatch,
  companyAliasCandidates,
  generateCompanyAliases,
  mergePublishedCompanyAliases,
  expandCompanyAlias,
  isGenericAliasToken,
  isUsefulCompanyAlias,
  isUrlOrDomainAlias,
  normalizeAsciiAlias,
  normalizeCompanyAliases,
  normalizeCompanyLookupName,
  normalizeHintText,
  stripCompanySuffix
};
