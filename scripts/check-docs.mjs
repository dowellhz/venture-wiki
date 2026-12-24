import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { auditDocs } = require("./lib/docs-governance.js");
const { PRODUCTION_RUNTIME_UNITS } = require("../core/production-runtime-units.js");
const {
  formatRuntimeUnitAsBuilt,
  replaceRuntimeUnitAsBuilt
} = require("./runtime-unit-manifest-report.js");
const { writeStderr, writeStdout } = cliOutput;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsRoot = path.join(repoRoot, "docs");

function listMarkdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return listMarkdownFiles(absolutePath);
    }
    return entry.isFile() && entry.name.endsWith(".md") ? [absolutePath] : [];
  });
}

const documentPaths = listMarkdownFiles(docsRoot)
  .map((absolutePath) => path.relative(repoRoot, absolutePath).split(path.sep).join("/"))
  .sort();
const documents = new Map(
  documentPaths.map((filePath) => [
    filePath,
    fs.readFileSync(path.join(repoRoot, filePath), "utf8"),
  ]),
);

const errors = auditDocs({
  documents,
  pathExists(targetPath) {
    return fs.existsSync(path.join(repoRoot, targetPath));
  },
});
const runtimeManifestPath = "docs/architecture/runtime-unit-deployment-manifest.md";
try {
  const document = documents.get(runtimeManifestPath) || "";
  const expected = replaceRuntimeUnitAsBuilt(
    document,
    formatRuntimeUnitAsBuilt(PRODUCTION_RUNTIME_UNITS)
  );
  if (expected !== document) errors.push(`${runtimeManifestPath}: As-built table drifted from production runtime catalog`);
} catch (error) {
  errors.push(`${runtimeManifestPath}: ${error.message || String(error)}`);
}

if (errors.length > 0) {
  writeStderr(`文档治理检查失败（${errors.length} 项）：`);
  for (const error of errors) {
    writeStderr(`- ${error}`);
  }
  process.exitCode = 1;
} else {
  writeStdout(`文档治理检查通过：${documentPaths.length} 份文档。`);
}
