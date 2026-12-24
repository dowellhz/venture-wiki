"use strict";

const API_ROUTE_PHASES = Object.freeze(["public", "pre-auth", "internal", "protected"]);

function createApiRouteContributionRegistry({ phases = API_ROUTE_PHASES } = {}) {
  const allowedPhases = new Set(phases);
  const contributions = [];
  const ids = new Set();
  let registrationIndex = 0;

  function register(contribution = {}) {
    const id = String(contribution.id || "").trim();
    const phase = String(contribution.phase || "").trim();
    if (!id) throw new Error("API route contribution requires an id");
    if (ids.has(id)) throw new Error(`API route contribution "${id}" is already registered`);
    if (!allowedPhases.has(phase)) {
      throw new Error(`API route contribution "${id}" has unsupported phase "${phase}"`);
    }
    if (typeof contribution.handle !== "function") {
      throw new Error(`API route contribution "${id}" requires a handle function`);
    }
    const order = Number(contribution.order);
    contributions.push(Object.freeze({
      id,
      phase,
      order: Number.isFinite(order) ? order : 1000,
      handle: contribution.handle,
      registrationIndex: registrationIndex++
    }));
    ids.add(id);
    return api;
  }

  function registerAll(values = []) {
    for (const contribution of flatten(values)) register(contribution);
    return api;
  }

  async function dispatch(phase, ...args) {
    const candidates = contributions
      .filter((contribution) => contribution.phase === phase)
      .sort(compareContributions);
    for (const contribution of candidates) {
      const handled = await contribution.handle(...args);
      if (handled) return handled;
    }
    return false;
  }

  function describe() {
    return contributions.slice().sort(compareContributions).map(({ handle, registrationIndex: _index, ...item }) => ({
      ...item,
      handlerName: handle.name || "anonymous"
    }));
  }

  const api = { describe, dispatch, register, registerAll };
  return api;
}

function flatten(values) {
  return (Array.isArray(values) ? values : [values])
    .flat(Infinity)
    .filter(Boolean);
}

function compareContributions(left, right) {
  return left.order - right.order || left.registrationIndex - right.registrationIndex;
}

module.exports = {
  API_ROUTE_PHASES,
  createApiRouteContributionRegistry
};
