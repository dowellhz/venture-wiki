"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("backup retention systemd units run the daily policy command", async () => {
  const { buildBackupRetentionSystemdUnits, parseArgs } = await import("../scripts/backup-retention-systemd.mjs");
  const options = parseArgs([
    "--project-dir", "/srv/wiki",
    "--service", "wiki-backup-retention",
    "--timer", "wiki-backup-retention",
    "--calendar", "*-*-* 05:00:00",
    "--random-delay", "5m"
  ], { USER: "wiki" });
  const units = buildBackupRetentionSystemdUnits(options);

  assert.equal(units.serviceName, "wiki-backup-retention.service");
  assert.equal(units.timerName, "wiki-backup-retention.timer");
  assert.match(units.service, /ExecStart=\/usr\/bin\/env npm run backups:retention:configured/);
  assert.match(units.service, /User=wiki/);
  assert.match(units.timer, /OnCalendar=\*-\*-\* 05:00:00/);
  assert.match(units.timer, /RandomizedDelaySec=5m/);
});
