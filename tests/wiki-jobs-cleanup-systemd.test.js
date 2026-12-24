const assert = require("node:assert/strict");
const test = require("node:test");

test("wiki jobs cleanup systemd units run cleanup command on a daily timer", async () => {
  const {
    buildWikiJobsCleanupSystemdUnits,
    parseArgs
  } = await import("../scripts/wiki-jobs-cleanup-systemd.mjs");

  const options = parseArgs([
    "--project-dir", "/srv/enterprise-wiki",
    "--service", "custom-cleanup",
    "--timer", "custom-cleanup",
    "--calendar", "*-*-* 04:10:00",
    "--random-delay", "5m"
  ], { USER: "wiki" });
  const units = buildWikiJobsCleanupSystemdUnits(options);

  assert.equal(units.serviceName, "custom-cleanup.service");
  assert.equal(units.timerName, "custom-cleanup.timer");
  assert.match(units.service, /WorkingDirectory=\/srv\/enterprise-wiki/);
  assert.match(units.service, /ExecStart=\/usr\/bin\/env npm run jobs:cleanup/);
  assert.match(units.service, /User=wiki/);
  assert.match(units.timer, /OnCalendar=\*-\*-\* 04:10:00/);
  assert.match(units.timer, /RandomizedDelaySec=5m/);
  assert.match(units.timer, /Unit=custom-cleanup\.service/);
});
