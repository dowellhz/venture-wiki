const FUNDING_SIGNAL_RE = /\b(raised|raises|raise|gets?|got|lands?|landed|secures?|secured|closes?|closed|snags?|snagged|nabs?|nabbed|bags?|bagged|scores?|scored|picks?\s+up|picked\s+up|funding|financing|seed|pre-seed|series\s+[a-f]|venture|investment|investors?|led by|backed by|emerges?\s+from\s+stealth|comes?\s+out\s+of\s+stealth)\b/i;
const COMPANY_SUFFIX_RE = /\b(inc\.?|llc|ltd\.?|corp\.?|corporation|technologies|technology|labs?|systems|solutions|partners|research|intuition|ai|bio|health|robotics|software)\b/i;
const { cleanUsCompanyDisplayName } = require("../shared/company-name-normalizer.js");

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeCompanyName(value) {
  return cleanUsCompanyDisplayName(normalizeText(value));
}

function looksLikeFundingItem(item = {}) {
  const text = normalizeText([item.title, item.summary, item.contentSnippet, item.description].filter(Boolean).join(" "));
  return Boolean(FUNDING_SIGNAL_RE.test(text) && !isExcludedFundingNews(text) && extractCompanyNameFromFundingTitle(text));
}

function extractCompanyNameFromFundingTitle(value) {
  const text = normalizeText(value).replace(/^PR Newswire[:\s-]+/i, "");
  if (isExcludedFundingNews(text)) return "";
  if (/\b[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}\s+raises?\b.*\bfor\s+(?:his|her|their)\b.*\bstartup\b/i.test(text)) return "";
  const rankedCompany = extractRankedFundingCompany(text);
  if (rankedCompany) return rankedCompany;
  const howCompany = extractHowFundingCompany(text);
  if (howCompany) return howCompany;
  const makerCompany = extractContextualFundingCompany(text);
  if (makerCompany) return makerCompany;
  const patterns = [
    /\b([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){0,3}\s+(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation|Labs?|Technologies|Technology|Systems|AI|Bio|Health|Robotics|Software))\b[^.]{0,120}?\b(?:has\s+raised|raised|raises?|lands?|secures?|closes?|announces?|gets?|snags?|nabs?|bags?|scores?|picks?\s+up|emerges?\s+from\s+stealth|comes?\s+out\s+of\s+stealth)\b/,
    /\b([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){1,3})['’]s\b[^.]{0,120}?(?:\$|valuation|funding|bet|round|raise|raised|raises)\b/,
    /\b(?:startup|company)\s+([A-Z][A-Za-z0-9&.' -]{1,60}?\b(?:Inc\.?|LLC|Ltd\.?|Corp\.?|Corporation)?)\s+(?:revealed|announced|said|disclosed|reported)\b/i,
    /\b(?:startup|company)\s+([A-Z][A-Za-z0-9&.' -]{1,60}?)\s+(?:raises?|raised|lands?|secures?|closes?|announces?|gets?|snags?|nabs?|bags?|scores?|picks?\s+up|emerges?\s+from\s+stealth|comes?\s+out\s+of\s+stealth)\b/i,
    /^(.{2,80}?)\s+(?:raises?|raised|lands?|secures?|closes?|announces?|gets?|snags?|nabs?|bags?|scores?|picks?\s+up)\s+(?:(?:US)?\$|€|£|[0-9]|undisclosed|seed|series|pre-seed)/i,
    /^(.{2,80}?)\s+(?:emerges?\s+from\s+stealth|comes?\s+out\s+of\s+stealth)\s+(?:with|and)\s+(?:(?:US)?\$|€|£|[0-9]|undisclosed|seed|series|pre-seed)/i,
    /^(.{2,80}?)\s+(?:completes?|launches?)\s+.*?\b(?:funding|financing|round)\b/i,
    /^(.{2,80}?)\s+.*?\b(?:raises?|raised)\b/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const candidate = normalizeCompanyName(match?.[1] || "");
    if (isPlausibleCompanyName(candidate)) return candidate;
  }
  return "";
}

function extractRankedFundingCompany(text = "") {
  if (!/\b(?:week'?s|biggest funding rounds|top\s+\d+|megadeals|funding rounds)\b/i.test(text)) return "";
  const match = text.match(/(?:^|\s)(?:\d+\.|\(\d+\)|#\d+)\s*([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){0,3})\s*,\s*(?:US)?\$\s?\d/i);
  const candidate = normalizeCompanyName(match?.[1] || "");
  return isPlausibleCompanyName(candidate) ? candidate : "";
}

function extractHowFundingCompany(text = "") {
  const match = text.match(/(?:^|[:.;]\s*)How\s+([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){0,3})\s+\b(?:pulled|raised|landed|secured|closed|got|built|won)\b/i);
  const candidate = normalizeCompanyName(match?.[1] || "");
  return isPlausibleCompanyName(candidate) ? candidate : "";
}

function extractContextualFundingCompany(text = "") {
  const match = text.match(/\b(?:maker|developer|provider|platform)\s+([A-Z][A-Za-z0-9&.'-]+(?:\s+[A-Z][A-Za-z0-9&.'-]+){1,3})\s+(?:hits?|raised|raises?|lands?|secures?|closes?|announces?|gets?|snags?)\b/i);
  const candidate = normalizeCompanyName(match?.[1] || "");
  return isPlausibleCompanyName(candidate, { allowTitleCaseName: true }) ? candidate : "";
}

function isPlausibleCompanyName(value, options = {}) {
  const text = normalizeText(value);
  if (text.length < 2 || text.length > 80) return false;
  if (/^(the|this|how|why|what|inside|snapshot|sector snapshot|startup|company|ai startup|robotaxis|general|sector|scaled|sail|largest|ai|a new)$/i.test(text)) return false;
  if (/^(week|the week|biggest funding rounds|funding rounds)$/i.test(text)) return false;
  if (/,/.test(text) && /\b(?:founded by|startup|alums?|human-centric|ai startup)\b/i.test(text)) return false;
  if (!options.allowTitleCaseName && !COMPANY_SUFFIX_RE.test(text) && /^[A-Z][a-z.'-]+(?:\s+[A-Z][a-z.'-]+){1,3}$/.test(text)) return false;
  return /[A-Za-z0-9]/.test(text) || COMPANY_SUFFIX_RE.test(text);
}

function isExcludedFundingNews(value) {
  const text = normalizeText(value);
  if (!text) return false;
  if (/^Sector Snapshot:/i.test(text)) return true;
  if (/\bSector Snapshot\b/i.test(text) && /\b(startups?|venture funding|funding surges|record numbers)\b/i.test(text)) return true;
  if (/\braises?\s+the\s+bar\b/i.test(text)) return true;
  if (/\b(?:shares?\s+(?:jump|jumps|rise|rises|fall|falls|drop|drops)|raises?\s+outlook|guidance upgrade|buybacks?)\b/i.test(text)) return true;
  if (/\b(?:acquires?|acquisition|to acquire)\b/i.test(text)) return true;
  if (/\b(?:Menlo Ventures|Valor Equity Partners|Venture firm|Private equity|PE firm|VC firm)\b/i.test(text) && /\b(?:raises?|raised|raising|closes?|closed|looks to raise)\b.{0,120}\bfunds?\b/i.test(text)) return true;
  if (/\b(?:venture|investment|private equity|equity)\s+firm\b.{0,120}\b(?:raises?|raised|raising|closes?|closed)\b.{0,120}\b(?:funds?|fund\s+[ivxlcdm]+|capital raise)\b/i.test(text)) return true;
  if (/\b(?:raises?|raised|raising|closes?|closed|looks to raise)\b.{0,80}\b(?:fund\s+[ivxlcdm]+|new funds?|latest fund|capital raise)\b/i.test(text)) return true;
  if (/\b(?:Fund\s+[IVXLCDM]+|new funds?|latest fund)\b/i.test(text) && /\b(?:Valor Equity Partners|Menlo Ventures|Venture firm|Private equity|PE firm|VC firm)\b/i.test(text)) return true;
  return false;
}

function extractFundingRound(value) {
  const text = ` ${normalizeText(value).toLowerCase()} `;
  const phrases = [
    [" pre-seed ", "pre-seed"],
    [" pre seed ", "pre-seed"],
    [" seed ", "seed"],
    [" series a+ ", "Series A+"],
    [" series a ", "Series A"],
    [" series b+ ", "Series B+"],
    [" series b ", "Series B"],
    [" series c+ ", "Series C+"],
    [" series c ", "Series C"],
    [" series d+ ", "Series D+"],
    [" series d ", "Series D"],
    [" series e+ ", "Series E+"],
    [" series e ", "Series E"],
    [" series f+ ", "Series F+"],
    [" series f ", "Series F"],
    [" angel ", "angel"],
    [" bridge ", "bridge"],
    [" strategic ", "strategic"],
    [" growth ", "growth"]
  ];
  return phrases.find(([phrase]) => text.includes(phrase))?.[1] || "";
}

function extractFundingAmount(value) {
  const text = normalizeText(value);
  const contextual = [
    /\b(?:raises?|raised|lands?|landed|secures?|secured|closes?|closed|gets?|got|snags?|snagged|nabs?|nabbed|bags?|bagged|scores?|scored|picks?\s+up|picked\s+up)\s+(((?:US)?\$|€|£)\s?\d+(?:\.\d+)?\s?(?:million|billion|m|b|bn|k)?|\d+(?:\.\d+)?\s?(?:million|billion)\s?(?:dollars|USD)?)/i,
    /\b(?:emerges?\s+from\s+stealth|comes?\s+out\s+of\s+stealth)\s+(?:with|and)\s+(((?:US)?\$|€|£)\s?\d+(?:\.\d+)?\s?(?:million|billion|m|b|bn|k)?|\d+(?:\.\d+)?\s?(?:million|billion)\s?(?:dollars|USD)?)/i,
    /\bwith\s+(((?:US)?\$|€|£)\s?\d+(?:\.\d+)?\s?(?:million|billion|m|b|bn|k)?|\d+(?:\.\d+)?\s?(?:million|billion)\s?(?:dollars|USD)?)\s+(?:in\s+)?(?:funding|financing|investment|round)\b/i,
    /(((?:US)?\$|€|£)\s?\d+(?:\.\d+)?\s?(?:million|billion|m|b|bn|k)?|\d+(?:\.\d+)?\s?(?:million|billion)\s?(?:dollars|USD)?)\s+(?:in\s+)?(?:funding|financing|investment|round)\b/i
  ];
  for (const pattern of contextual) {
    const match = text.match(pattern);
    if (match?.[1]) return normalizeText(match[1]);
  }
  const match = text.match(/(?:(?:US)?\$|€|£)\s?\d+(?:\.\d+)?\s?(?:million|billion|m|b|bn|k)?|\d+(?:\.\d+)?\s?(?:million|billion)\s?(?:dollars|USD)?/i);
  return normalizeText(match?.[0] || "");
}

function extractInvestors(value) {
  const text = normalizeText(value);
  const patterns = [
    /\bled by\s+(.{2,100}?)(?:\.|, with|, and|;|$)/i,
    /\bfrom\s+(.{2,100}?)(?:\.|, with|, and|;|$)/i,
    /\binvestors? include(?:s|d)?\s+(.{2,100}?)(?:\.|;|$)/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const investors = cleanInvestors(match?.[1] || "");
    if (investors) return investors;
  }
  return "";
}

function cleanInvestors(value) {
  const text = normalizeText(value)
    .replace(/\s+(?:participating|joining).*$/i, "")
    .replace(/\s+to\s+(?:help|end|defend|launch|build|expand|accelerate|bring|make|clean|stop)\b.*$/i, "")
    .replace(/\s+for\s+(?:its|his|her|their|the)\b.*$/i, "")
    .replace(/[,:;.!?]+$/g, "")
    .trim();
  if (!text || text.length > 120) return "";
  if (/^(attack|growth|startup|company|funding|financing|round|seed|series)$/i.test(text)) return "";
  if (!/[A-Z0-9&]/.test(text)) return "";
  return text;
}

module.exports = {
  extractCompanyNameFromFundingTitle,
  extractFundingAmount,
  extractFundingRound,
  extractInvestors,
  isExcludedFundingNews,
  looksLikeFundingItem,
  normalizeCompanyName,
  normalizeText
};
