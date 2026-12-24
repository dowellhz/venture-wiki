"use strict";
const { createImmutableTextContentStore } = require("../content/immutable-text-content-store.js");
function createSourceContentStore(options) {
  return createImmutableTextContentStore({ ...options, objectKind: "sources" });
}
module.exports = { createSourceContentStore };
