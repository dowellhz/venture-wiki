function sanitizeExistingPersonFacts(facts = []) {
  const normalized = [];
  const seen = new Set();
  for (const fact of facts || []) {
    const next = { ...fact };
    if (next.factType === "education") {
      const school = String(next.normalizedValue?.school || next.value?.school || "").trim();
      if (!isValidStoredSchoolName(school)) continue;
      next.value = { ...(next.value || {}), school };
      next.normalizedValue = { ...(next.normalizedValue || {}), school };
    }
    const value = next.normalizedValue || next.value || {};
    const key = next.factType === "education"
      ? `${next.factType}:${value.school || ""}:${value.degree || ""}:${value.field || ""}`
      : `${next.factType}:${JSON.stringify(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(next);
  }
  return normalized;
}

function isValidStoredSchoolName(value = "") {
  const text = String(value || "").trim();
  if (!text || text.length > 60) return false;
  if (/^(后|并|及|和|与|被|保送|毕业于|就读于|获得|取得)/.test(text)) return false;
  if (/他|她|拥有|攻读|读研|毕业|保送|获得|取得|博士是|硕士是|先生是|女士是|现任|曾任|担任|年从|从|，|。|；|;/.test(text)) return false;
  if (/教授|导师|讲师|研究员|院士|博士后|博士生导师|硕士生导师/.test(text)) return false;
  return /大学|学院|University|Institute|School/i.test(text);
}

module.exports = {
  isValidStoredSchoolName,
  sanitizeExistingPersonFacts
};
