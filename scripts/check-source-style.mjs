import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { spawnSync } from "node:child_process";

import cliOutput from "../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

const CHECKED_EXTENSIONS = new Set([".cjs", ".css", ".html", ".js", ".json", ".mjs", ".sh"]);
const SKIP_PREFIXES = ["data/", "node_modules/", "output/", "tmp/", "vendor/"];
const SKIP_FILES = new Set(["package-lock.json"]);
const DIRECT_CONSOLE_PATTERN = /\bconsole\.(log|warn|error)\b/;

const tracked = spawnSync("git", ["ls-files", "-z"], {
  cwd: process.cwd(),
  encoding: "utf8"
});

if (tracked.status !== 0) {
  writeStderr("Unable to list tracked files for lint.");
  process.exit(tracked.status || 1);
}

const files = tracked.stdout
  .split("\0")
  .filter(Boolean)
  .filter((file) => !SKIP_FILES.has(file))
  .filter((file) => !SKIP_PREFIXES.some((prefix) => file.startsWith(prefix)))
  .filter((file) => CHECKED_EXTENSIONS.has(extname(file)) || file.startsWith(".husky/"));

const failures = [];

for (const file of files) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const lines = text.split(/\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/\r$/, "");
    if (/[ \t]$/.test(line)) {
      failures.push(`${file}:${index + 1}: trailing whitespace`);
    }
    if (/^(<<<<<<<|=======|>>>>>>>)($| )/.test(line)) {
      failures.push(`${file}:${index + 1}: merge conflict marker`);
    }
    if (DIRECT_CONSOLE_PATTERN.test(line)) {
      failures.push(`${file}:${index + 1}: use shared logger or cli-output instead of direct console`);
    }
  }
  if (/\r\n/.test(text)) {
    failures.push(`${file}: CRLF line endings`);
  }
}

if (failures.length) {
  writeStderr(failures.join("\n"));
  process.exit(1);
}

writeStdout(`Linted ${files.length} tracked source files.`);
