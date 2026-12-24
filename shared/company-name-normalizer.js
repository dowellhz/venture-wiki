(function initCompanyNameNormalizer(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CompanyNameNormalizer = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function buildCompanyNameNormalizer() {
  const CITY_PREFIX_RE = /^(?:北京市|北京|上海市|上海|深圳市|深圳|广州市|广州|杭州市|杭州|成都市|成都|苏州市|苏州|南京市|南京)/;
  const CHINESE_COMPANY_SUFFIX_RE = /(?:股份)?有限公司$|(?:科技|技术|智能|机器人|网络|电子|数据|信息|股份|集团|公司)$/i;
  const ENGLISH_COMPANY_SUFFIX_RE = /(?:incorporated|corporation|company|limited|technologies|technology|systems|labs|laboratories|software|group)$|\b(?:inc|corp|co|ltd|llc|plc)\.?$/i;
  const ENGLISH_LEGAL_SUFFIX_RE = /\b(?:incorporated|inc|corp|corporation|company|co|llc|ltd|limited)\b\.?/g;
  const URL_DOMAIN_SUFFIX_RE = /\.(?:com|cn|net|io|ai|tech|com\.cn|wixmall\.com).*$/i;

  function createCompanyNameNormalizer(options = {}) {
    return {
      normalize(value) {
        return normalizeCompanyName(value, options);
      }
    };
  }

  function normalizeCompanyName(value, options = {}) {
    const {
      lowercase = true,
      normalizeUnicode = false,
      stripUrlPrefix = false,
      stripDomainSuffix = false,
      stripParentheses = false,
      stripSpecialSuffixes = false,
      stripChineseSuffix = false,
      stripEnglishSuffix = false,
      punctuation = "lookup",
      removeApostrophes = false
    } = options;

    let text = String(value || "").trim();
    if (normalizeUnicode) text = text.normalize("NFKC");
    if (lowercase) text = text.toLowerCase();
    if (stripUrlPrefix) text = text.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
    if (stripDomainSuffix) text = text.replace(URL_DOMAIN_SUFFIX_RE, "");
    if (stripParentheses) text = text.replace(/[（(].*?[）)]/g, "");
    if (stripSpecialSuffixes) text = text.replace(/咖啡$/g, "");
    if (removeApostrophes) text = text.replace(/[’']/g, "");
    if (stripChineseSuffix) text = stripCompanySuffix(text);
    if (stripEnglishSuffix) text = stripEnglishCompanySuffix(text);
    text = normalizeCompanyNamePunctuation(text, punctuation);
    return text.trim();
  }

  function normalizeCompanyNamePunctuation(value, punctuation) {
    const text = String(value || "");
    if (punctuation === false || punctuation === "preserve") return text;
    if (punctuation === "identity") {
      return text
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ");
    }
    if (punctuation === "compact") {
      return text
        .replace(/https?:\/\/\S+/gi, "")
        .replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, "");
    }
    if (punctuation === "entry") return text.replace(/[\s·・,，、。；;:：\-_—]/g, "");
    return text.replace(/[\s_\-·・.。"'“”‘’（）()【】\[\]《》<>]/g, "");
  }

  function stripCompanySuffix(value) {
    let text = String(value || "").trim();
    let previous = "";
    while (text && text !== previous) {
      previous = text;
      text = text
        .replace(CITY_PREFIX_RE, "")
        .replace(CHINESE_COMPANY_SUFFIX_RE, "")
        .trim();
    }
    return text;
  }

  function stripEnglishCompanySuffix(value) {
    let text = String(value || "").trim();
    let previous = "";
    while (text && text !== previous) {
      previous = text;
      text = text.replace(ENGLISH_COMPANY_SUFFIX_RE, "").trim();
    }
    return text;
  }

  function normalizeCompanyLookupName(value) {
    return normalizeCompanyName(value, {
      lowercase: true,
      stripUrlPrefix: true,
      stripDomainSuffix: true,
      stripChineseSuffix: true,
      punctuation: "lookup"
    });
  }

  function normalizeEntryCompanyLookupName(value) {
    return normalizeCompanyName(value, {
      lowercase: true,
      stripParentheses: true,
      stripSpecialSuffixes: true,
      stripChineseSuffix: true,
      punctuation: "entry"
    });
  }

  function normalizeUsCompanyLookupName(value) {
    return normalizeCompanyName(value, {
      lowercase: true,
      stripUrlPrefix: true,
      stripDomainSuffix: true,
      stripChineseSuffix: true,
      stripEnglishSuffix: true,
      punctuation: "lookup"
    });
  }

  function normalizeUsCompanyIdentityName(value) {
    const text = normalizeCompanyName(value, {
      lowercase: true,
      normalizeUnicode: true,
      removeApostrophes: true,
      punctuation: "identity"
    });
    return text.replace(ENGLISH_LEGAL_SUFFIX_RE, "").replace(/\s+/g, " ").trim();
  }

  function normalizeCompactCompanyName(value) {
    return normalizeCompanyName(value, {
      lowercase: true,
      stripParentheses: true,
      punctuation: "compact"
    });
  }

  function normalizeCompanyDisplayName(value = "") {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\s*\|\s*.*$/u, "")
      .replace(/\s+-\s+.*$/u, "")
      .replace(/\s*,\s*(?:led by|raises?|raised|lands?|gets?|announces?).*$/iu, "")
      .replace(/\.(ai|AI)$/u, " AI")
      .trim();
  }

  function cleanUsCompanyDisplayName(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[“”"]/g, "")
      .replace(/^(?:[^:]{1,24}:\s*)+/i, "")
      .replace(/\b(?:reportedly|exclusive)\b/ig, "")
      .replace(/\b(inc\.?|llc|ltd\.?|corp\.?|corporation)\s+(?:revealed|announced|said|disclosed|reported)\b.*$/i, "")
      .replace(/\b(inc\.?|llc|ltd\.?|corp\.?|corporation)\s+today\b.*$/i, "$1")
      .replace(/,\s+(?:a|an|the)\s+.*$/i, "")
      .replace(/\s+(?:raises?|raised|lands?|secures?|closes?|announces?|gets?|snags?)\b.*$/i, "")
      .replace(/\s+\b(?:inc\.?|llc|ltd\.?|corp\.?|corporation)\.?$/i, "")
      .replace(/\s+\|\s+.*$/i, "")
      .replace(/\s+-\s+.*$/i, "")
      .replace(/^(?:exclusive|startup|ai startup|software testing startup|company|the)\s+/i, "")
      .replace(/[,:;.!?]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  return {
    createCompanyNameNormalizer,
    normalizeCompanyName,
    normalizeCompanyLookupName,
    normalizeEntryCompanyLookupName,
    normalizeUsCompanyLookupName,
    normalizeUsCompanyIdentityName,
    normalizeCompactCompanyName,
    normalizeCompanyDisplayName,
    cleanUsCompanyDisplayName,
    stripCompanySuffix,
    stripEnglishCompanySuffix
  };
});
