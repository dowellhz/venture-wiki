#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, chmod, mkdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import cliOutput from "../shared/cli-output.js";
import { readCliArgs } from "./systemd-helpers.mjs";

const { writeJson, writeStderr } = cliOutput;
const VERSION = "1.0.0";
const RELEASES = Object.freeze({
  "linux:x64": Object.freeze({
    asset: "lightpanda-x86_64-linux",
    sha256: "aa5a4b8ed53d1e38b3c73f5b2647d0a84a82e6744557f45f9a9c85858aa031c3"
  }),
  "linux:arm64": Object.freeze({
    asset: "lightpanda-aarch64-linux",
    sha256: "69791924bcee43b13b224af4c845622c5fe66fdbc1b8143bfaa39ca8f85244f5"
  }),
  "darwin:arm64": Object.freeze({
    asset: "lightpanda-aarch64-macos",
    sha256: "955440053a84754dd64c62f970449a56a2b350cdf43ea5f2e809a73047b8173d"
  }),
  "darwin:x64": Object.freeze({
    asset: "lightpanda-x86_64-macos",
    sha256: "e510299683b37a203912eac0ee00732224b2ef9b07fe58e69c467f5255be45e2"
  })
});

export function resolveLightpandaRelease({ platform = process.platform, arch = process.arch } = {}) {
  const release = RELEASES[`${platform}:${arch}`];
  if (!release) throw new Error(`Unsupported Lightpanda platform: ${platform}/${arch}`);
  return {
    ...release,
    version: VERSION,
    url: `https://github.com/lightpanda-io/browser/releases/download/${VERSION}/${release.asset}`
  };
}

export function defaultLightpandaInstallRoot() {
  return path.join(os.homedir(), ".local", "share", "enterprise-wiki", "lightpanda");
}

export function resolveLightpandaBinaryPath({
  installRoot = defaultLightpandaInstallRoot(),
  platform = process.platform,
  arch = process.arch
} = {}) {
  const release = resolveLightpandaRelease({ platform, arch });
  return path.join(path.resolve(installRoot), release.version, release.asset);
}

export async function installLightpandaRuntime({
  installRoot = defaultLightpandaInstallRoot(),
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch
} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
  const release = resolveLightpandaRelease({ platform, arch });
  const binaryPath = resolveLightpandaBinaryPath({ installRoot, platform, arch });
  if (await fileMatches(binaryPath, release.sha256)) {
    return { ok: true, installed: false, binaryPath, release };
  }
  await mkdir(path.dirname(binaryPath), { recursive: true });
  const tempPath = `${binaryPath}.download-${process.pid}`;
  try {
    const response = await fetchImpl(release.url, { redirect: "follow" });
    if (!response.ok || !response.body) {
      throw new Error(`Lightpanda download failed with HTTP ${response.status}`);
    }
    await pipeline(response.body, createWriteStream(tempPath, { mode: 0o755 }));
    const actualSha256 = await hashFile(tempPath);
    if (actualSha256 !== release.sha256) {
      throw new Error(`Lightpanda checksum mismatch: expected ${release.sha256}, received ${actualSha256}`);
    }
    await chmod(tempPath, 0o755);
    await rename(tempPath, binaryPath);
    return { ok: true, installed: true, binaryPath, release };
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

async function fileMatches(filePath, expectedSha256) {
  try {
    await access(filePath);
    return await hashFile(filePath) === expectedSha256;
  } catch {
    return false;
  }
}

async function hashFile(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function main() {
  const args = readCliArgs(process.argv.slice(2));
  const installRoot = String(args["install-root"] || process.env.LIGHTPANDA_INSTALL_ROOT || defaultLightpandaInstallRoot()).trim();
  if (args.install !== "1" && args.install !== true) {
    const release = resolveLightpandaRelease();
    writeJson({
      ok: true,
      dryRun: true,
      binaryPath: resolveLightpandaBinaryPath({ installRoot }),
      release
    });
    return;
  }
  writeJson(await installLightpandaRuntime({ installRoot }));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
