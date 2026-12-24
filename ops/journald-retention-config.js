"use strict";

function buildJournaldRetentionPlan(options = {}) {
  const mode = normalizeMode(options.mode);
  if (mode === "off") return { mode, skipped: true, configFiles: [], serviceDropIns: [], restartUnits: [] };
  const namespace = normalizeNamespace(options.namespace || "enterprise-wiki");
  const content = buildJournalConfig(options);
  if (mode === "global") {
    return {
      mode,
      skipped: false,
      configFiles: [{ path: "/etc/systemd/journald.conf.d/enterprise-wiki-retention.conf", content }],
      serviceDropIns: [],
      restartUnits: ["systemd-journald.service"]
    };
  }
  const serviceNames = normalizeServiceNames(options.serviceNames);
  return {
    mode,
    skipped: false,
    configFiles: [{ path: `/etc/systemd/journald@${namespace}.conf.d/retention.conf`, content }],
    serviceDropIns: serviceNames.map((serviceName) => ({
      serviceName,
      path: `/etc/systemd/system/${serviceName}.d/20-log-namespace.conf`,
      content: `[Service]\nLogNamespace=${namespace}\n`
    })),
    restartUnits: [`systemd-journald@${namespace}.service`]
  };
}

function buildJournalConfig(options = {}) {
  const maxUse = normalizeSize(options.maxUse || "1G", "maxUse");
  const keepFree = normalizeSize(options.keepFree || "3G", "keepFree");
  const maxRetentionSec = normalizeDuration(options.maxRetentionSec || "14day");
  return [
    "[Journal]",
    `SystemMaxUse=${maxUse}`,
    `SystemKeepFree=${keepFree}`,
    `MaxRetentionSec=${maxRetentionSec}`,
    `Compress=${options.compress === false ? "no" : "yes"}`,
    ""
  ].join("\n");
}

function normalizeMode(value) {
  const mode = String(value || "off").trim().toLowerCase();
  if (["off", "global", "namespace"].includes(mode)) return mode;
  throw new Error(`unsupported journald retention mode: ${mode}`);
}

function normalizeNamespace(value) {
  const namespace = String(value || "").trim();
  if (!/^[A-Za-z0-9_.-]+$/.test(namespace)) throw new Error("invalid journald namespace");
  return namespace;
}

function normalizeServiceNames(values = ["enterprise-wiki.service"]) {
  const names = Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
  if (!names.length) throw new Error("at least one journald service name is required");
  for (const name of names) {
    if (!/^[A-Za-z0-9_.@:-]+\.service$/.test(name)) throw new Error(`invalid systemd service name: ${name}`);
  }
  return names;
}

function normalizeSize(value, label) {
  const size = String(value || "").trim();
  if (!/^\d+(?:\.\d+)?[KMGTPE]?$/i.test(size)) throw new Error(`invalid journald ${label}`);
  return size;
}

function normalizeDuration(value) {
  const duration = String(value || "").trim();
  if (!/^\d+(?:\.\d+)?(?:s|min|h|day|week|month|year)$/i.test(duration)) {
    throw new Error("invalid journald maxRetentionSec");
  }
  return duration;
}

module.exports = {
  buildJournalConfig,
  buildJournaldRetentionPlan,
  normalizeMode,
  normalizeServiceNames
};
