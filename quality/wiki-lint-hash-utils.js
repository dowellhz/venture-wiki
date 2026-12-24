const crypto = require("node:crypto");

function stableHash(value) {
  return crypto.createHash("sha1").update(String(value || "")).digest("hex");
}

module.exports = {
  stableHash
};
