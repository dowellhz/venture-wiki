"use strict";

const { createHash } = require("node:crypto");

function parseModelJsonObject(content, { errorMessage = "Model response is not JSON" } = {}) {
  const source = String(content || "");
  const trimmed = source.trim()
    .replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw modelJsonError(errorMessage, source, "missing_json_object");
  }
  const candidate = trimmed.slice(start, end + 1);
  try {
    return requireJsonObject(JSON.parse(candidate), errorMessage, source);
  } catch (error) {
    const repaired = escapeRawControlCharactersInStrings(candidate);
    if (repaired !== candidate) {
      try {
        return requireJsonObject(JSON.parse(repaired), errorMessage, source);
      } catch (repairError) {
        throw modelJsonError(errorMessage, source, "malformed_json", repairError, true);
      }
    }
    if (!(error instanceof SyntaxError)) throw error;
    throw modelJsonError(errorMessage, source, "malformed_json", error, false);
  }
}

const parseJsonObject = (content) => parseModelJsonObject(content, { errorMessage: "DeepSeek response is not JSON" });

function requireJsonObject(value, errorMessage, source) {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw modelJsonError(errorMessage, source, "non_object_json");
  }
  return value;
}

function escapeRawControlCharactersInStrings(value) {
  let result = "";
  let inString = false;
  let escaped = false;
  for (const character of String(value || "")) {
    if (!inString) {
      result += character;
      if (character === "\"") inString = true;
      continue;
    }
    if (escaped) {
      result += character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      result += character;
      escaped = true;
      continue;
    }
    if (character === "\"") {
      result += character;
      inString = false;
      continue;
    }
    const code = character.charCodeAt(0);
    if (code < 0x20) {
      result += controlCharacterEscape(character, code);
      continue;
    }
    result += character;
  }
  return result;
}

function controlCharacterEscape(character, code) {
  if (character === "\n") return "\\n";
  if (character === "\r") return "\\r";
  if (character === "\t") return "\\t";
  if (character === "\b") return "\\b";
  if (character === "\f") return "\\f";
  return `\\u${code.toString(16).padStart(4, "0")}`;
}

function modelJsonError(message, content, issueType, cause = null, repairAttempted = false) {
  const error = issueType === "malformed_json" ? new SyntaxError(message) : new Error(message);
  const source = String(content || "");
  error.code = "MODEL_JSON_PARSE_FAILED";
  error.issueType = issueType;
  error.responseChars = source.length;
  error.responseHash = createHash("sha256").update(source).digest("hex");
  error.responsePreview = source.replace(/[\u0000-\u001f\u007f]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 360);
  error.repairAttempted = repairAttempted;
  if (cause) error.cause = cause;
  return error;
}

module.exports = {
  escapeRawControlCharactersInStrings,
  parseModelJsonObject,
  parseJsonObject
};
