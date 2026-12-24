function syncCompanyIntroSection(type, sections, companyIntro, normalizer) {
  const { normalizeCompanyIntroText, summarizeCompanyIntroSection } = normalizer;
  const normalizedIntro = normalizeCompanyIntroText(companyIntro || "", "");
  if (type !== "公司" || !normalizedIntro) return sections;
  return { ...sections, 公司简介: summarizeCompanyIntroSection(normalizedIntro) };
}

function extractCompanyIntroModule(text, heading) {
  const escaped = escapeRegExp(heading);
  const headings = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东";
  const pattern = new RegExp(`(?:^|[\\s。；;])\\d{1,2}\\.\\s*${escaped}[:：]?\\s*([\\s\\S]*?)(?=(?:\\s*\\d{1,2}\\.\\s*(?:${headings})[:：]?)|$)`);
  const match = String(text || "").match(pattern);
  return match?.[1]?.trim() || "";
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  syncCompanyIntroSection,
  extractCompanyIntroModule
};
