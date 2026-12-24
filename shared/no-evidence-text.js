"use strict";

const NO_EVIDENCE_TEXT = "当前来源未找到相关可确认信息，需补充材料或人工核验。";
const MISSING_INFO_RE = /当前来源未找到(?:与「[^」]+」相关的)?(?:相关)?可确认信息|需补充材料|需人工核验|未披露|暂无|不详|待人工确认/;
const PLACEHOLDER_ONLY_RE = /^(?:当前来源未找到(?:与「[^」]+」相关的)?(?:相关)?可确认信息，?需补充材料或人工核验。?|暂无(?:披露|资料|相关信息)。?|未披露。?|待人工确认。?|无具体(?:财务|经营|融资)?指标?披露。?)$/;

function isMissingInfoText(value = "") {
  return MISSING_INFO_RE.test(String(value || "").trim());
}

function isPlaceholderOnlyText(value = "") {
  return PLACEHOLDER_ONLY_RE.test(normalizeText(value));
}

function stripMissingInfoText(value = "") {
  const original = normalizeText(value);
  if (isPlaceholderOnlyText(original)) return "";
  const stripped = original
    .replace(/当前来源未找到相关可确认信息，需补充材料或人工核验。[。.\s]*/g, " ")
    .replace(/当前来源未找到与「[^」]+」相关的可确认信息，?需补充材料或人工核验。[。.\s]*/g, " ")
    .replace(/当前来源未找到与「[^」]+」相关的可确认信息[，,。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息[，,。.\s]*/g, " ")
    .replace(/暂无(?:披露|资料|相关信息)。?/g, " ")
    .replace(/未披露(?:[。.]|$)/g, " ")
    .replace(/不详。?/g, " ")
    .replace(/待人工确认。?/g, " ")
    .replace(/无具体(?:财务|经营|融资)?指标?披露。?/g, " ")
    .replace(/需补充材料或人工核验[。.\s]*/g, " ")
    .replace(/需人工核验[。.\s]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (isPlaceholderOnlyText(stripped)) return "";
  return /^[\w\u4e00-\u9fa5（）()「」《》\s]{1,30}[：:]\s*$/.test(stripped) ? "" : stripped;
}

function normalizeText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  MISSING_INFO_RE,
  NO_EVIDENCE_TEXT,
  isMissingInfoText,
  isPlaceholderOnlyText,
  stripMissingInfoText
};
