"use strict";

function normalizeCompanyFieldGroupResult(parsed, group = {}) {
  const fields = Array.isArray(group.fields) ? group.fields : [];
  const normalized = {};
  for (const field of fields) {
    normalized[field.name] = normalizeFieldValue(resolveFieldValue(parsed, field, fields));
  }
  return normalized;
}

function resolveFieldValue(parsed, field, fields) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  if (Object.prototype.hasOwnProperty.call(parsed, field.name)) return parsed[field.name];
  if (fields.length === 1 && hasDirectFieldShape(parsed)) return parsed;
  if (fields.length === 1 && Object.keys(parsed).length) {
    throw new Error(`字段组「${field.name}」返回结构缺少同名顶层键`);
  }
  return undefined;
}

function hasDirectFieldShape(value = {}) {
  return ["text", "content", "formatted", "formattedSections", "semanticValidation", "validation"]
    .some((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function normalizeFieldValue(value) {
  if (typeof value === "string") return { text: value };
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return {
      text: value.text || value.content || "",
      formatted: value.formatted,
      formattedSections: value.formattedSections,
      evidenceQuotes: value.evidenceQuotes || value.evidenceQuote || [],
      semanticValidation: value.semanticValidation || value.validation
    };
  }
  return { text: "" };
}

module.exports = { normalizeCompanyFieldGroupResult };
