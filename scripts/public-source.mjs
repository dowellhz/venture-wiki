#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import runtime from "../shared/runtime-config.js";
import { artwork, renderPublicArtwork } from "./public-artwork.mjs";
import { fileURLToPath } from "node:url";
import cli from "../shared/cli-output.js";

const notices = [
  "LICENSE", "THIRD_PARTY.md", "vendor/THIRD_PARTY_NOTICES.txt",
  "vendor/open_deep_research/LICENSE", "vendor/pptxgenjs/LICENSE",
  "assets/fonts/LICENSE-SourceHanSans.txt", "assets/fonts/LICENSE-SourceHanSerif.txt"
];
const binaries = new Set([
  ...artwork.map(([file]) => file),
  "assets/fonts/SourceHanSansSC-Bold.otf", "assets/fonts/SourceHanSansSC-Regular.otf",
  "assets/fonts/SourceHanSerifSC-Regular.otf"
]);
const templates = new Set([
  ".env.example", "vendor/open_deep_research/.env.example",
  "vendor/open_deep_research/.env.enterprise.example"
]);
const privatePath = /(^|\/)(?:\.git|node_modules|data|backups?|outputs?|tmp|other doc|\.venv[^/]*|expt_results|\.ssh|\.aws|\.npmrc|\.envrc)(?:\/|$)|^(?:docs\/images|vendor\/agentic-rag)\//i;
const privateExtension = /\.(?:key|pem|p12|pfx|dump|bak|sqlite\d*|db|log|jsonl|ipynb|har|pdf|zip|tar|gz|sql\.gz)(?:$|[-.])/i;
const indicators = [
  ["private key", /-----BEGIN (?:OPENSSH |ENCRYPTED |EC |DSA |RSA )?PRIVATE KEY-----/],
  ["token format", /\b(?:sk-[a-zA-Z0-9_-]{22,}|gh[pousr]_[A-Za-z0-9_]{32,}|github_pat_[A-Za-z0-9_]{50,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|xox[baprs]-[\w-]{18,})\b/],
  ["bot webhook", /(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/[0-9a-f-]{24,}/i],
  ["personal identifier", /\b(?:ou_|oc_|on_|cli_)[0-9a-f]{15,}\b/],
  ["signed token", /\beyJ[\w-]{9,}\.eyJ[\w-]{9,}\.[\w-]{10,}/]
];

export function inspectFile(file, mode, bytes) {
  if (!["100644", "100755"].includes(mode)) return "not a regular file";
  if (privatePath.test(file) || privateExtension.test(file)) return "private path or artifact";
  if (/(^|\/)\.env(?:\.|$)/i.test(file) && !templates.has(file)) return "environment file";
  if (binaries.has(file)) return "";
  if (bytes.includes(0)) return "unreviewed binary";
  const text = bytes.toString("utf8");
  if (!/^(?:tests|vendor)\//.test(file) && /\/(?:Users|home)\/[\w.-]+\//.test(text)) return "home path";
  if (templates.has(file) && /^\s*(?:export\s+)?\w*(?:TOKEN|SECRET|KEY|PASSWORD)[ \t]*=[ \t]*['"]?[^\s#'"]/mi.test(text)) {
    return "credential in template";
  }
  return indicators.find(([, pattern]) => pattern.test(text))?.[0] || "";
}

function git(args, input, env) {
  return execFileSync("git", args, { input, env, maxBuffer: 256 * 1024 * 1024 });
}

// Build a separate index so private artwork cannot enter the archive, even if
// a local file changes during export. Neither HEAD nor the user's index moves.
export function publicTree(tree, { run, env, draw }) {
  run(["read-tree", tree], undefined, env);
  const records = [];
  for (const [file, role] of artwork) {
    const oid = run(["hash-object", "-w", "--stdin"], draw(role), env).toString().trim();
    records.push("100644 " + oid + "\t" + file + "\n");
  }
  run(["update-index", "--add", "--index-info"], records.join(""), env);
  return run(["write-tree"], undefined, env).toString().trim();
}

async function prepareExport(tree) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-index-"));
  try {
    return publicTree(tree, {
      run: git,
      env: { ...runtime.getRuntimeEnvObject(), GIT_INDEX_FILE: path.join(temp, "index") },
      draw: role => renderPublicArtwork(role, createCanvas)
    });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function inspectTree(tree) {
  const entries = git(["ls-tree", "-rz", tree]).toString().split("\0").filter(Boolean).map(line => {
    const tab = line.indexOf("\t");
    const [mode, , oid] = line.slice(0, tab).split(" ");
    return { mode, oid, file: line.slice(tab + 1) };
  });
  const missing = notices.filter(name => !entries.some(item => item.file === name));
  if (missing.length) throw new Error("Missing notices: " + missing.join(", "));
  // Read the immutable blobs that git archive will export, never the working tree.
  const batch = git(["cat-file", "--batch"], entries.map(item => item.oid + "\n").join(""));
  let offset = 0;
  const blocked = [];
  for (const { mode, oid, file } of entries) {
    const end = batch.indexOf(10, offset);
    const [id, type, size] = batch.toString("ascii", offset, end).split(" ");
    if (id !== oid || type !== "blob") throw new Error("Unexpected Git object for " + file);
    offset = end + 1 + Number(size);
    if (batch[offset] !== 10) throw new Error("Incomplete Git object for " + file);
    const reason = inspectFile(file, mode, batch.subarray(end + 1, offset));
    if (reason) blocked.push(JSON.stringify(file) + " (" + reason + ")");
    offset++;
  }
  if (blocked.length) throw new Error("Public source check blocked:\n" + blocked.join("\n"));
  cli.writeStdout("Checked " + entries.length + " files from the Git index. History is excluded.");
}

async function main() {
  if (!process.argv.includes("--staged") && git(["diff", "--name-only", "-z"]).length) {
    throw new Error("Unstaged tracked changes. Review and stage them before checking the public snapshot.");
  }
  const tree = git(["write-tree"]).toString().trim();
  const exporting = process.argv.includes("--export");
  const targetTree = exporting ? await prepareExport(tree) : tree;
  inspectTree(targetTree);
  if (!exporting) return;
  fs.mkdirSync("tmp", { recursive: true });
  const dir = fs.mkdtempSync(path.join("tmp", "public-"));
  const target = path.join(dir, "enterprise-wiki.tar.gz");
  git(["archive", "--format=tar.gz", "--prefix=enterprise-wiki/", "--output=" + target, targetTree]);
  cli.writeStdout("Local source snapshot: " + target);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) {
    cli.writeStderr(error.message);
    process.exitCode = 1;
  }
}
