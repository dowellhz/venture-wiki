function createSourcePageService({
  classifyUsCompanySource,
  hostname,
  normalizeText,
  normalizeUrlForCompare
} = {}) {
  function classifySearchPages(pages = [], classifiedAt) {
    return pages
      .map((page) => {
        const classification = classifyUsCompanySource(page);
        return {
          url: page.url || "",
          title: page.title || "",
          query: page.query || "",
          intent: page.intent || "",
          sourceType: classification.sourceType,
          sourceStrength: classification.sourceStrength,
          blocked: Boolean(classification.blocked),
          hasRawText: Boolean(page.rawText),
          classifiedAt
        };
      })
      .filter((item) => item.url || item.title)
      .slice(0, 30);
  }

  function summarizeClassifications(classifications = []) {
    const list = Array.isArray(classifications) ? classifications : [];
    const relevant = list.filter((item) => item.relevant !== false);
    const byType = {};
    for (const item of relevant) byType[item.sourceType || "unknown"] = (byType[item.sourceType || "unknown"] || 0) + 1;
    return {
      total: list.length,
      relevant: relevant.length,
      irrelevant: list.length - relevant.length,
      usable: relevant.filter((item) => !item.blocked).length,
      independentSources: relevant.filter(isIndependentSourceClassification).length,
      blocked: list.filter((item) => item.blocked).length,
      apiRequired: relevant.filter((item) => item.sourceType === "api_required").length,
      strong: relevant.filter((item) => item.sourceStrength === "strong" && !item.blocked).length,
      medium: relevant.filter((item) => item.sourceStrength === "medium" && !item.blocked).length,
      weak: relevant.filter((item) => item.sourceStrength === "weak").length,
      byType
    };
  }

  function mergeCandidateSourcePage(candidate = {}, pages = []) {
    const sourceUrl = String(candidate.sourceUrl || "");
    const candidatePages = [];
    for (const page of Array.isArray(candidate.manualSourcePages) ? candidate.manualSourcePages : []) {
      if (!page?.url || !page.rawText) continue;
      candidatePages.push({
        ...page,
        sourceOrigin: "manual"
      });
    }
    if (sourceUrl) {
      candidatePages.push({
        url: sourceUrl,
        title: candidate.sourceTitle || candidate.nameEn || "",
        searchSummary: candidate.sourceSummary || "",
        searchSnippet: candidate.sourceExcerpt || "",
        rawText: candidate.sourceExcerpt || ""
      });
    }
    for (const url of Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : []) {
      const value = String(url || "").trim();
      if (!value || value === sourceUrl) continue;
      candidatePages.push({
        url: value,
        title: value,
        searchSummary: "",
        searchSnippet: "",
        rawText: ""
      });
    }
    if (!candidatePages.length) return pages;
    const byKey = new Map();
    for (const page of [...candidatePages, ...pages]) {
      const key = String(page.url || page.title || "").toLowerCase();
      if (!key) continue;
      byKey.set(key, mergeDuplicateSourcePage(byKey.get(key), page));
    }
    return Array.from(byKey.values());
  }

  function mergeSourcePages(...groups) {
    const byKey = new Map();
    for (const page of groups.flatMap((group) => Array.isArray(group) ? group : [])) {
      const key = String(page?.url || page?.title || "").toLowerCase();
      if (!key) continue;
      byKey.set(key, mergeDuplicateSourcePage(byKey.get(key), page));
    }
    return Array.from(byKey.values());
  }

  function mergeDuplicateSourcePage(existing = null, incoming = {}) {
    if (!existing) return incoming;
    const incomingBlocked = isBlockedSearchPage(incoming);
    return {
      ...incoming,
      ...existing,
      title: existing.title || incoming.title || "",
      searchSummary: existing.searchSummary || incoming.searchSummary || "",
      searchSnippet: existing.searchSnippet || incoming.searchSnippet || "",
      rawText: existing.rawText || (incomingBlocked ? "" : incoming.rawText || ""),
      status: existing.status || (incomingBlocked ? "" : incoming.status || ""),
      httpStatus: existing.httpStatus || (incomingBlocked ? "" : incoming.httpStatus || "")
    };
  }

  function buildSourceExcerpts(pages = [], evidence = [], extractedAt) {
    const evidenceByUrl = new Map();
    for (const item of evidence) {
      if (!item.sourceUrl) continue;
      const list = evidenceByUrl.get(item.sourceUrl) || [];
      list.push(item);
      evidenceByUrl.set(item.sourceUrl, list);
    }
    return pages
      .map((page) => {
        const classification = classifyUsCompanySource(page);
        const excerpt = excerptPageText(page);
        if (!excerpt) return null;
        const relatedEvidence = evidenceByUrl.get(page.url || "") || [];
        return {
          sourceUrl: page.url || "",
          sourceTitle: page.title || "",
          sourceType: classification.sourceType,
          sourceStrength: classification.sourceStrength,
          sourceRelevant: true,
          excerpt,
          evidenceFields: Array.from(new Set(relatedEvidence.map((item) => item.field).filter((field) => field && field !== "source"))).slice(0, 8),
          ...sourcePublicationMetadata(page),
          extractedAt
        };
      })
      .filter(Boolean)
      .slice(0, 8);
  }

  function buildSourceMaterials(pages = [], extractedAt) {
    return pages
      .map((page) => {
        const text = normalizeText([page.rawText, page.searchSummary, page.searchSnippet].filter(Boolean).join("\n"));
        if (!text) return null;
        const classification = classifyUsCompanySource(page);
        return {
          sourceUrl: page.url || "",
          sourceTitle: page.title || "",
          sourceType: classification.sourceType,
          sourceStrength: classification.sourceStrength,
          sourceRelevant: true,
          text: text.length > 6000 ? `${text.slice(0, 6000).trim()}...` : text,
          ...sourcePublicationMetadata(page),
          extractedAt
        };
      })
      .filter(Boolean)
      .slice(0, 6);
  }

  function sourcePublicationMetadata(page = {}) {
    const publishedAt = String(
      page.publishedAt || page.sourcePublishedAt || page.publicationDate || ""
    ).trim();
    return publishedAt ? { publishedAt } : {};
  }

  function mergeSourceMaterials(previous = [], next = []) {
    return mergeSourceArtifacts(previous, next, "text");
  }

  function mergeSourceExcerpts(previous = [], next = []) {
    return mergeSourceArtifacts(previous, next, "excerpt").slice(0, 12);
  }

  function mergeSourceArtifacts(previous = [], next = [], textField) {
    const merged = [];
    const seen = new Set();
    const nextItems = Array.isArray(next) ? next : [];
    const previousItems = Array.isArray(previous) ? previous : [];
    const currentUrls = new Set(nextItems.map((item) => normalizeUrlForCompare(item.sourceUrl || "")).filter(Boolean));
    for (const item of [...nextItems, ...previousItems]) {
      if (previousItems.includes(item) && currentUrls.size && !currentUrls.has(normalizeUrlForCompare(item.sourceUrl || ""))) continue;
      if (item.sourceRelevant === false) continue;
      if (classifyUsCompanySource({ url: item.sourceUrl || "", title: item.sourceTitle || "", rawText: item[textField] || "" }).blocked) continue;
      const key = textField === "excerpt"
        ? `${item.sourceUrl || ""}:${item.excerpt || ""}`
        : String(item.sourceUrl || item.sourceTitle || item.text || "").toLowerCase();
      if (!item[textField] || !key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    return merged.slice(0, 8);
  }

  function inferWebsite(candidate = {}, page = {}) {
    const url = String(page.url || "");
    const host = hostname(url);
    if (!host) return "";
    if (/techcrunch|crunchbase|prnewswire|ycombinator|medium|substack|siliconangle|venturebeat|linkedin|pitchbook|dealroom|wellfound/.test(host)) return "";
    const normalizedName = String(candidate.nameEn || candidate.companyName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const compactHost = host.replace(/[^a-z0-9]/g, "");
    if (normalizedName && compactHost.includes(normalizedName.slice(0, Math.min(8, normalizedName.length)))) return `https://${host}`;
    return "";
  }

  function isBlockedSearchPage(page = {}) {
    const status = Number(page.status || page.httpStatus || 0);
    const text = String([page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" "));
    return [401, 403, 429, 999].includes(status) || /\b(captcha|access denied|forbidden|blocked|rate limit|enable javascript)\b/i.test(text);
  }

  function excerptPageText(page = {}) {
    const text = normalizeText([page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(". "));
    if (!text) return "";
    const sentences = text.split(/(?<=[.!?])\s+/).map((line) => line.trim()).filter(Boolean);
    const preferred = sentences.find((line) => /\b(raises?|raised|funding|Series|seed|investors?|founded|builds|develops|platform|software|AI)\b/i.test(line));
    const excerpt = preferred || sentences.slice(0, 2).join(" ");
    return excerpt.length > 420 ? `${excerpt.slice(0, 417).trim()}...` : excerpt;
  }

  return {
    buildSourceExcerpts,
    buildSourceMaterials,
    classifySearchPages,
    inferWebsite,
    mergeCandidateSourcePage,
    mergeSourcePages,
    mergeSourceExcerpts,
    mergeSourceMaterials,
    summarizeClassifications
  };
}

function isIndependentSourceClassification(item = {}) {
  if (!item || item.blocked || item.relevant === false) return false;
  return [
    "official_site",
    "funding_news",
    "external_article",
    "press_release",
    "company_blog",
    "accelerator_profile",
    "product_page"
  ].includes(item.sourceType || "");
}

module.exports = { createSourcePageService, isIndependentSourceClassification };
