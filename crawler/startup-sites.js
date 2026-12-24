const STARTUP_SITE_SEARCHES = [
  {
    id: "36kr",
    name: "36氪",
    hosts: ["36kr.com"],
    searchPathPatterns: [/^\/search(?:\/|$)/],
    resultPathPatterns: [/^\/p\/\d+/],
    buildUrl: (query) => `https://www.36kr.com/search/articles/${encodeURIComponent(query)}`
  },
  {
    id: "cyzone",
    name: "创业邦",
    hosts: ["cyzone.cn"],
    searchPathPatterns: [/^\/search(?:\/|$)/],
    resultPathPatterns: [/^\/article\/\d+\.html$/, /^\/news\/\d+\.html$/, /^\/content\/\d+\.html$/],
    buildUrl: (query) => `https://www.cyzone.cn/search?keyword=${encodeURIComponent(query)}`
  },
  {
    id: "leiphone",
    name: "雷峰网",
    hosts: ["leiphone.com"],
    searchPathPatterns: [/^\/search(?:\/|$)/],
    resultPathPatterns: [/^\/category\/[^/]+\/[^/]+\.html$/],
    buildUrl: (query) => `https://www.leiphone.com/search?s=${encodeURIComponent(query)}&site=article`
  },
  {
    id: "pingwest",
    name: "品玩",
    hosts: ["pingwest.com"],
    searchPathPatterns: [/^\/search(?:\/|$)/],
    resultPathPatterns: [/^\/w\/\d+/, /^\/a\/\d+/],
    buildUrl: (query) => `https://www.pingwest.com/search/${encodeURIComponent(query)}`
  },
  {
    id: "technode",
    name: "动点科技",
    hosts: ["cn.technode.com"],
    searchPathPatterns: [/^\/$/],
    resultPathPatterns: [/^\/post\/\d{4}-\d{2}-\d{2}\//],
    buildUrl: (query) => `https://cn.technode.com/?s=${encodeURIComponent(query)}`
  },
  {
    id: "innohere",
    name: "InnoHere英诺嘿呀",
    hosts: ["www.innohere.com", "innohere.com"],
    searchPathPatterns: [/^\/search\.html$/],
    resultPathPatterns: [/^\/ir\/\d+\/(?:dynamics|general|finance|product|business|core|solution|honor|case|video)\.html$/],
    buildUrl: (query) => `https://www.innohere.com/search.html?q=${encodeURIComponent(query)}`
  }
];

function getEnabledStartupSites(config = {}) {
  if (typeof config === "string") return STARTUP_SITE_SEARCHES;
  if (String(config?.startupSiteEnabled || "1") === "0") return [];
  const toggles = config?.startupSiteToggles || {};
  return STARTUP_SITE_SEARCHES.filter((site) => String(toggles[site.id] || "1") !== "0");
}

module.exports = { STARTUP_SITE_SEARCHES, getEnabledStartupSites };
