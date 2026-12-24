const { getRawFeishuConnections } = require("../shared/runtime-config.js");
const { testEnv } = require("./helpers/env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createFeishuLongConnectionService, mapStateLabel } = require("../connectors/feishu-long-connection-service.js");

test("Feishu long connection service starts WS client when configured", async () => {
  const previous = snapshotEnv();
  testEnv.FEISHU_ENABLED = "1";
  testEnv.FEISHU_SUBSCRIPTION_MODE = "long_connection";
  testEnv.FEISHU_APP_ID = "app-id";
  testEnv.FEISHU_APP_SECRET = "app-secret";

  let registeredHandlers = {};
  let started = false;
  const ingested = [];
  const fakeSdk = {
    LoggerLevel: { warn: 3 },
    EventDispatcher: class {
      register(handlers) {
        registeredHandlers = handlers;
        return this;
      }
    },
    WSClient: class {
      constructor(options) {
        this.options = options;
      }
      async start() {
        started = true;
        await this.options.onReady();
      }
      getConnectionStatus() {
        return { state: "connected", reconnectAttempts: 0 };
      }
      close() {}
    }
  };
  const service = createFeishuLongConnectionService({
    getFeishuConnections: getRawFeishuConnections,
    connector: {
      handleLongConnectionEvent: async (event) => ingested.push(event)
    },
    appendAuditEvent: async () => {},
    sdk: fakeSdk,
    logger: { log() {}, warn() {} }
  });

  const status = await service.start();
  assert.equal(started, true);
  assert.equal(status.state, "connected");
  assert.equal(status.status, "已连接");

  await registeredHandlers["im.message.receive_v1"]({ message: { message_id: "om_1" } });
  assert.equal(ingested.length, 1);
  restoreEnv(previous);
});

test("mapStateLabel returns Chinese labels", () => {
  assert.equal(mapStateLabel("connected"), "已连接");
  assert.equal(mapStateLabel("reconnecting"), "重连中");
});

function snapshotEnv() {
  return {
    FEISHU_ENABLED: testEnv.FEISHU_ENABLED,
    FEISHU_SUBSCRIPTION_MODE: testEnv.FEISHU_SUBSCRIPTION_MODE,
    FEISHU_APP_ID: testEnv.FEISHU_APP_ID,
    FEISHU_APP_SECRET: testEnv.FEISHU_APP_SECRET
  };
}

function restoreEnv(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete testEnv[key];
    else testEnv[key] = value;
  }
}
