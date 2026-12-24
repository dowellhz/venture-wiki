const { stripAnyCitations } = require("../text/public.js");

function createCitationEvidenceService({
  quoteMinLength = 18,
  quoteMaxLength = 280
} = {}) {
  function buildEntryCitations(entry, sources = []) {
    const sourceTexts = sources.map(normalizeSourceText).filter((source) => source.text);
    const claims = extractEntryClaims(entry);
    const citations = {};
    let index = 1;
    for (const claim of claims) {
      const evidence = findEvidenceForClaim(claim.text, sourceTexts, { quoteMinLength, quoteMaxLength });
      if (!evidence) continue;
      const id = `c${index}`;
      citations[id] = {
        id,
        target: claim.target,
        sourceId: evidence.sourceId,
        sourceTitle: evidence.sourceTitle,
        sourcePath: evidence.sourcePath,
        quote: evidence.quote,
        claim: claim.text
      };
      index += 1;
    }
    return citations;
  }

  function verifyEntryCitations(entry, sources = []) {
    const citations = entry?.citations && typeof entry.citations === "object" ? entry.citations : {};
    const sourceTexts = new Map(sources.map((source) => {
      const normalized = normalizeSourceText(source);
      return [source.id, normalized.text];
    }));
    return Object.values(citations).map((citation) => {
      const text = sourceTexts.get(citation.sourceId) || "";
      const quote = String(citation.quote || "").trim();
      return {
        id: citation.id,
        sourceId: citation.sourceId,
        target: citation.target || "",
        ok: Boolean(quote && text.includes(quote)),
        quote
      };
    });
  }

  return { buildEntryCitations, verifyEntryCitations };
}

function extractEntryClaims(entry = {}) {
  const fields = [
    { target: "summary", text: entry.summary || "" },
    { target: "companyIntro", text: entry.companyIntro || "" },
    ...Object.entries(entry.sections || {}).map(([name, text]) => ({ target: `sections.${name}`, text }))
  ];
  const claims = [];
  for (const field of fields) {
    for (const sentence of splitClaimSentences(field.text)) {
      const clean = cleanClaimText(sentence);
      if (!isUsefulClaim(clean)) continue;
      claims.push({ target: field.target, text: clean });
      if (claims.length >= 80) return claims;
    }
  }
  return dedupeClaims(claims);
}

function findEvidenceForClaim(claim, sourceTexts, { quoteMinLength, quoteMaxLength }) {
  const claimKey = normalizeForMatch(claim);
  if (!claimKey || claimKey.length < 8) return null;
  const tokens = selectClaimTokens(claim);
  for (const source of sourceTexts) {
    const sentences = splitSourceSentences(source.text);
    const exact = sentences.find((sentence) => {
      const sentenceKey = normalizeForMatch(sentence);
      return sentenceKey.length >= 8 && (sentenceKey.includes(claimKey) || claimKey.includes(sentenceKey));
    });
    if (exact) return buildEvidence(source, exact, quoteMaxLength);
    const scored = sentences
      .map((sentence) => ({ sentence, score: scoreSentenceEvidence(sentence, tokens) }))
      .filter((item) => item.score >= Math.max(2, Math.min(4, tokens.length)))
      .sort((a, b) => b.score - a.score || b.sentence.length - a.sentence.length)[0];
    if (scored && scored.sentence.length >= quoteMinLength) return buildEvidence(source, scored.sentence, quoteMaxLength);
  }
  return null;
}

function normalizeSourceText(source = {}) {
  const publicPages = (source.publicPages || [])
    .map((page) => [page.title, page.rawText, page.rawMarkdown, page.searchSummary].filter(Boolean).join("\n"))
    .join("\n\n");
  const text = [
    source.parsedText,
    source.summary,
    publicPages
  ].filter(Boolean).join("\n\n");
  return {
    sourceId: source.id || "",
    sourceTitle: source.title || source.id || "",
    sourcePath: source.archivePath || source.path || source.originalPath || "",
    text: normalizeWhitespace(text)
  };
}

function splitClaimSentences(text) {
  return stripAnyCitations(normalizeWhitespace(text))
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitSourceSentences(text) {
  const normalized = normalizeWhitespace(text);
  const sentences = normalized
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 12 && item.length <= 500 && isUsefulEvidenceQuote(item));
  if (sentences.length) return sentences;
  const chunks = [];
  for (let index = 0; index < normalized.length; index += 220) {
    const chunk = normalized.slice(index, index + 260).trim();
    if (chunk.length >= 12 && isUsefulEvidenceQuote(chunk)) chunks.push(chunk);
  }
  return chunks;
}

function cleanClaimText(text) {
  return normalizeWhitespace(String(text || "")
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*]\s*/, "")
    .replace(/^\d{1,2}\.\s*/, "")
    .replace(/^[^：:]{1,24}[：:]\s*/, ""));
}

function isUsefulClaim(text) {
  if (normalizeForMatch(text).length < 6) return false;
  if (/^(暂无|未披露|未知|待补充|无证据|不详|当前来源未找到)/.test(text)) return false;
  if (/需补充材料|人工核验|未获得可直接引用|只生成待补充/.test(text)) return false;
  if (/^(公司介绍|CEO|投资领域|内容)$/.test(text)) return false;
  return /[\u4e00-\u9fa5A-Za-z0-9]{6,}/.test(normalizeForMatch(text));
}

function isUsefulEvidenceQuote(text) {
  const value = normalizeWhitespace(text);
  if (!normalizeForMatch(value)) return false;
  if (/^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(value)) return false;
  if (/当前来源未找到|需补充材料|人工核验|未获得可直接引用|只生成待补充|仅作为待核验线索|不得当作已发布事实/.test(value)) return false;
  return true;
}

function selectClaimTokens(claim) {
  const text = normalizeForMatch(claim);
  const chineseTokens = Array.from(new Set((text.match(/[\u4e00-\u9fa5]{2,8}/g) || [])
    .flatMap((value) => value.length > 4 ? [value.slice(0, 4), value.slice(-4)] : [value])));
  const latinTokens = Array.from(new Set(text.match(/[a-z0-9][a-z0-9.-]{2,}/gi) || []));
  return [...latinTokens, ...chineseTokens]
    .map((token) => token.toLowerCase())
    .filter((token) => token.length >= 2)
    .slice(0, 12);
}

function scoreSentenceEvidence(sentence, tokens) {
  const haystack = normalizeForMatch(sentence).toLowerCase();
  return tokens.reduce((sum, token) => sum + (haystack.includes(token) ? 1 : 0), 0);
}

function buildEvidence(source, sentence, quoteMaxLength) {
  const quote = trimQuote(sentence, quoteMaxLength);
  return {
    sourceId: source.sourceId,
    sourceTitle: source.sourceTitle,
    sourcePath: source.sourcePath,
    quote
  };
}

function trimQuote(sentence, maxLength) {
  const value = normalizeWhitespace(sentence);
  if (value.length <= maxLength) return value;
  const clipped = value.slice(0, maxLength);
  const end = Math.max(clipped.lastIndexOf("。"), clipped.lastIndexOf("；"), clipped.lastIndexOf("，"), clipped.lastIndexOf("."));
  return (end > 40 ? clipped.slice(0, end + 1) : clipped).trim();
}

function dedupeClaims(claims) {
  const seen = new Set();
  return claims.filter((claim) => {
    const key = `${claim.target}:${normalizeForMatch(claim.text).slice(0, 80)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeForMatch(text) {
  return stripAnyCitations(text)
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9.%-]+/g, "")
    .trim();
}

function normalizeWhitespace(text) {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

module.exports = {
  createCitationEvidenceService,
  extractEntryClaims,
  findEvidenceForClaim,
  isUsefulEvidenceQuote,
  verifyEntryCitations: (entry, sources) => createCitationEvidenceService().verifyEntryCitations(entry, sources)
};
