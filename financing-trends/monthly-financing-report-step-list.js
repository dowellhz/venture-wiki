"use strict";

function createMonthlyFinancingReportSteps(handlers = {}) {
  const stage = (name, dependencies = []) => ({
    name,
    run: ({ artifacts }) => requireHandler(handlers[name], name)(...dependencies.map((key) => artifacts[key]))
  });
  return [
    { name: "collect", run: () => requireHandler(handlers.collect, "collect")() },
    stage("classify", ["collect"]),
    stage("digest", ["classify"]),
    stage("themes", ["classify", "digest"]),
    stage("industry-snapshot", ["classify", "themes"]),
    stage("company-context", ["industry-snapshot"]),
    stage("charts", ["classify", "company-context"]),
    stage("research", ["charts"]),
    stage("audit", ["charts", "research"]),
    stage("evidence", ["charts", "audit"]),
    stage("render", ["evidence"]),
    stage("persist", ["charts", "render"]),
    stage("publish", ["charts", "render"])
  ];
}

function requireHandler(handler, name) {
  if (typeof handler !== "function") throw new TypeError(`monthly financing stage ${name} handler required`);
  return handler;
}

module.exports = { createMonthlyFinancingReportSteps };
