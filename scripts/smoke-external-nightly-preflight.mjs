#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const REQUIRED_KEYS = Object.freeze([
  "WIKI_SMOKE_URL",
  "WIKI_SMOKE_USERNAME",
  "WIKI_SMOKE_PASSWORD",
  "WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN"
]);

export function inspectExternalNightlyConfig(env = {}) {
  const missing = REQUIRED_KEYS.filter((key) => !String(env[key] || "").trim());
  let urlError = "";
  try {
    const url = new URL(String(env.WIKI_SMOKE_URL || ""));
    if (url.protocol !== "https:") urlError = "WIKI_SMOKE_URL must use https";
  } catch {
    urlError = "WIKI_SMOKE_URL must be a valid URL";
  }
  return {
    ok: missing.length === 0 && !urlError,
    missing,
    error: urlError,
    configured: Object.fromEntries(REQUIRED_KEYS.map((key) => [key, !missing.includes(key)]))
  };
}

function main() {
  const result = inspectExternalNightlyConfig(process.env);
  writeJson(result);
  if (!result.ok) {
    writeStderr([result.error, result.missing.length ? `missing secrets: ${result.missing.join(", ")}` : ""].filter(Boolean).join("; "));
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
