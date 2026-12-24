"use strict";

function createApplicationContractRouter({ describeContracts } = {}) {
  if (typeof describeContracts !== "function") throw new Error("describeContracts is required");
  const handlers = new Map();

  function bindModule(moduleName, bindings = []) {
    if (!Array.isArray(bindings)) throw new Error(`${moduleName}.contractHandlers must be an array`);
    const declarations = describeContracts();
    for (const binding of bindings) {
      const identity = normalizeHandlerIdentity(binding);
      const declared = declarations.some((contract) => (
        contract.module === moduleName
        && contract.kind === identity.kind
        && contract.name === identity.name
        && contract.version === identity.version
        && contract.role === "handles"
      ));
      if (!declared) {
        throw new Error(
          `Application module "${moduleName}" bound undeclared handler "${handlerKey(identity)}"`
        );
      }
      const key = handlerKey(identity);
      if (handlers.has(key)) throw new Error(`Contract handler "${key}" is already bound`);
      handlers.set(key, { module: moduleName, handle: normalizeHandler(binding.handler, key) });
    }
  }

  async function execute({ kind, name, version, message, context } = {}) {
    const identity = normalizeHandlerIdentity({ kind, name, version, handler: () => {} });
    const key = handlerKey(identity);
    const binding = handlers.get(key);
    if (!binding) throw new Error(`No contract handler is bound for "${key}"`);
    return binding.handle(message, context);
  }

  function describe() {
    return [...handlers.entries()]
      .map(([contract, binding]) => ({ contract, module: binding.module }))
      .sort((left, right) => left.contract.localeCompare(right.contract));
  }

  function clear() {
    handlers.clear();
  }

  return Object.freeze({ bindModule, clear, describe, execute });
}

function normalizeHandlerIdentity(binding = {}) {
  const kind = String(binding.kind || "").trim();
  if (!new Set(["command", "query"]).has(kind)) {
    throw new Error("Contract handlers only support command or query kinds");
  }
  const name = String(binding.name || "").trim();
  if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(name)) {
    throw new Error("Contract handler name must use a stable lowercase identifier");
  }
  const version = Number(binding.version);
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error("Contract handler version must be a positive integer");
  }
  return { kind, name, version };
}

function normalizeHandler(handler, key) {
  if (typeof handler === "function") return handler;
  if (typeof handler?.handle === "function") return handler.handle.bind(handler);
  throw new Error(`Contract handler "${key}" must be a function or implement handle`);
}

function handlerKey({ kind, name, version }) {
  return `${kind}:${name}:v${version}`;
}

module.exports = { createApplicationContractRouter, handlerKey };
