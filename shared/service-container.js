"use strict";

class ServiceContainer {
  constructor() {
    this.factories = new Map();
    this.instances = new Map();
    this.resolving = [];
  }

  register(name, factory, dependencies = []) {
    const key = normalizeServiceName(name);
    if (typeof factory !== "function") throw new Error(`Service "${key}" factory must be a function`);
    this.factories.set(key, { factory, dependencies: normalizeDependencies(dependencies) });
    this.instances.delete(key);
    return this;
  }

  registerValue(name, value) {
    const key = normalizeServiceName(name);
    this.factories.delete(key);
    this.instances.set(key, value);
    return this;
  }

  has(name) {
    const key = normalizeServiceName(name);
    return this.instances.has(key) || this.factories.has(key);
  }

  get(name) {
    const key = normalizeServiceName(name);
    if (this.instances.has(key)) return this.instances.get(key);
    const def = this.factories.get(key);
    if (!def) throw new Error(`Service "${key}" not registered`);
    if (this.resolving.includes(key)) {
      throw new Error(`Circular service dependency: ${[...this.resolving, key].join(" -> ")}`);
    }
    this.resolving.push(key);
    try {
      const deps = {};
      for (const dep of def.dependencies) deps[dep] = this.get(dep);
      const instance = def.factory(deps, this);
      this.instances.set(key, instance);
      return instance;
    } finally {
      this.resolving.pop();
    }
  }
}

function createServiceContainer() {
  return new ServiceContainer();
}

function normalizeServiceName(name) {
  const key = String(name || "").trim();
  if (!key) throw new Error("Service name is required");
  return key;
}

function normalizeDependencies(dependencies = []) {
  if (!Array.isArray(dependencies)) throw new Error("Service dependencies must be an array");
  return dependencies.map(normalizeServiceName);
}

module.exports = {
  ServiceContainer,
  createServiceContainer
};
