const { cleanText } = require("./entry-pdf-markdown.js");

function isMarkdownReportEntry(entry = {}) {
  return entry?.renderMode === "markdown" && ["行业", "速递"].includes(entry?.type);
}

function isDuplicateIntro(companyIntro, sections = {}) {
  const intro = cleanText(companyIntro);
  return intro && Object.values(sections).some((value) => cleanText(value) === intro);
}

function isHiddenPersonCompanyTemplateIntro(entry = {}) {
  if (entry.type !== "人物") return false;
  const text = personIntroText(entry);
  const hits = (text.match(/\d+[.、]\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  return hits >= 1 || /公司基本信息\s+公司名称[:：]/.test(text);
}

function personIntroText(entry = {}) {
  return cleanText(entry.personProfile?.profileText || entry.sections?.人物简介 || "");
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function safeFilename(value) {
  return String(value || "entry")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "entry";
}

module.exports = {
  isMarkdownReportEntry,
  isDuplicateIntro,
  isHiddenPersonCompanyTemplateIntro,
  personIntroText,
  isHttpUrl,
  safeFilename
};
