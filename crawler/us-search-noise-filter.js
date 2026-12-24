function isNewsSearchChromeUrl(value = "") {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "w3.org" || host.endsWith(".w3.org")) return true;
    if (host === "schemas.live.com") return true;
    if (host === "bing.com" || host.endsWith(".bing.com")) return true;
    if (host === "clarity.ms" || host.endsWith(".clarity.ms")) return true;
    return false;
  } catch {
    return true;
  }
}

function isUsCompanyRadarSearchNoise(page = {}) {
  if (String(page.scope || "") !== "us_company_radar") return false;
  let host = "";
  try {
    host = new URL(page.url || "").hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return false;
  }
  if (isKnownNoiseHost(host)) return true;
  if (host === "cn" || host.endsWith(".cn") || host.endsWith(".edu.cn") || host.endsWith(".gov.cn")) return true;
  const text = String([page.title, page.searchSnippet, page.searchSummary].filter(Boolean).join(" "));
  if (/\b(?:week number|current week number|week - wikipedia)\b/i.test(text)) return true;
  const cjkCount = (text.match(/[\u3400-\u9fff]/g) || []).length;
  return cjkCount >= 6;
}

function isKnownNoiseHost(host = "") {
  return NOISE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

const NOISE_DOMAINS = [
  "baidu.com",
  "zhihu.com",
  "douyin.com",
  "qq.com",
  "iciba.com",
  "qcc.com",
  "tianyancha.com",
  "aiqicha.baidu.com",
  "sohu.com",
  "so.com",
  "ip138.com",
  "360.cn",
  "csdn.net",
  "bilibili.com",
  "bing.net",
  "mm.bing.net",
  "tc.mm.bing.net",
  "live.com",
  "cloud.microsoft",
  "office.com",
  "microsoftapp.net",
  "bing.microsoftapp.net",
  "clarity.ms",
  "adjust.com",
  "imdb.com",
  "msn.com",
  "calendar-365.com",
  "epochconverter.com",
  "powerthesaurus.org",
  "thesaurus.com",
  "promova.com",
  "chinatimes.com"
];

module.exports = {
  isNewsSearchChromeUrl,
  isUsCompanyRadarSearchNoise
};
