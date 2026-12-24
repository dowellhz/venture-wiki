"use strict";

const { readDeploymentInfo } = require("../server/deployment-info.js");
const {
  normalizeCommit,
  verifyDeploymentWriteTarget
} = require("./deployment-write-guard.js");

function verifyContentRelationWriteTarget({
  rootDir,
  expectedCommit,
  readInfo = readDeploymentInfo
} = {}) {
  return verifyDeploymentWriteTarget({ rootDir, expectedCommit, readInfo });
}

module.exports = {
  normalizeCommit,
  verifyContentRelationWriteTarget
};
