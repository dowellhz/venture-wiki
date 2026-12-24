(function initWikiUsCompanyViewCategoryModel(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const { US_COMPANY_LEVEL1_CATEGORIES } = shared;
function buildUsCompanyCategoryCards(items = [], facets = null) {
  const groups = new Map();
  for (const category of US_COMPANY_LEVEL1_CATEGORIES) {
    groups.set(category.level1, {
      name: category.level1,
      level2: category.level2,
      count: 0,
      companies: []
    });
  }
  if (Array.isArray(facets)) {
    for (const facet of facets) {
      const rawName = normalizeUsCompanyCategory(facet?.categoryText);
      const name = groups.has(rawName) ? rawName : "其他";
      const group = groups.get(name);
      group.count += Math.max(0, Number(facet?.count || 0) || 0);
      group.companies.push(...(Array.isArray(facet?.companies) ? facet.companies : []));
    }
  } else {
    for (const item of items || []) {
      const rawName = readUsCompanyCategory(item);
      const name = groups.has(rawName) ? rawName : "其他";
      const group = groups.get(name);
      group.count += 1;
      group.companies.push(item.nameEn || item.companyName || item.publishedEntryTitle || "US 公司");
    }
  }
  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      icon: categoryIconText(group.name),
      preview: group.level2.slice(0, 4).join(" / ") + (group.level2.length > 4 ? " ..." : "")
    }))
    .sort((a, b) => US_COMPANY_LEVEL1_CATEGORIES.findIndex((item) => item.level1 === a.name) - US_COMPANY_LEVEL1_CATEGORIES.findIndex((item) => item.level1 === b.name));
}

function filterUsCompaniesByCategory(items = [], category = "") {
  const normalized = String(category || "").trim();
  if (!normalized) return items;
  return items.filter((item) => readUsCompanyCategory(item) === normalized);
}

function readUsCompanyCategory(item = {}) {
  return normalizeUsCompanyCategory(item.categoryText);
}

function normalizeUsCompanyCategory(value = "") {
  const text = String(value || "").trim();
  if (!text) return "其他";
  const labeled = readLabeledUsCategoryValue(text, "一级类目");
  if (labeled) return normalizeUsCompanyLevel1Name(labeled) || "其他";
  const beforeSecondary = text.includes("二级类目") ? text.split("二级类目")[0] : text;
  const primary = beforeSecondary.split("；")[0].split(";")[0].split("：")[0].split(":")[0].trim();
  return normalizeUsCompanyLevel1Name(primary) || "其他";
}

function normalizeUsCompanyLevel1Name(value = "") {
  const text = String(value || "").trim();
  if (!text || text === "一级类目") return "";
  return US_COMPANY_LEVEL1_CATEGORIES.some((item) => item.level1 === text) ? text : "";
}

function readLabeledUsCategoryValue(text = "", label = "") {
  const labelIndex = text.indexOf(label);
  if (labelIndex < 0) return "";
  const afterLabel = text.slice(labelIndex + label.length);
  const separatorIndex = afterLabel.indexOf("：") >= 0 ? afterLabel.indexOf("：") : afterLabel.indexOf(":");
  if (separatorIndex < 0) return "";
  let value = afterLabel.slice(separatorIndex + 1).trim();
  for (const boundary of ["；", ";", "二级类目", "一级类目"]) {
    const index = value.indexOf(boundary);
    if (index > 0) value = value.slice(0, index).trim();
  }
  return value;
}

function categoryIconText(name = "") {
  if (name.includes("量子")) return "Q";
  if (name.includes("AI") || name.includes("智能")) return "AI";
  if (name.includes("医疗")) return "+";
  if (name.includes("金融")) return "↗";
  if (name.includes("Web3") || name.includes("加密")) return "W3";
  if (name.includes("企业")) return "▣";
  if (name.includes("汽车") || name.includes("出行")) return "車";
  return "US";
}

function usCompanyCategoryPreview(name = "", count = 0) {
  if (name.includes("量子")) return `量子计算 · ${count} 个`;
  if (name.includes("AI") || name.includes("智能")) return `AI 应用 / Agent / 基础设施 · ${count} 个`;
  if (name.includes("医疗")) return `临床 / 医疗数据 / 健康科技 · ${count} 个`;
  if (name.includes("金融")) return `银行 / 贷款 / 风控科技 · ${count} 个`;
  if (name.includes("Web3") || name.includes("加密")) return `加密 / 算力 / Web3 基础设施 · ${count} 个`;
  if (name.includes("企业")) return `SaaS / 营销 / 企业工具 · ${count} 个`;
  if (name.includes("汽车") || name.includes("出行")) return `自动驾驶 / 车队 / 交通科技 · ${count} 个`;
  return `未明确领域 · ${count} 个`;
}

  const api = { buildUsCompanyCategoryCards, filterUsCompaniesByCategory, readUsCompanyCategory, categoryIconText, usCompanyCategoryPreview };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewCategoryModel = api;
})(typeof window !== "undefined" ? window : globalThis);
