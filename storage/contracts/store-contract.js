"use strict";

function defineStoreContract({ name, methods } = {}) {
  const contractName = String(name || "").trim();
  const contractMethods = Object.freeze((Array.isArray(methods) ? methods : [])
    .map((method) => String(method || "").trim())
    .filter(Boolean));
  if (!contractName || !contractMethods.length || new Set(contractMethods).size !== contractMethods.length) {
    throw new Error("store contract requires a name and unique methods");
  }
  function assert(store, backend = "store") {
    const missing = contractMethods.filter((method) => typeof store?.[method] !== "function");
    if (missing.length) {
      const error = new Error(`${contractName} ${backend} adapter is incomplete: ${missing.join(", ")}`);
      error.code = "STORE_CONTRACT_INCOMPLETE";
      error.contract = contractName;
      error.backend = backend;
      error.missingCapabilities = Object.freeze(missing);
      throw error;
    }
    return store;
  }
  function bind(store, backend) {
    assert(store, backend);
    return Object.freeze(Object.fromEntries(contractMethods.map((method) => [method, store[method].bind(store)])));
  }
  return Object.freeze({ name: contractName, methods: contractMethods, assert, bind });
}

module.exports = { defineStoreContract };
