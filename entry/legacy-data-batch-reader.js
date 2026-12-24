"use strict";

async function createLegacyDataBundleReader({ store, handler, targetIds = [] } = {}) {
  if (typeof handler?.readBundle !== "function") {
    throw new TypeError("Legacy data domain handler requires readBundle");
  }
  if (typeof handler.readBundles !== "function") {
    return (targetId) => handler.readBundle(store, targetId);
  }
  const bundles = await handler.readBundles(store, targetIds);
  if (bundles == null) return (targetId) => handler.readBundle(store, targetId);
  if (!(bundles instanceof Map)) {
    throw new TypeError("Legacy data batch bundle reader must return a Map");
  }
  return async (targetId) => bundles.get(targetId) || null;
}

module.exports = { createLegacyDataBundleReader };
