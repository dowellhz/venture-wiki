const assert = require("node:assert/strict");
const test = require("node:test");
const packageJson = require("../package.json");

test("legacy governance observe systemd parses defaults", async () => {
  const { parseArgs } = await import("../scripts/legacy-governance-observe-systemd.mjs");

  const options = parseArgs(["--project-dir", "/srv/wiki", "--calendar", "*-*-* 04:00:00"], {
    USER: "wiki"
  });

  assert.equal(options.projectDir, "/srv/wiki");
  assert.equal(options.serviceName, "enterprise-wiki-legacy-governance-observe.service");
  assert.equal(options.timerName, "enterprise-wiki-legacy-governance-observe.timer");
  assert.equal(options.user, "wiki");
  assert.equal(options.onCalendar, "*-*-* 04:00:00");
  assert.equal(options.install, false);
});

test("legacy governance observe systemd renders service and timer units", async () => {
  const { buildLegacyGovernanceObserveSystemdUnits } = await import("../scripts/legacy-governance-observe-systemd.mjs");

  const units = buildLegacyGovernanceObserveSystemdUnits({
    projectDir: "/home/wiki/enterprise-wiki",
    user: "wiki",
    serviceName: "wiki-observe.service",
    timerName: "wiki-observe.timer",
    onCalendar: "*-*-* 05:10:00",
    randomizedDelaySec: "5m"
  });

  assert.equal(units.serviceName, "wiki-observe.service");
  assert.match(units.service, /WorkingDirectory=\/home\/wiki\/enterprise-wiki/);
  assert.match(units.service, /User=wiki/);
  assert.match(units.service, /ExecStart=\/usr\/bin\/env npm run legacy:governance:observe/);
  assert.doesNotMatch(units.service, /--domain all/);
  assert.match(units.timer, /OnCalendar=\*-\*-\* 05:10:00/);
  assert.match(units.timer, /RandomizedDelaySec=5m/);
  assert.match(units.timer, /Unit=wiki-observe.service/);
});

test("legacy governance observe systemd rejects invalid unit names", async () => {
  const { buildLegacyGovernanceObserveSystemdUnits } = await import("../scripts/legacy-governance-observe-systemd.mjs");

  assert.throws(
    () => buildLegacyGovernanceObserveSystemdUnits({ projectDir: "/srv/wiki", serviceName: "bad/unit" }),
    /invalid systemd unit name/
  );
});

test("scheduled legacy governance observation covers the full corpus with zero repairable debt", () => {
  const command = packageJson.scripts["legacy:governance:observe"];

  assert.match(command, /--domain all/);
  assert.match(command, /--limit 5000/);
  assert.match(command, /--fail-on repairable/);
  assert.match(command, /--max-repairable 0/);
});
