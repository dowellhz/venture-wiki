"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("enterprise wiki release override points the existing service at the stable current link", async () => {
  const { buildEnterpriseWikiReleaseOverride } = await import(
    "../scripts/enterprise-wiki-release-systemd.mjs"
  );

  const override = buildEnterpriseWikiReleaseOverride({
    projectDir: "/srv/enterprise-wiki/current",
    commit: "a".repeat(40),
    ref: "main"
  });

  assert.match(override, /WorkingDirectory=\/srv\/enterprise-wiki\/current/);
  assert.match(override, /ExecStart=\/usr\/bin\/env bash \/srv\/enterprise-wiki\/current\/start\.sh/);
  assert.match(override, /Environment=ENTERPRISE_WIKI_RUNTIME_UNIT=wiki-api/);
  assert.match(override, /Environment=ENTERPRISE_WIKI_RUNTIME_CONTRACT_VERSION=1/);
  assert.match(override, /Environment=ENTERPRISE_WIKI_RUNTIME_CAPABILITY_VERSION=1/);
  assert.match(override, /Environment=ENTERPRISE_WIKI_DEPLOY_COMMIT=a{40}/);
  assert.match(override, /Environment=ENTERPRISE_WIKI_DEPLOY_REF=main/);
  assert.match(override, /WorkingDirectory=\n/);
  assert.match(override, /ExecStart=\n/);
});

test("enterprise wiki release override rejects a root project directory", async () => {
  const { buildEnterpriseWikiReleaseOverride } = await import(
    "../scripts/enterprise-wiki-release-systemd.mjs"
  );

  assert.throws(
    () => buildEnterpriseWikiReleaseOverride({ projectDir: "/", commit: "a".repeat(40), ref: "main" }),
    /non-root absolute path/
  );
});

test("enterprise wiki release override rejects an unverified release identity", async () => {
  const { buildEnterpriseWikiReleaseOverride } = await import(
    "../scripts/enterprise-wiki-release-systemd.mjs"
  );

  assert.throws(() => buildEnterpriseWikiReleaseOverride({
    projectDir: "/srv/enterprise-wiki/current",
    commit: "abc123",
    ref: "main"
  }), /full Git commit/);
  assert.throws(() => buildEnterpriseWikiReleaseOverride({
    projectDir: "/srv/enterprise-wiki/current",
    commit: "a".repeat(40),
    ref: "feature"
  }), /ref must be main/);
});
