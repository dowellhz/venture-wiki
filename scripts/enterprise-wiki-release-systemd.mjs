#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { readCliArgs } from "./systemd-helpers.mjs";

const require = createRequire(import.meta.url);
const {
  createProductionRuntimeUnitCatalog,
  describeProductionRuntimeUnit
} = require("../core/production-runtime-units.js");
const DEFAULT_SERVICE_NAME = "enterprise-wiki.service";

export function buildEnterpriseWikiReleaseOverride({ projectDir, commit, ref } = {}) {
  const rawProjectDir = String(projectDir || "").trim();
  const normalizedProjectDir = path.resolve(rawProjectDir || ".");
  if (!rawProjectDir || !path.isAbsolute(rawProjectDir) || normalizedProjectDir === path.parse(normalizedProjectDir).root) {
    throw new Error("project-dir must be a non-root absolute path");
  }
  const release = normalizeReleaseIdentity({ commit, ref });
  const catalog = createProductionRuntimeUnitCatalog();
  if (catalog.ownerOfEntrypoint("server.mjs") !== "wiki-api") {
    throw new Error("production runtime catalog must assign server.mjs to wiki-api");
  }
  const wikiApi = describeProductionRuntimeUnit("wiki-api");
  return [
    "[Service]",
    `Environment=ENTERPRISE_WIKI_RUNTIME_UNIT=${wikiApi.name}`,
    `Environment=ENTERPRISE_WIKI_RUNTIME_CONTRACT_VERSION=${wikiApi.contractVersion}`,
    `Environment=ENTERPRISE_WIKI_RUNTIME_CAPABILITY_VERSION=${wikiApi.capabilityVersion}`,
    `Environment=ENTERPRISE_WIKI_DEPLOY_COMMIT=${release.commit}`,
    `Environment=ENTERPRISE_WIKI_DEPLOY_REF=${release.ref}`,
    "WorkingDirectory=",
    `WorkingDirectory=${escapeSystemdValue(normalizedProjectDir)}`,
    "ExecStart=",
    `ExecStart=/usr/bin/env bash ${escapeSystemdValue(path.join(normalizedProjectDir, "start.sh"))}`,
    ""
  ].join("\n");
}

export function installEnterpriseWikiReleaseOverride({
  projectDir,
  commit,
  ref,
  serviceName = DEFAULT_SERVICE_NAME,
  runCommand = execFileSync,
  fileSystem = fs
} = {}) {
  assertServiceName(serviceName);
  const override = buildEnterpriseWikiReleaseOverride({ projectDir, commit, ref });
  const temporaryDir = fileSystem.mkdtempSync(path.join(os.tmpdir(), "enterprise-wiki-release-systemd-"));
  const overridePath = path.join(temporaryDir, "20-atomic-release.conf");
  const targetDirectory = `/etc/systemd/system/${serviceName}.d`;
  try {
    fileSystem.writeFileSync(overridePath, override, "utf8");
    runCommand("sudo", ["mkdir", "-p", targetDirectory], { stdio: "inherit" });
    runCommand("sudo", ["cp", overridePath, path.join(targetDirectory, "20-atomic-release.conf")], {
      stdio: "inherit"
    });
    runCommand("sudo", ["systemctl", "daemon-reload"], { stdio: "inherit" });
    return { ok: true, serviceName, projectDir: path.resolve(projectDir), override };
  } finally {
    fileSystem.rmSync(temporaryDir, { recursive: true, force: true });
  }
}

function assertServiceName(value) {
  if (!/^[A-Za-z0-9_.@:-]+\.service$/.test(String(value || ""))) {
    throw new Error(`invalid systemd service name: ${value}`);
  }
}

function normalizeReleaseIdentity({ commit, ref } = {}) {
  const normalizedCommit = String(commit || "").trim();
  const normalizedRef = String(ref || "").trim();
  if (!/^[0-9a-f]{40}$/i.test(normalizedCommit)) {
    throw new Error("commit must be a full Git commit");
  }
  if (normalizedRef !== "main") throw new Error("ref must be main");
  return Object.freeze({ commit: normalizedCommit, ref: normalizedRef });
}

function escapeSystemdValue(value) {
  const text = String(value || "");
  if (/\r|\n/.test(text)) throw new Error("systemd value must be single-line");
  return text.replace(/([\\" ])/g, "\\$1");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = readCliArgs(process.argv.slice(2));
  const result = installEnterpriseWikiReleaseOverride({
    projectDir: args["project-dir"],
    commit: args.commit,
    ref: args.ref,
    serviceName: args.service || DEFAULT_SERVICE_NAME
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
