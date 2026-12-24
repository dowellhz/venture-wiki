"use strict";
const {
  RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES,
  normalizeRadarSourceSnapshotMaxBytes
} = require("../resource-limit-contracts.js");
function getRadarSourceSnapshotMaxBytes(env = process.env) {
  const value = env.RADAR_SOURCE_SNAPSHOT_MAX_BYTES;
  return normalizeRadarSourceSnapshotMaxBytes(value === undefined || String(value).trim() === "" ? undefined : Number(value));
}
module.exports = { RADAR_SOURCE_SNAPSHOT_DEFAULT_MAX_BYTES, normalizeRadarSourceSnapshotMaxBytes, getRadarSourceSnapshotMaxBytes };
