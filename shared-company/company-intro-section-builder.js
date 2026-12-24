const {
  COMPANY_INTRO_MODULES
} = require("./company-intro-schema-definition.js");
const { parseBasicInfoFromText } = require("./company-intro-basic-info.js");
const {
  mergeProgressValues
} = require("./company-intro-progress.js");
const {
  normalizeCompanyIntroData,
  normalizeModuleValue
} = require("./company-intro-normalizer.js");
const { cleanValue } = require("./company-intro-text-utils.js");

function buildCompanyIntroDataFromSections({ title = "", summary = "", sections = {} } = {}) {
  const source = sections || {};
  const basicInfo = parseBasicInfoFromText([summary, source.公司简介, source.CEO, source.创始团队, source.投资领域, source.本轮融资, source.融资历史].filter(Boolean).join("\n"), title);
  return normalizeCompanyIntroData({
    oneLine: { content: cleanValue(source.公司简介 || summary) },
    basicInfo,
    foundingTeam: { content: buildFoundingTeamContentFromSections(source) },
    positioning: { content: cleanValue(source.公司定位 || source.行业地位 || "") },
    products: { content: cleanValue(source.产品与服务 || source.核心业务 || "") },
    technology: { content: cleanValue(source.技术与能力 || "") },
    businessModel: { content: cleanValue(source.商业模式 || "") },
    market: { content: cleanValue(source.行业地位 || "") },
    customers: { content: cleanValue(source.客户与案例 || "") },
    progress: mergeProgressValues(
      normalizeModuleValue(
        COMPANY_INTRO_MODULES.find((module) => module.key === "progress"),
        { content: cleanValue(source.经营进展 || "") }
      ),
      {
        ...(cleanValue(source.近期动态 || "") ? { overall: cleanValue(source.近期动态) } : {})
      }
    ),
    financing: normalizeModuleValue(
      COMPANY_INTRO_MODULES.find((module) => module.key === "financing"),
      { content: [source.融资历史, source.本轮融资].filter(Boolean).join("\n") }
    )
  });
}

function buildFoundingTeamContentFromSections(source = {}) {
  return cleanValue(source.创始团队 || "");
}

module.exports = {
  buildCompanyIntroDataFromSections
};
