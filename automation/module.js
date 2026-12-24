"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const {
  WIKI_LINT_CONTRACTS,
  createWikiLintContractRuntime
} = require("./wiki-lint-contract-service.js");

const AUTOMATION_MODULE_CAPABILITIES = Object.freeze({
  CN_RADAR_ADMIN: "automation.cn-radar-admin",
  CN_RADAR_RUNNER: "automation.cn-radar-runner",
  MAINTENANCE_SCHEDULERS: "automation.maintenance-schedulers",
  WIKI_LINT: "automation.wiki-lint",
  SERVICE: "automation.service"
});

function createAutomationModule() {
  const capability = AUTOMATION_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "automation",
    version: "1",
    optional: [
      capability.CN_RADAR_ADMIN,
      capability.CN_RADAR_RUNNER,
      capability.MAINTENANCE_SCHEDULERS,
      capability.WIKI_LINT
    ],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "automation.cn-radar.status", version: 1, role: "handles" },
      { kind: "command", name: "automation.cn-radar.configure", version: 1, role: "handles" },
      { kind: "command", name: "automation.cn-radar.action", version: 1, role: "handles" },
      { kind: "worker", name: "automation.cn-radar-pass", version: 1, role: "runs" },
      { kind: "worker", name: "automation.knowledge-maintenance-scheduler", version: 1, role: "runs" },
      { kind: "worker", name: "automation.person-duplicate-scheduler", version: 1, role: "runs" },
      { kind: "worker", name: "automation.wiki-lint-scheduler", version: 1, role: "runs" },
      ...WIKI_LINT_CONTRACTS
    ],
    create: (context) => {
      const radar = context[capability.CN_RADAR_ADMIN]
        ? assertCnRadarAdmin(context[capability.CN_RADAR_ADMIN])
        : null;
      const runner = context[capability.CN_RADAR_RUNNER]
        ? assertCnRadarRunner(context[capability.CN_RADAR_RUNNER])
        : null;
      const schedulers = context[capability.MAINTENANCE_SCHEDULERS]
        ? normalizeMaintenanceSchedulers(context[capability.MAINTENANCE_SCHEDULERS])
        : [];
      const wikiLint = createWikiLintContractRuntime({ port: context[capability.WIKI_LINT] });
      if (!radar && !runner && schedulers.length === 0 && !context[capability.WIKI_LINT]) {
        throw new Error("Automation module requires a CN radar, Wiki Lint, or maintenance scheduler port");
      }
      let startedSchedulers = [];
      const stopMaintenanceSchedulers = async () => {
        const active = [...startedSchedulers].reverse();
        startedSchedulers = [];
        for (const scheduler of active) await scheduler.service.close();
      };
      const service = Object.freeze({
        ...(radar ? {
          getCnRadarStatus: (message) => radar.getStatus(message),
          configureCnRadar: (message) => radar.saveConfig(message),
          runCnRadarAction: (message) => radar.runAction(message)
        } : {}),
        ...(runner ? {
          runCnRadarPass: (message = {}) => runner.runOnce(message.reason, message.config),
          isCnRadarRunning: () => runner.isRunning()
        } : {}),
        ...(schedulers.length ? {
          startMaintenanceSchedulers: async () => {
            if (startedSchedulers.length) return { ok: true, alreadyStarted: true };
            try {
              for (const scheduler of schedulers) {
                await scheduler.service.start();
                startedSchedulers.push(scheduler);
              }
              return { ok: true, started: startedSchedulers.map((item) => item.name) };
            } catch (error) {
              await stopMaintenanceSchedulers();
              throw error;
            }
          },
          stopMaintenanceSchedulers
        } : {})
      });
      const workers = [
        ...(runner ? [{ name: "automation.cn-radar-pass", service }] : []),
        ...schedulers.map((scheduler) => ({ name: scheduler.name, service: scheduler.service }))
      ];
      return {
        capabilities: {
          [capability.SERVICE]: Object.freeze({ ...service, ...wikiLint.service })
        },
        contractHandlers: [
          ...(radar ? [
            { kind: "query", name: "automation.cn-radar.status", version: 1, handler: service.getCnRadarStatus },
            { kind: "command", name: "automation.cn-radar.configure", version: 1, handler: service.configureCnRadar },
            { kind: "command", name: "automation.cn-radar.action", version: 1, handler: service.runCnRadarAction }
          ] : []),
          ...wikiLint.contractHandlers
        ],
        contributions: workers.length ? { workers } : {},
        dispose: schedulers.length ? stopMaintenanceSchedulers : null
      };
    }
  });
}

const MAINTENANCE_WORKER_NAMES = new Set([
  "automation.knowledge-maintenance-scheduler",
  "automation.person-duplicate-scheduler",
  "automation.wiki-lint-scheduler"
]);

function normalizeMaintenanceSchedulers(value) {
  if (!Array.isArray(value)) throw new Error("Automation maintenance schedulers must be an array");
  const names = new Set();
  return value.map((item) => {
    const name = String(item?.name || "").trim();
    if (!MAINTENANCE_WORKER_NAMES.has(name)) {
      throw new Error(`Unsupported automation maintenance scheduler: ${name || "missing"}`);
    }
    if (names.has(name)) throw new Error(`Duplicate automation maintenance scheduler: ${name}`);
    names.add(name);
    for (const method of ["start", "close"]) {
      if (typeof item?.service?.[method] !== "function") {
        throw new Error(`Automation maintenance scheduler method unavailable: ${name}.${method}`);
      }
    }
    return Object.freeze({ name, service: item.service });
  });
}

function assertCnRadarRunner(service) {
  for (const method of ["runOnce", "isRunning"]) {
    if (typeof service?.[method] !== "function") {
      throw new Error(`Automation CN radar runner method unavailable: ${method}`);
    }
  }
  return service;
}

function assertCnRadarAdmin(service) {
  for (const method of ["getStatus", "saveConfig", "runAction"]) {
    if (typeof service?.[method] !== "function") {
      throw new Error(`Automation CN radar admin method unavailable: ${method}`);
    }
  }
  return service;
}

module.exports = { AUTOMATION_MODULE_CAPABILITIES, createAutomationModule };
