"use strict";

const {
  isApplicationModule,
  normalizeCapabilityList
} = require("./application-module.js");
const {
  createApplicationContractRegistry
} = require("./contracts/application-contract-registry.js");
const {
  createApplicationContractRouter
} = require("./contracts/application-contract-router.js");

function createApplicationModuleCatalog({ capabilities: baseCapabilities = {} } = {}) {
  if (!baseCapabilities || typeof baseCapabilities !== "object" || Array.isArray(baseCapabilities)) {
    throw new Error("Application module capabilities must be an object");
  }
  normalizeCapabilityList(Object.keys(baseCapabilities), "composition root capabilities");
  for (const [name, value] of Object.entries(baseCapabilities)) {
    if (value === undefined) throw new Error(`Composition root capability "${name}" is undefined`);
  }
  const definitions = new Map();
  const providers = new Map();
  const capabilities = new Map(Object.entries(baseCapabilities));
  const baseCapabilityNames = new Set(capabilities.keys());
  const instances = new Map();
  const startOrder = [];
  const contractRegistry = createApplicationContractRegistry();
  const contractRouter = createApplicationContractRouter({
    describeContracts: contractRegistry.describe
  });

  function register(definition) {
    if (!isApplicationModule(definition)) throw new Error("Invalid application module definition");
    if (definitions.has(definition.name)) {
      throw new Error(`Application module "${definition.name}" is already registered`);
    }
    for (const capability of definition.provides) {
      if (baseCapabilityNames.has(capability)) {
        throw new Error(`Capability "${capability}" is already provided by the composition root`);
      }
      const currentProvider = providers.get(capability);
      if (currentProvider) {
        throw new Error(`Capability "${capability}" is already provided by module "${currentProvider}"`);
      }
    }
    contractRegistry.registerModule(definition.name, definition.contracts);
    definitions.set(definition.name, definition);
    for (const capability of definition.provides) providers.set(capability, definition.name);
    return api;
  }

  async function start() {
    for (const name of definitions.keys()) await resolveModule(name, []);
    return api;
  }

  async function resolveModule(name, stack) {
    if (instances.has(name)) return instances.get(name);
    if (stack.includes(name)) {
      throw new Error(`Application module dependency cycle: ${[...stack, name].join(" -> ")}`);
    }
    const definition = definitions.get(name);
    if (!definition) throw new Error(`Application module "${name}" is not registered`);
    const nextStack = [...stack, name];
    const contextValues = {};
    for (const capability of definition.requires) {
      contextValues[capability] = await resolveCapability(capability, definition.name, nextStack, true);
    }
    for (const capability of definition.optional) {
      const value = await resolveCapability(capability, definition.name, nextStack, false);
      if (value !== undefined) contextValues[capability] = value;
    }
    const context = createCapabilityContext(definition, contextValues);
    const created = await definition.create(context);
    const instance = normalizeModuleInstance(definition, created);
    contractRouter.bindModule(name, instance.contractHandlers);
    for (const [capability, value] of Object.entries(instance.capabilities)) {
      capabilities.set(capability, value);
    }
    instances.set(name, instance);
    startOrder.push(name);
    return instance;
  }

  async function resolveCapability(capability, consumer, stack, required) {
    if (capabilities.has(capability)) return capabilities.get(capability);
    const provider = providers.get(capability);
    if (!provider) {
      if (!required) return undefined;
      throw new Error(`Application module "${consumer}" requires missing capability "${capability}"`);
    }
    if (!required && stack.includes(provider)) return undefined;
    await resolveModule(provider, stack);
    if (capabilities.has(capability)) return capabilities.get(capability);
    if (!required) return undefined;
    throw new Error(`Application module "${provider}" did not provide capability "${capability}"`);
  }

  function getCapability(name) {
    const key = String(name || "").trim();
    if (!capabilities.has(key)) throw new Error(`Capability "${key}" is not available`);
    return capabilities.get(key);
  }

  function listContributions(kind) {
    const key = String(kind || "").trim();
    const contributions = [];
    for (const moduleName of startOrder) {
      const value = instances.get(moduleName)?.contributions?.[key];
      if (value === undefined || value === null) continue;
      for (const item of Array.isArray(value) ? value : [value]) {
        contributions.push({ module: moduleName, value: item });
      }
    }
    return contributions;
  }

  function describe() {
    return Array.from(definitions.values()).map((definition) => ({
      name: definition.name,
      version: definition.version,
      requires: [...definition.requires],
      optional: [...definition.optional],
      provides: [...definition.provides],
      contracts: definition.contracts.map((contract) => ({ ...contract })),
      status: instances.has(definition.name) ? "started" : "registered"
    }));
  }

  function executeContract(request) {
    return contractRouter.execute(request);
  }

  async function dispose() {
    const errors = [];
    for (const name of [...startOrder].reverse()) {
      try {
        await instances.get(name)?.dispose?.();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const capability of providers.keys()) capabilities.delete(capability);
    instances.clear();
    startOrder.length = 0;
    contractRouter.clear();
    if (errors.length) throw new AggregateError(errors, "Application module disposal failed");
  }

  const api = {
    describe,
    describeContracts: contractRegistry.describe,
    describeContractHandlers: contractRouter.describe,
    dispose,
    executeContract,
    getCapability,
    listContributions,
    register,
    start
  };
  return api;
}

function normalizeModuleInstance(definition, created) {
  const value = created && typeof created === "object" ? created : {};
  const provided = value.capabilities && typeof value.capabilities === "object"
    ? value.capabilities
    : {};
  const actualNames = Object.keys(provided);
  const missing = definition.provides.filter((name) => !Object.prototype.hasOwnProperty.call(provided, name));
  const undeclared = actualNames.filter((name) => !definition.provides.includes(name));
  if (missing.length) {
    throw new Error(`Application module "${definition.name}" did not provide: ${missing.join(", ")}`);
  }
  if (undeclared.length) {
    throw new Error(`Application module "${definition.name}" returned undeclared capabilities: ${undeclared.join(", ")}`);
  }
  return {
    capabilities: Object.freeze({ ...provided }),
    contractHandlers: Array.isArray(value.contractHandlers)
      ? Object.freeze([...value.contractHandlers])
      : Object.freeze([]),
    contributions: value.contributions && typeof value.contributions === "object"
      ? Object.freeze({ ...value.contributions })
      : Object.freeze({}),
    dispose: typeof value.dispose === "function" ? value.dispose : null
  };
}

function createCapabilityContext(definition, values) {
  const allowed = new Set([...definition.requires, ...definition.optional]);
  const target = Object.freeze({ ...values });
  return new Proxy(target, {
    get(object, property, receiver) {
      if (typeof property === "symbol" || property === "then" || allowed.has(property)) {
        return Reflect.get(object, property, receiver);
      }
      throw new Error(`Application module "${definition.name}" accessed undeclared capability "${String(property)}"`);
    },
    has(_object, property) {
      return allowed.has(property) && Object.prototype.hasOwnProperty.call(target, property);
    }
  });
}

module.exports = { createApplicationModuleCatalog };
