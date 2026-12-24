"use strict";

function stringifyJsonb(value) {
  return JSON.stringify(sanitizeJsonbValue(value));
}

function sanitizeJsonbValue(value, seen = new WeakSet()) {
  if (typeof value === "string") return sanitizeJsonbString(value);
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return null;
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => sanitizeJsonbValue(item, seen));
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeJsonbValue(item, seen)])
    );
  } finally {
    seen.delete(value);
  }
}

function sanitizeJsonbString(value = "") {
  return String(value).replace(/\u0000/g, "");
}

module.exports = { stringifyJsonb };
