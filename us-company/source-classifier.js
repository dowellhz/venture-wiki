const BLOCKED_DOMAINS = [
  "crunchbase.com",
  "pitchbook.com",
  "linkedin.com",
  "wellfound.com",
  "dealroom.co"
];

const NOISE_DOMAINS = [
  "baike.baidu.com",
  "baidu.com",
  "douyin.com",
  "zhihu.com",
  "iciba.com",
  "qcc.com",
  "tianyancha.com",
  "aiqicha.baidu.com",
  "sohu.com",
  "so.com",
  "ip138.com",
  "360.cn",
  "csdn.net",
  "dominos.com",
  "qq.com",
  "navitime.co.jp",
  "worldtimebuddy.com",
  "savvytime.com",
  "naver.com",
  "britannica.com",
  "newton.com.tw",
  "wenku.baidu.com",
  "sogou.com",
  "baike.sogou.com",
  "u.gg",
  "leagueoflegends.com",
  "fandom.com",
  "mobalytics.gg",
  "mobafire.com",
  "playvalorant.com",
  "harrypotter.com",
  "fantasytopics.com",
  "imdb.com",
  "microsoftapp.net",
  "bing.microsoftapp.net",
  "adjust.com",
  "4399.com",
  "4399.net",
  "7k7k.com",
  "msn.com",
  "grok.com",
  "calendar-365.com",
  "epochconverter.com",
  "powerthesaurus.org",
  "thesaurus.com",
  "promova.com"
];

function classifyUsCompanySource(page = {}) {
  const url = String(page.url || "");
  const host = hostname(url);
  const path = pathname(url);
  const rawText = String([page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" "));
  const text = rawText.toLowerCase();
  if (!host) return { sourceType: "search_snippet", sourceStrength: "weak", blocked: false };
  if (isBlockedPage(page, text)) return { sourceType: "blocked", sourceStrength: "weak", blocked: true };
  if (NOISE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return { sourceType: "search_noise", sourceStrength: "weak", blocked: true };
  }
  if (isThirdPartyDatabaseHost(host)) {
    return { sourceType: "database_reference", sourceStrength: "weak", blocked: false };
  }
  if (isNonEnglishNoise(host, rawText)) {
    return { sourceType: "search_noise", sourceStrength: "weak", blocked: true };
  }
  if (host.endsWith(".cn") || host.endsWith(".com.cn") || host.endsWith(".gov.cn") || host.endsWith(".edu.cn")) {
    return { sourceType: "search_noise", sourceStrength: "weak", blocked: true };
  }
  if (/ycombinator\.com$/.test(host) || host.endsWith(".ycombinator.com")) {
    return { sourceType: "accelerator_profile", sourceStrength: "strong", blocked: false };
  }
  if (/techcrunch\.com$|news\.crunchbase\.com$|prnewswire\.com$|thenextweb\.com$/.test(host)) {
    return { sourceType: "funding_news", sourceStrength: "strong", blocked: false };
  }
  if (/wikipedia\.org$|wikidata\.org$|crunchbase\.com$/.test(host)) {
    return { sourceType: "database_reference", sourceStrength: "weak", blocked: false };
  }
  if (BLOCKED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return { sourceType: "api_required", sourceStrength: "weak", blocked: true };
  }
  if (/medium\.com$|substack\.com$|siliconangle\.com$|venturebeat\.com$/.test(host)) {
    return { sourceType: "funding_news", sourceStrength: "medium", blocked: false };
  }
  if (/reuters\.com$|cnbc\.com$|forbes\.com$|businessinsider\.com$|theinformation\.com$|wsj\.com$|bloomberg\.com$|axios\.com$|theverge\.com$|wired\.com$|technologyreview\.com$/.test(host)) {
    return { sourceType: "external_article", sourceStrength: "medium", blocked: false };
  }
  if (/jobs|careers|greenhouse|lever\.co|ashbyhq/i.test(url)) {
    return { sourceType: "jobs_page", sourceStrength: "medium", blocked: false };
  }
  if (/\/(press|news|newsroom|announcements?|releases?)\b/i.test(path)) {
    return { sourceType: "press_release", sourceStrength: "strong", blocked: false };
  }
  if (/\b(press release|announces|raised|funding|series [a-z]|seed round)\b/i.test(text)) {
    return { sourceType: "external_article", sourceStrength: "medium", blocked: false };
  }
  if (/\/(blog|posts?|articles?)\b/i.test(path)) {
    return { sourceType: "company_blog", sourceStrength: "medium", blocked: false };
  }
  if (/\/(product|platform|solutions?|customers?)\b/i.test(path)) {
    return { sourceType: "product_page", sourceStrength: page.rawText ? "medium" : "weak", blocked: false };
  }
  if (/\/(about|company|team|mission)\b/i.test(path)) {
    return { sourceType: "official_site", sourceStrength: page.rawText ? "strong" : "medium", blocked: false };
  }
  if ((path === "/" || path === "") && page.rawText) {
    return { sourceType: "official_site", sourceStrength: "strong", blocked: false };
  }
  if (page.rawText) {
    return { sourceType: "external_article", sourceStrength: "medium", blocked: false };
  }
  return { sourceType: "database_reference", sourceStrength: "weak", blocked: false };
}

function hostname(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function pathname(value) {
  try {
    return new URL(value).pathname.toLowerCase();
  } catch {
    return "";
  }
}

function isBlockedPage(page = {}, text = "") {
  const status = Number(page.status || page.httpStatus || 0);
  if ([401, 403, 429, 999].includes(status)) return true;
  return /\b(cloudflare|captcha|access denied|forbidden|datadome|blocked|rate limit|enable javascript)\b/i.test(text);
}

function isNonEnglishNoise(host = "", text = "") {
  if (host === "chinatimes.com" || host.endsWith(".chinatimes.com")) return true;
  const cjkCount = (String(text || "").match(/[\u3400-\u9fff]/g) || []).length;
  return cjkCount >= 12;
}

function isThirdPartyDatabaseHost(host = "") {
  return host === "cbinsights.com" || host.endsWith(".cbinsights.com");
}

function sourceStrengthRank(value) {
  if (value === "strong") return 3;
  if (value === "medium") return 2;
  if (value === "weak") return 1;
  return 0;
}

module.exports = {
  classifyUsCompanySource,
  hostname,
  isThirdPartyDatabaseHost,
  pathname,
  sourceStrengthRank
};
