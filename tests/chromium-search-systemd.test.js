"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("chromium search systemd unit runs an independent restartable service", async () => {
  const { buildChromiumSearchSystemdUnit } = await import("../scripts/chromium-search-systemd.mjs");
  const result = buildChromiumSearchSystemdUnit({
    projectDir: "/srv/enterprise-wiki",
    serviceName: "wiki-browser-search",
    user: "wiki"
  });
  assert.equal(result.serviceName, "wiki-browser-search.service");
  assert.match(result.service, /User=wiki/);
  assert.match(result.service, /WorkingDirectory=\/srv\/enterprise-wiki/);
  assert.match(result.service, /ExecStart=\/usr\/bin\/env npm run chromium-search:start/);
  assert.match(result.service, /Wants=network-online\.target enterprise-wiki-lightpanda\.service/);
  assert.match(result.service, /CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL=http:\/\/127\.0\.0\.1:9222/);
  assert.match(result.service, /Restart=on-failure/);
  assert.match(result.service, /WantedBy=multi-user.target/);
});

test("chromium search systemd unit rejects invalid service names", async () => {
  const { buildChromiumSearchSystemdUnit } = await import("../scripts/chromium-search-systemd.mjs");
  assert.throws(
    () => buildChromiumSearchSystemdUnit({ projectDir: "/srv/wiki", serviceName: "bad name" }),
    /invalid systemd unit name/
  );
});
