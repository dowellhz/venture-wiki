#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";
import { loadEnvFile } from "../shared/runtime-config.js";
import { runFinancingTrendReport } from "./financing-trend-report.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
if (!argv.some((value) => String(value).startsWith("--variant"))) argv.push("--variant=cn");
await loadEnvFile(path.join(rootDir, ".env")).catch(() => {});
await runFinancingTrendReport({ argv, rootDir }).catch((error) => {
  cliOutput.writeStderr(error?.message || String(error));
  process.exitCode = 1;
});
