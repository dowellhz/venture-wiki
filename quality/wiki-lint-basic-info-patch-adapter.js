"use strict";

function mapSectionToBasicInfoField(field = "") {
  if (field === "成立时间") return "成立时间";
  if (field === "总部/所在地") return "总部地址";
  if (field === "官网") return "官网 / 产品链接";
  return "";
}

function ensureCompanyBasicInfo(entry = {}) {
  entry.companyIntroData = entry.companyIntroData && typeof entry.companyIntroData === "object" ? entry.companyIntroData : {};
  entry.companyIntroData.basicInfo = entry.companyIntroData.basicInfo && typeof entry.companyIntroData.basicInfo === "object"
    ? entry.companyIntroData.basicInfo
    : {};
  return entry.companyIntroData.basicInfo;
}

function refreshCompanyIntro(entry = {}) {
  syncCompanyIntroBasicInfo(entry);
}

function syncCompanyIntroBasicInfo(entry = {}) {
  if (entry.type && entry.type !== "公司") return;
  const basicInfo = entry.companyIntroData?.basicInfo;
  if (!basicInfo || typeof basicInfo !== "object" || !Object.keys(basicInfo).length) return;
  const rendered = renderBasicInfoModule(basicInfo);
  if (!rendered) return;
  const current = String(entry.companyIntro || "").trim();
  if (!current) {
    entry.companyIntro = `2. 公司基本信息\n${rendered}`;
    return;
  }
  const next = replaceCompanyIntroBasicInfoModule(current, rendered);
  if (next) entry.companyIntro = next;
}

function replaceCompanyIntroBasicInfoModule(companyIntro = "", renderedBasicInfo = "") {
  const text = String(companyIntro || "");
  const headingRe = /(^|\n)(\s*\d{1,2}[.、]\s*公司基本信息\s*\n)/;
  const match = headingRe.exec(text);
  if (!match) return "";
  const bodyStart = match.index + match[1].length + match[2].length;
  const tail = text.slice(bodyStart);
  const nextHeading = tail.match(/\n\s*\d{1,2}[.、]\s*[^\n]+/);
  const bodyEnd = nextHeading ? bodyStart + nextHeading.index : text.length;
  return `${text.slice(0, bodyStart)}${renderedBasicInfo.trim()}\n${text.slice(bodyEnd).replace(/^\n?/, "\n")}`.trim();
}

function renderBasicInfoModule(basicInfo = {}) {
  const orderedKeys = [
    "公司名称",
    "CEO",
    "成立时间",
    "总部地址",
    "所属行业",
    "公司阶段",
    "官网 / 产品链接"
  ];
  const keys = [
    ...orderedKeys.filter((key) => hasBasicInfoValue(basicInfo[key])),
    ...Object.keys(basicInfo).filter((key) => !orderedKeys.includes(key) && hasBasicInfoValue(basicInfo[key])).sort()
  ];
  return keys.map((key) => `${key}：${String(basicInfo[key]).trim()}`).join("\n");
}

function hasBasicInfoValue(value) {
  return Boolean(String(value || "").trim());
}

module.exports = {
  ensureCompanyBasicInfo,
  mapSectionToBasicInfoField,
  refreshCompanyIntro,
  syncCompanyIntroBasicInfo
};
