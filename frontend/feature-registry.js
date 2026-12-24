(function initWikiFeatureRegistry(global) {
  function create({ features = [] } = {}) {
    const definitions = new Map();
    const instances = new Map();

    function register(definition = {}) {
      const feature = normalizeFeature(definition);
      if (definitions.has(feature.id)) {
        throw new Error(`Frontend feature "${feature.id}" is already registered`);
      }
      definitions.set(feature.id, feature);
      return api;
    }

    function resolve(id, deps = {}) {
      const key = String(id || "").trim();
      const feature = definitions.get(key);
      if (!feature) throw new Error(`Frontend feature "${key}" is not registered`);
      if (feature.singleton && instances.has(key)) return instances.get(key);
      const instance = feature.create(deps);
      if (feature.singleton) instances.set(key, instance);
      return instance;
    }

    async function activate(id, deps = {}) {
      const key = String(id || "").trim();
      const feature = definitions.get(key);
      if (!feature) throw new Error(`Frontend feature "${key}" is not registered`);
      await feature.preload?.(deps);
      const instance = resolve(key, deps);
      if (feature.mount) await feature.mount(instance, deps);
      else await instance?.mount?.(deps);
      instances.set(key, instance);
      return instance;
    }

    async function deactivate(id, deps = {}) {
      const key = String(id || "").trim();
      const feature = definitions.get(key);
      const instance = instances.get(key);
      if (!feature || !instance) return false;
      if (feature.unmount) await feature.unmount(instance, deps);
      else await instance?.unmount?.(deps);
      instances.delete(key);
      return true;
    }

    function matchRoute(pathname) {
      const target = String(pathname || "");
      for (const feature of definitions.values()) {
        const route = feature.routes.find((candidate) => matchPath(candidate.path, target));
        if (route) return { featureId: feature.id, route };
      }
      return null;
    }

    function listNavigation() {
      return Array.from(definitions.values())
        .flatMap((feature) => feature.navigation.map((item) => ({ ...item, featureId: feature.id })))
        .sort((left, right) => left.order - right.order || left.label.localeCompare(right.label));
    }

    function describe() {
      return Array.from(definitions.values()).map((feature) => ({
        id: feature.id,
        version: feature.version,
        routes: feature.routes.map((route) => ({ ...route })),
        navigation: feature.navigation.map((item) => ({ ...item })),
        status: instances.has(feature.id) ? "resolved" : "registered"
      }));
    }

    const api = { activate, deactivate, describe, listNavigation, matchRoute, register, resolve };
    for (const feature of features) register(feature);
    return api;
  }

  function normalizeFeature(definition) {
    const id = String(definition.id || "").trim();
    const version = String(definition.version || "").trim();
    if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(id)) {
      throw new Error("Frontend feature id must use a stable lowercase identifier");
    }
    if (!version) throw new Error(`Frontend feature "${id}" requires a version`);
    if (typeof definition.create !== "function") {
      throw new Error(`Frontend feature "${id}" requires a create function`);
    }
    return Object.freeze({
      id,
      version,
      singleton: definition.singleton !== false,
      create: definition.create,
      preload: optionalFunction(definition.preload, id, "preload"),
      mount: optionalFunction(definition.mount, id, "mount"),
      unmount: optionalFunction(definition.unmount, id, "unmount"),
      routes: Object.freeze(normalizeItems(definition.routes, "path")),
      navigation: Object.freeze(normalizeItems(definition.navigation, "label").map((item) => ({
        ...item,
        order: Number.isFinite(Number(item.order)) ? Number(item.order) : 1000
      })))
    });
  }

  function normalizeItems(values, requiredKey) {
    if (values === undefined) return [];
    if (!Array.isArray(values)) throw new Error(`Frontend feature ${requiredKey} entries must be an array`);
    return values.map((item) => {
      if (!item || typeof item !== "object" || !String(item[requiredKey] || "").trim()) {
        throw new Error(`Frontend feature ${requiredKey} entry is invalid`);
      }
      return Object.freeze({ ...item, [requiredKey]: String(item[requiredKey]).trim() });
    });
  }

  function matchPath(pattern, pathname) {
    if (pattern instanceof RegExp) return pattern.test(pathname);
    const value = String(pattern || "");
    return value.endsWith("*") ? pathname.startsWith(value.slice(0, -1)) : pathname === value;
  }

  function optionalFunction(value, id, name) {
    if (value === undefined || value === null) return null;
    if (typeof value !== "function") throw new Error(`Frontend feature "${id}" ${name} must be a function`);
    return value;
  }

  const defaultRegistry = create();
  const api = {
    activate: (...args) => defaultRegistry.activate(...args),
    create,
    deactivate: (...args) => defaultRegistry.deactivate(...args),
    describe: (...args) => defaultRegistry.describe(...args),
    listNavigation: (...args) => defaultRegistry.listNavigation(...args),
    matchRoute: (...args) => defaultRegistry.matchRoute(...args),
    register: (...args) => defaultRegistry.register(...args),
    resolve: (...args) => defaultRegistry.resolve(...args)
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiFeatureRegistry = api;
})(typeof window !== "undefined" ? window : globalThis);
