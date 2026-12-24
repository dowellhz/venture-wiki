function inferCompanyCategories(company = {}, taxonomy = []) {
  const structuredText = [
    company.sections?.行业分类,
    company.companyIntroData?.basicInfo?.所属行业
  ].filter(Boolean).join("；");
  const haystack = [
    structuredText,
    company.sections?.投资领域,
    company.summary,
    company.companyIntro,
    company.title
  ].filter(Boolean).join("；");
  const pairs = [
    ...parseCategoryText(structuredText),
    ...parseCategoryText(company.sections?.投资领域).filter(isStrictParsedCategoryPair)
  ];
  for (const category of normalizeTaxonomy(taxonomy)) {
    const level1Hit = haystack.includes(category.level1);
    for (const level2 of category.level2) {
      if (haystack.includes(level2) || (level1Hit && String(company.sections?.投资领域 || "").includes("二级类目：未明确"))) {
        pairs.push({ level1: category.level1, level2 });
      }
    }
  }
  return pairs;
}

function parseCategoryText(value = "") {
  return String(value || "").split(/[；;、,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = item.match(/^(.+?)\s*[:：/]\s*(.+)$/);
      if (match) return { level1: match[1].trim(), level2: match[2].trim() };
      return { level1: item, level2: "未明确领域" };
    });
}

function isStrictParsedCategoryPair(category = {}) {
  const level1 = cleanCategoryLabel(category.level1);
  const level2 = cleanCategoryLabel(category.level2);
  if (!level1 || !level2) return false;
  if (level1.length > 24 || level2.length > 24) return false;
  return !isInvalidCategoryLabel(level1) && !isInvalidCategoryLabel(level2);
}

function normalizeTaxonomy(value = []) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: cleanCategoryLabel(item?.level1),
      level2: Array.isArray(item?.level2) ? item.level2.map(cleanCategoryLabel).filter(Boolean) : []
    }))
    .filter((item) => item.level1 && item.level2.length);
}

function mergeCategoryPairs(left = [], right = []) {
  return normalizeCategoryPairs([...left, ...right]);
}

function normalizeCategoryPairs(categories = []) {
  return Array.from(new Map((Array.isArray(categories) ? categories : [])
    .map(normalizeCategoryPair)
    .filter(Boolean)
    .map((item) => [`${item.level1}/${item.level2}`, item])).values());
}

function formatCategoryText(categories = []) {
  const pairs = normalizeCategoryPairs(categories);
  return pairs.length ? pairs.map((item) => `${item.level1} / ${item.level2}`).join("；") : "未明确领域";
}

function normalizeCategoryPair(category = {}) {
  const level1 = cleanCategoryLabel(category.level1);
  const level2 = cleanCategoryLabel(category.level2);
  if (!level1 || !level2) return null;
  if (isInvalidCategoryLabel(level1) || isInvalidCategoryLabel(level2)) return null;
  if (level2 === "未明确领域") return null;
  return { level1, level2 };
}

function cleanCategoryLabel(value = "") {
  return String(value || "")
    .replace(/^(一级类目|二级类目|所属行业|行业|投资领域)\s*[:：/]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isInvalidCategoryLabel(value = "") {
  const text = String(value || "").trim();
  if (!text) return true;
  if (text.length > 40) return true;
  if (/^(一级类目|二级类目|所属行业|行业|投资领域)$/.test(text)) return true;
  if (/一级类目\s*\/|二级类目\s*\//.test(text)) return true;
  if (/当前来源未找到|需补充材料|人工核验/.test(text)) return true;
  if (/专注于|是一种|依赖于|推进至|包括针对|处于|具有|自主研发|选择性|抑制剂|临床试验|经营指标/.test(text)) return true;
  if (/公司名称|成立时间|总部地址|CEO|CTO|经营进展|主营业务|核心团队|下一步|融资|产品|客户|市场|^[。；，,]/.test(text)) return true;
  return false;
}

module.exports = {
  cleanCategoryLabel,
  formatCategoryText,
  inferCompanyCategories,
  isInvalidCategoryLabel,
  mergeCategoryPairs,
  normalizeCategoryPairs,
  normalizeCategoryPair
};
