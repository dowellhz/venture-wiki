"use strict";

function projectCompanyInvestmentField(entry = {}, investmentField = "", { allowEmpty = false } = {}) {
  const value = String(investmentField || "").replace(/\s+/g, " ").trim();
  if ((entry.type && !["公司", "US公司"].includes(entry.type)) || (!value && !allowEmpty)) return entry;
  const companyIntroData = entry.companyIntroData && typeof entry.companyIntroData === "object"
    ? entry.companyIntroData
    : {};
  const basicInfo = companyIntroData.basicInfo && typeof companyIntroData.basicInfo === "object"
    ? companyIntroData.basicInfo
    : {};
  const basicInfoFields = basicInfo.fields && typeof basicInfo.fields === "object"
    ? {
        ...basicInfo.fields,
        投资领域: value,
        所属行业: value
      }
    : null;
  const formattedSections = projectFormattedCompanyBasicInfo(entry.formattedSections, value);
  return {
    ...entry,
    sections: {
      ...(entry.sections || {}),
      投资领域: value
    },
    companyIntroData: {
      ...companyIntroData,
      basicInfo: {
        ...basicInfo,
        投资领域: value,
        所属行业: value,
        ...(basicInfoFields ? { fields: basicInfoFields } : {})
      }
    },
    ...(formattedSections ? { formattedSections } : {})
  };
}

function projectFormattedCompanyBasicInfo(formattedSections, investmentField = "") {
  if (!formattedSections || typeof formattedSections !== "object") return formattedSections;
  const basicInfo = formattedSections["公司基本信息"];
  if (!basicInfo || typeof basicInfo !== "object") return formattedSections;
  const fields = basicInfo.fields && typeof basicInfo.fields === "object" ? basicInfo.fields : {};
  const projectedFields = {};
  let inserted = false;
  for (const [key, value] of Object.entries(fields)) {
    if (key === "投资领域" || key === "所属行业") continue;
    projectedFields[key] = value;
    if (key === "公司名称") {
      projectedFields.所属行业 = investmentField;
      inserted = true;
    }
  }
  if (!inserted) projectedFields.所属行业 = investmentField;
  return {
    ...formattedSections,
    公司基本信息: {
      ...basicInfo,
      fields: projectedFields
    }
  };
}

module.exports = {
  projectCompanyInvestmentField,
  projectFormattedCompanyBasicInfo
};
