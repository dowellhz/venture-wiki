"use strict";

const { testEnv } = require("./env.js");

function restoreEnv(previous = {}) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete testEnv[key];
    else testEnv[key] = value;
  }
}

function getTestFeishuConnections() {
  return [{ id: "default", enabled: "1", appId: "app-id", appSecret: "app-secret" }];
}

module.exports = { getTestFeishuConnections, restoreEnv };
