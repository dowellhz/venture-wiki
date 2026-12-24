"use strict";

const SOURCE_LOCATOR_SCHEMA_VERSION = 1;
const SOURCE_LOCATOR_TYPES = Object.freeze([
  "pdf-page",
  "document-section",
  "line-range",
  "web-fragment",
  "text-quote"
]);

function normalizeSourceLocator(input = {}) {
  const locator = isObject(input.locator) ? input.locator : {};
  const pageNumber = positiveInteger(input.pageNumber ?? locator.pageNumber ?? locator.page);
  const sectionTitle = text(input.sectionTitle ?? locator.sectionTitle ?? locator.heading);
  const sectionNumber = text(input.sectionNumber ?? locator.sectionNumber);
  const quote = text(input.quote ?? locator.quote ?? locator.highlightText);
  const url = text(input.url ?? locator.url);
  const fragment = text(input.fragment ?? locator.fragment);
  const lineStart = positiveInteger(input.lineStart ?? locator.lineStart);
  const requestedLineEnd = positiveInteger(input.lineEnd ?? locator.lineEnd);
  const lineEnd = lineStart ? Math.max(lineStart, requestedLineEnd || lineStart) : null;
  const type = normalizeLocatorType(input.type ?? locator.type, {
    pageNumber,
    sectionTitle,
    sectionNumber,
    quote,
    url,
    fragment,
    lineStart
  });

  if (!type) return null;
  return compact({
    schemaVersion: SOURCE_LOCATOR_SCHEMA_VERSION,
    type,
    pageNumber,
    sectionTitle,
    sectionNumber,
    quote,
    url,
    fragment,
    lineStart,
    lineEnd
  });
}

function normalizeLocatorType(value, fields = {}) {
  const requested = text(value).toLowerCase();
  if (SOURCE_LOCATOR_TYPES.includes(requested) && hasLocatorCoordinates(requested, fields)) return requested;
  if (fields.pageNumber) return "pdf-page";
  if (fields.sectionTitle || fields.sectionNumber) return "document-section";
  if (fields.lineStart) return "line-range";
  if (fields.url && fields.fragment) return "web-fragment";
  if (fields.quote) return "text-quote";
  return "";
}

function hasLocatorCoordinates(type, fields = {}) {
  if (type === "pdf-page") return Boolean(fields.pageNumber);
  if (type === "document-section") return Boolean(fields.sectionTitle || fields.sectionNumber);
  if (type === "line-range") return Boolean(fields.lineStart);
  if (type === "web-fragment") return Boolean(fields.url && fields.fragment);
  if (type === "text-quote") return Boolean(fields.quote);
  return false;
}

function compact(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => (
    item !== null && item !== undefined && item !== ""
  )));
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function text(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  SOURCE_LOCATOR_SCHEMA_VERSION,
  SOURCE_LOCATOR_TYPES,
  normalizeSourceLocator
};
