const { MISSING_VALUE_RE } = require("./company-intro-schema-definition.js");

function cleanValue(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || text === "[object Object]" || MISSING_VALUE_RE.test(text)) return "";
  const withoutMissing = stripMissingValuePhrases(text);
  return MISSING_VALUE_RE.test(withoutMissing) ? "" : withoutMissing;
}

function textSimilarity(left, right) {
  const a = normalizeComparableText(left);
  const b = normalizeComparableText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  if (longer.includes(shorter) && shorter.length >= Math.min(80, longer.length * 0.65)) return 0.95;
  const aTokens = comparableTokens(a);
  const bTokens = new Set(comparableTokens(b));
  if (!aTokens.length || !bTokens.size) return 0;
  const overlap = aTokens.filter((token) => bTokens.has(token)).length;
  return overlap / Math.max(aTokens.length, bTokens.size);
}

function normalizeComparableText(value) {
  return String(value || "")
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, "")
    .toLowerCase()
    .trim();
}

function comparableTokens(value) {
  const text = normalizeComparableText(value);
  if (!text) return [];
  const tokens = new Set();
  for (let index = 0; index <= text.length - 3; index += 1) {
    tokens.add(text.slice(index, index + 3));
  }
  return Array.from(tokens);
}

function stripMissingValuePhrases(value) {
  return String(value || "")
    .replace(/当前来源未找到与「[^」]+」相关的可确认信息[，,。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息，需补充材料或人工核验。[。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息[。.\s]*/g, " ")
    .replace(/需补充材料或人工核验[。.\s]*/g, " ")
    .replace(/需人工核验[。.\s]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function objectToContent(value) {
  if (value == null) return "";
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(objectToContent).map(cleanValue).filter(Boolean).join("；");
  return Object.entries(value)
    .filter(([key]) => !["content", "text", "rows", "rounds"].includes(key))
    .map(([key, fieldValue]) => {
      const text = cleanValue(objectToContent(fieldValue));
      return text ? `${key}：${text}` : "";
    })
    .filter(Boolean)
    .join("；");
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tableCell(value) {
  return cleanValue(value || "").replace(/\|/g, "／") || "-";
}

module.exports = {
  cleanValue,
  textSimilarity,
  normalizeComparableText,
  comparableTokens,
  stripMissingValuePhrases,
  objectToContent,
  escapeRegExp,
  tableCell
};
