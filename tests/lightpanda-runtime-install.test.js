"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("Lightpanda runtime installer pins official Linux release assets and checksums", async () => {
  const {
    resolveLightpandaBinaryPath,
    resolveLightpandaRelease
  } = await import("../scripts/install-lightpanda-runtime.mjs");
  const x64 = resolveLightpandaRelease({ platform: "linux", arch: "x64" });
  assert.equal(x64.version, "1.0.0");
  assert.equal(x64.asset, "lightpanda-x86_64-linux");
  assert.equal(x64.sha256, "aa5a4b8ed53d1e38b3c73f5b2647d0a84a82e6744557f45f9a9c85858aa031c3");
  assert.equal(x64.url, "https://github.com/lightpanda-io/browser/releases/download/1.0.0/lightpanda-x86_64-linux");
  assert.equal(
    resolveLightpandaBinaryPath({ installRoot: "/srv/lightpanda", platform: "linux", arch: "arm64" }),
    "/srv/lightpanda/1.0.0/lightpanda-aarch64-linux"
  );
  const mac = resolveLightpandaRelease({ platform: "darwin", arch: "arm64" });
  assert.equal(mac.asset, "lightpanda-aarch64-macos");
  assert.equal(mac.sha256, "955440053a84754dd64c62f970449a56a2b350cdf43ea5f2e809a73047b8173d");
  assert.throws(() => resolveLightpandaRelease({ platform: "win32", arch: "x64" }), /Unsupported/);
});
