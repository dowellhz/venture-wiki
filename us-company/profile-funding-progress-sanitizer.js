"use strict";

const PROGRESS_SECTION = "经营进展";

function sanitizeUsCompanyFundingProgress({ sections = {}, companyIntroData = {}, companyIntro = "", company = {}, sources = [] } = {}) {
  const observedAmounts = collectObservedFundingAmountKeys(company, sources);
  if (observedAmounts.size < 2) return { sections, companyIntroData, companyIntro };
  const nextSections = { ...(sections || {}) };
  const nextIntroData = cloneIntroData(companyIntroData);
  if (nextSections[PROGRESS_SECTION]) {
    nextSections[PROGRESS_SECTION] = sanitizeFundingProgressText(nextSections[PROGRESS_SECTION], observedAmounts);
  }
  if (nextIntroData.progress && typeof nextIntroData.progress === "object") {
    nextIntroData.progress = Object.fromEntries(Object.entries(nextIntroData.progress).map(([key, value]) => [
      key,
      typeof value === "string" ? sanitizeFundingProgressText(value, observedAmounts) : value
    ]));
  }
  return {
    sections: nextSections,
    companyIntroData: nextIntroData,
    companyIntro: sanitizeFundingProgressText(companyIntro, observedAmounts)
  };
}

function collectObservedFundingAmountKeys(company = {}, sources = []) {
  const texts = [
    company.fundingAmount,
    company.companyIntroData?.financing?.amount,
    company.companyIntroData?.financing?.content,
    ...(Array.isArray(company.canonicalFundingEvents) && company.canonicalFundingEvents.length
      ? company.canonicalFundingEvents.map((event) => event?.amount)
      : (Array.isArray(company.fundingEvents) ? company.fundingEvents.map((event) => event?.amount) : [])),
    ...(Array.isArray(company.companyIntroData?.financing?.rounds) ? company.companyIntroData.financing.rounds.map((event) => event?.amount) : []),
    ...collectSourceTexts(sources)
  ];
  const keys = new Set();
  for (const text of texts) {
    for (const amount of extractMoneyMentions(text)) keys.add(amount.key);
  }
  return keys;
}

function sanitizeFundingProgressText(value = "", observedAmounts = new Set()) {
  const text = String(value || "");
  if (!text || !observedAmounts.size) return text;
  return text.replace(/([^。；;\n]{0,80}[（(]\s*约\s*[^）)]{1,80}[）)][^。；;\n]{0,80})/g, (segment) => {
    const mentions = extractMoneyMentions(segment).filter((mention) => observedAmounts.has(mention.key));
    const currencies = new Set(mentions.map((mention) => mention.currency));
    if (mentions.length < 2 || currencies.size < 2) return segment;
    return segment.replace(/[（(]\s*约\s*([^）)]{1,80})\s*[）)]/, "（另有来源披露$1，口径需核验）");
  });
}

function extractMoneyMentions(value = "") {
  const text = String(value || "");
  const mentions = [];
  collectRegexMentions(text, /\$\s*([0-9][0-9,.]*)(?:\s*(billion|bn|b|million|mn|m|thousand|k))?/gi, (match) => {
    const amount = scaleWesternNumber(match[1], match[2]);
    return amount ? { currency: "usd", key: `usd:${amount}` } : null;
  }, mentions);
  collectRegexMentions(text, /([0-9][0-9,.]*)\s*(亿|万)?\s*美元/g, (match) => {
    const amount = scaleChineseUnit(match[1], match[2]);
    return amount ? { currency: "usd", key: `usd:${amount}` } : null;
  }, mentions);
  collectRegexMentions(text, /([0-9][0-9,.]*)\s*(billion|bn|million|mn|thousand|k)?\s*(?:US\s*)?dollars?\b/gi, (match) => {
    const amount = scaleWesternNumber(match[1], match[2]);
    return amount ? { currency: "usd", key: `usd:${amount}` } : null;
  }, mentions);
  collectRegexMentions(text, /([0-9][0-9,.]*)\s*(亿|万)?\s*韩元/g, (match) => {
    const amount = scaleChineseUnit(match[1], match[2]);
    return amount ? { currency: "krw", key: `krw:${amount}` } : null;
  }, mentions);
  collectRegexMentions(text, /([0-9][0-9,.]*)\s*(billion|bn|million|mn|thousand|k)?\s*(?:South Korean\s*)?won\b/gi, (match) => {
    const amount = scaleWesternNumber(match[1], match[2]);
    return amount ? { currency: "krw", key: `krw:${amount}` } : null;
  }, mentions);
  return dedupeMentions(mentions);
}

function collectRegexMentions(text, pattern, build, mentions) {
  for (const match of text.matchAll(pattern)) {
    const mention = build(match);
    if (mention) mentions.push({ ...mention, text: match[0] });
  }
}

function scaleWesternNumber(value, unit = "") {
  const number = Number(String(value || "").replace(/,/g, ""));
  if (!Number.isFinite(number)) return 0;
  const normalizedUnit = String(unit || "").toLowerCase();
  const multiplier = /^(billion|bn|b)$/.test(normalizedUnit) ? 1_000_000_000
    : /^(million|mn|m)$/.test(normalizedUnit) ? 1_000_000
      : /^(thousand|k)$/.test(normalizedUnit) ? 1_000
        : 1;
  return Math.round(number * multiplier);
}

function scaleChineseUnit(value, unit = "") {
  const number = Number(String(value || "").replace(/,/g, ""));
  if (!Number.isFinite(number)) return 0;
  const multiplier = unit === "亿" ? 100_000_000 : unit === "万" ? 10_000 : 1;
  return Math.round(number * multiplier);
}

function collectSourceTexts(sources = []) {
  const texts = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!source || typeof source !== "object") continue;
    texts.push(source.title, source.sourceTitle, source.summary, source.rawText, source.text, source.content, source.excerpt, source.searchSummary);
    for (const page of Array.isArray(source.publicPages) ? source.publicPages : []) {
      texts.push(page?.title, page?.rawText, page?.rawMarkdown, page?.searchSummary, page?.text, page?.content, page?.excerpt);
    }
  }
  return texts;
}

function cloneIntroData(companyIntroData = {}) {
  return {
    ...(companyIntroData || {}),
    ...(companyIntroData?.progress ? { progress: { ...companyIntroData.progress } } : {})
  };
}

function dedupeMentions(mentions = []) {
  const seen = new Set();
  return mentions.filter((mention) => {
    const key = `${mention.currency}:${mention.key}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  collectObservedFundingAmountKeys,
  extractMoneyMentions,
  sanitizeFundingProgressText,
  sanitizeUsCompanyFundingProgress
};
