function normalizeCompanyTaxonomy(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      level1: String(item?.level1 || "").trim(),
      level2: Array.isArray(item?.level2) ? item.level2.map((level2) => String(level2 || "").trim()).filter(Boolean) : []
    }))
    .filter((item) => item.level1 && item.level2.length);
}

function inferTaxonomyCategory(label, taxonomy = []) {
  const text = normalizeConceptText(label);
  for (const category of normalizeCompanyTaxonomy(taxonomy)) {
    for (const level2 of category.level2 || []) {
      if (text.includes(normalizeConceptText(level2))) {
        return { level1: category.level1, level2 };
      }
    }
    if (text.includes(normalizeConceptText(category.level1))) {
      return { level1: category.level1, level2: "" };
    }
  }
  return { level1: "未分类", level2: "" };
}

function normalizeConceptText(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, "").trim();
}

module.exports = {
  inferTaxonomyCategory,
  normalizeCompanyTaxonomy,
  normalizeConceptText
};
