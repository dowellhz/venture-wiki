function createCompanyMatcher({ buildCompanyNameVariants, minParsedTextLength }) {
  function pageMatchesCompany(page, companyName) {
    const compact = String(companyName || "").replace(/\s+/g, "");
    if (!compact) return false;
    if (isRejectedPublicPage(page)) return false;
    const haystack = `${page?.title || ""}\n${page?.text || ""}`.replace(/\s+/g, "");
    const hasDomainContext = /(机器人|具身|智能体|融资|创始|CEO|投资|高管|产品|公司|企业|科技|芯片|半导体|主控|SSD|固态硬盘|存储|厂商|业务)/.test(haystack);
    if (haystack.includes(compact)) return compact.length >= 4 || hasDomainContext;
    const variants = buildVariants(companyName, compact);
    return hasDomainContext && variants.some((variant) => haystack.toLowerCase().includes(variant.toLowerCase()));
  }

  function searchHintMatchesCompany(page, companyName) {
    const compact = String(companyName || "").replace(/\s+/g, "");
    if (!compact || isRejectedPublicPage(page)) return false;
    const haystack = `${page?.title || ""}\n${page?.searchSummary || page?.searchSnippet || ""}\n${page?.url || ""}`.replace(/\s+/g, "");
    if (haystack.includes(compact)) return true;
    const variants = buildVariants(companyName, compact).filter((item) => item.length >= 3);
    const hasCompanyContext = /(公司|科技|芯片|半导体|融资|投资|产品|官网|项目|企业|厂商|主控|SSD|固态硬盘)/i.test(haystack);
    return hasCompanyContext && variants.some((variant) => haystack.toLowerCase().includes(variant.toLowerCase()));
  }

  function isRejectedPublicPage(page) {
    const text = `${page?.title || ""}\n${page?.text || page?.rawText || ""}`;
    return /domain\s+for\s+sale|buy\s+this\s+domain|hugedomains|namebright|captcha|403\s+forbidden/i.test(text);
  }

  function isUsableSourcePage(page) {
    return String(page?.rawText || "").trim().length >= minParsedTextLength && !isRejectedPublicPage(page);
  }

  function hasSearchHint(page) {
    return String(page?.searchSummary || page?.searchSnippet || "").trim().length >= minParsedTextLength;
  }

  function isUsableOrHintSourcePage(page) {
    return !isRejectedPublicPage(page) && (isUsableSourcePage(page) || hasSearchHint(page));
  }

  function buildVariants(companyName, compact) {
    return (buildCompanyNameVariants ? buildCompanyNameVariants(companyName) : [])
      .map((item) => String(item || "").replace(/\s+/g, ""))
      .filter((item) => item && item !== compact);
  }

  return {
    pageMatchesCompany,
    searchHintMatchesCompany,
    isRejectedPublicPage,
    isUsableSourcePage,
    hasSearchHint,
    isUsableOrHintSourcePage
  };
}

module.exports = { createCompanyMatcher };
