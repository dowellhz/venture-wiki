"use strict";

function areJsonValuesEqual(left, right) {
  return JSON.stringify(stableJsonValue(left)) === JSON.stringify(stableJsonValue(right));
}

function stableJsonValue(value) {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value).sort().reduce((result, key) => {
    result[key] = stableJsonValue(value[key]);
    return result;
  }, {});
}

module.exports = { areJsonValuesEqual, stableJsonValue };
