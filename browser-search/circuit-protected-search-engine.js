"use strict";

class CircuitProtectedSearchEngine {
  constructor({ engine, circuitBreaker, executionPolicy = null } = {}) {
    if (!engine?.name || !engine?.search) throw new TypeError("engine is required");
    if (!circuitBreaker?.execute) throw new TypeError("circuitBreaker is required");
    this.engine = engine;
    this.circuitBreaker = circuitBreaker;
    this.executionPolicy = executionPolicy;
    this.name = engine.name;
    this.capabilities = engine.capabilities;
    this.supportedCategories = engine.supportedCategories;
  }

  search(input) {
    const operation = () => this.circuitBreaker.execute(() => this.engine.search(input));
    return this.executionPolicy?.execute ? this.executionPolicy.execute(operation, { signal: input?.signal }) : operation();
  }

  probe(input) {
    const operation = () => this.circuitBreaker.probe(() => this.engine.search(input));
    return this.executionPolicy?.execute ? this.executionPolicy.execute(operation, { signal: input?.signal }) : operation();
  }

  updateConfig(config = {}) {
    const effective = { ...config, ...(config.engineConfig?.[this.name] || {}) };
    this.executionPolicy?.updateConfig?.(effective);
    return this.engine.updateConfig?.(effective);
  }

  status() {
    return {
      capabilities: this.capabilities || null,
      health: this.circuitBreaker.status(),
      execution: this.executionPolicy?.status?.() || null
    };
  }
}

function createCircuitProtectedSearchEngine(options = {}) {
  return new CircuitProtectedSearchEngine(options);
}

module.exports = { CircuitProtectedSearchEngine, createCircuitProtectedSearchEngine };
