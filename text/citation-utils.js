const ANY_CITATION_PATTERN = /\[[SRC]\d+]/g;
const SOURCE_CITATION_PATTERN = /\[[SR]\d+]/g;
const SPACED_SOURCE_CITATION_PATTERN = /\s*\[[SR]\d+]\s*/g;
const EXACT_SOURCE_CITATION_PATTERN = /^\[[SR]\d+]$/;

function stripAnyCitations(text) {
  return String(text ?? "").replace(ANY_CITATION_PATTERN, "");
}

function stripSourceCitations(text, replacement = " ") {
  return String(text ?? "").replace(SPACED_SOURCE_CITATION_PATTERN, replacement);
}

function matchSourceCitations(text) {
  return String(text ?? "").match(SOURCE_CITATION_PATTERN) || [];
}

function normalizeSourceCitation(citation) {
  const value = String(citation ?? "");
  return EXACT_SOURCE_CITATION_PATTERN.test(value) ? value.replace(/^\[R/, "[S") : "";
}

function normalizeSourceCitations(citations) {
  return Array.from(new Set((citations || []).map(normalizeSourceCitation).filter(Boolean)));
}

function protectSourceCitations(text) {
  const citations = [];
  const protectedText = String(text ?? "").replace(SOURCE_CITATION_PATTERN, (citation) => {
    const token = `⟦EW_CITATION_${citations.length}_${citation.slice(1, -1)}⟧`;
    citations.push({ token, citation });
    return token;
  });
  return { text: protectedText, citations };
}

function restoreProtectedSourceCitations(text, citations = []) {
  return (Array.isArray(citations) ? citations : []).reduce(
    (value, item) => String(value).split(String(item?.token || "")).join(String(item?.citation || "")),
    String(text ?? "")
  );
}

function hasSameSourceCitations(original, candidate) {
  const before = matchSourceCitations(original);
  const after = matchSourceCitations(candidate);
  return before.length === after.length && before.every((citation, index) => citation === after[index]);
}

function collapseRepeatedCitations(text) {
  return String(text || "")
    .replace(/(\[[SR]\d+][ \t]*){2,}/g, (match) => {
      const citations = normalizeSourceCitations(matchSourceCitations(match));
      return citations.join(" ");
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

module.exports = {
  stripAnyCitations,
  stripSourceCitations,
  matchSourceCitations,
  normalizeSourceCitation,
  normalizeSourceCitations,
  protectSourceCitations,
  restoreProtectedSourceCitations,
  hasSameSourceCitations,
  collapseRepeatedCitations
};
