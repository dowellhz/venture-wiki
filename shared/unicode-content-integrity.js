"use strict";

const REPLACEMENT_CHARACTER = "\uFFFD";

function inspectUnicodeContent(value, { maxExcerpts = 3, excerptRadius = 36 } = {}) {
  const text = String(value || "");
  const replacementIndexes = [];
  const unpairedSurrogateIndexes = [];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (text[index] === REPLACEMENT_CHARACTER) replacementIndexes.push(index);
    if (isHighSurrogate(code)) {
      if (isLowSurrogate(text.charCodeAt(index + 1))) index += 1;
      else unpairedSurrogateIndexes.push(index);
    } else if (isLowSurrogate(code)) {
      unpairedSurrogateIndexes.push(index);
    }
  }
  const issueIndexes = [...replacementIndexes, ...unpairedSurrogateIndexes]
    .sort((left, right) => left - right);
  return {
    ok: issueIndexes.length === 0,
    replacementCharacterCount: replacementIndexes.length,
    unpairedSurrogateCount: unpairedSurrogateIndexes.length,
    excerpts: issueIndexes
      .slice(0, Math.max(0, Number(maxExcerpts) || 0))
      .map((index) => contentExcerpt(text, index, excerptRadius))
  };
}

function contentExcerpt(text, index, radius) {
  const safeRadius = Math.max(8, Number(radius) || 36);
  const start = Math.max(0, index - safeRadius);
  const end = Math.min(text.length, index + safeRadius + 1);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function isHighSurrogate(code) {
  return code >= 0xD800 && code <= 0xDBFF;
}

function isLowSurrogate(code) {
  return code >= 0xDC00 && code <= 0xDFFF;
}

module.exports = {
  inspectUnicodeContent
};
