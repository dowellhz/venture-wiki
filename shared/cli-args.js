"use strict";

function parseFlagArgs(argv = []) {
  const result = {};
  for (const arg of argv) {
    if (!String(arg || "").startsWith("--")) continue;
    const body = String(arg).slice(2);
    const index = body.indexOf("=");
    if (index === -1) {
      result[toCamel(body)] = true;
      result[body] = true;
    } else {
      const key = body.slice(0, index);
      const value = body.slice(index + 1);
      result[toCamel(key)] = value;
      result[key] = value;
    }
  }
  return result;
}

function toCamel(value = "") {
  return String(value).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
}

module.exports = {
  parseFlagArgs
};
