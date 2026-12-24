const {
  decodeBingRedirectUrl,
  isUsefulPublicUrl,
  unwrapSearchUrl
} = require("../shared/search-result-url.js");

function extractSearchResultUrls(html, baseUrl = "") {
  return extractSearchResultItems(html, baseUrl).map((item) => item.url);
}

function extractSearchResultItems(html, baseUrl = "") {
  const items = [];
  for (const match of String(html || "").matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const raw = decodeHtml(match[1]);
    const resolved = unwrapSearchUrl(raw, baseUrl);
    if (!resolved) continue;
    items.push({
      url: resolved,
      title: htmlToText(match[2]),
      searchSnippet: "",
      resultRank: items.length + 1
    });
  }
  return items;
}

function extractBingResultUrls(html, baseUrl = "") {
  return extractBingResultItems(html, baseUrl).map((item) => item.url);
}

function extractBingResultItems(html, baseUrl = "") {
  const text = String(html || "");
  const items = [];
  const resultBlocks = [...text.matchAll(/<li\b[^>]*class=["'][^"']*\bb_algo\b[^"']*["'][^>]*>[\s\S]*?<\/li>/gi)]
    .map((match) => match[0]);
  for (const block of resultBlocks) {
    const h2Match = block.match(/<h2\b[^>]*>[\s\S]*?<a\b[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const raw = decodeHtml(h2Match?.[1] || "");
    const resolved = raw ? unwrapSearchUrl(raw, baseUrl) : "";
    if (!resolved) continue;
    const caption = block.match(/<div\b[^>]*class=["'][^"']*\bb_caption\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
      || block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1]
      || "";
    items.push({
      url: resolved,
      title: htmlToText(h2Match?.[2] || ""),
      searchSnippet: htmlToText(caption),
      resultRank: items.length + 1
    });
  }
  return items.length ? items : extractSearchResultItems(html, baseUrl);
}

function extractBingRssResultUrls(xml, baseUrl = "") {
  return extractBingRssResultItems(xml, baseUrl).map((item) => item.url);
}

function extractBingRssResultItems(xml, baseUrl = "") {
  const items = [];
  for (const match of String(xml || "").matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const raw = decodeHtml(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const resolved = raw ? unwrapSearchUrl(raw, baseUrl) : "";
    if (!resolved) continue;
    items.push({
      url: resolved,
      title: decodeRssText(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ""),
      searchSnippet: decodeRssText(block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || ""),
      resultRank: items.length + 1
    });
  }
  return items;
}

function decodeRssText(value = "") {
  return decodeHtml(String(value || "").replace(/^<!\[CDATA\[|\]\]>$/g, ""))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractRawHttpUrls(html) {
  const seen = new Set();
  const urls = [];
  for (const match of String(html || "").matchAll(/https?:\/\/[^"'<>\\\s]+/gi)) {
    const url = decodeHtml(match[0]).replace(/[),.;]+$/g, "");
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function buildCompanyCandidateUrls(companyName) {
  const compact = String(companyName || "").replace(/\s+/g, "");
  const encoded = encodeURIComponent(compact);
  const urls = [
    `https://baike.baidu.com/item/${encoded}`,
    `https://www.qcc.com/web/search?key=${encoded}`,
    `https://www.tianyancha.com/search?key=${encoded}`
  ];
  const domainHints = {
    宁德时代: ["https://www.catl.com"],
    比亚迪: ["https://www.bydglobal.com", "https://www.byd.com"],
    腾讯: ["https://www.tencent.com"],
    阿里巴巴: ["https://www.alibabagroup.com"],
    百度: ["https://www.baidu.com"],
    美团: ["https://about.meituan.com"],
    小米: ["https://www.mi.com"],
    华为: ["https://www.huawei.com"],
    京东: ["https://www.jd.com"]
  };
  for (const [name, hints] of Object.entries(domainHints)) {
    if (compact.includes(name) || name.includes(compact)) urls.unshift(...hints);
  }
  return urls;
}

function extractTitle(html) {
  return String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() || "";
}

function htmlToText(html) {
  return decodeHtml(html)
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&emsp;/g, " ")
    .replace(/&ensp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'");
}

module.exports = {
  extractSearchResultItems,
  extractSearchResultUrls,
  extractBingResultItems,
  extractBingResultUrls,
  extractBingRssResultItems,
  extractBingRssResultUrls,
  extractRawHttpUrls,
  decodeBingRedirectUrl,
  buildCompanyCandidateUrls,
  unwrapSearchUrl,
  isUsefulPublicUrl,
  extractTitle,
  htmlToText,
  decodeHtml
};
