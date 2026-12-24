const { normalizeCompanyIntroData } = require("./company-intro-normalizer.js");

function validateCompanyIntroData(data) {
  const normalized = normalizeCompanyIntroData(data);
  const findings = [];
  if (!normalized.oneLine?.content) findings.push({ severity: "error", category: "company_intro_missing_one_line", title: "缺少一句话简介" });
  if (!normalized.basicInfo || Object.keys(normalized.basicInfo).length < 2) findings.push({ severity: "warn", category: "company_intro_basic_info_thin", title: "公司基本信息不足" });
  if (!normalized.products?.content) findings.push({ severity: "warn", category: "company_intro_missing_products", title: "缺少产品与服务" });
  if (!normalized.foundingTeam?.content) findings.push({ severity: "warn", category: "company_intro_missing_team", title: "缺少创始团队" });
  return { data: normalized, findings };
}

module.exports = {
  validateCompanyIntroData
};
