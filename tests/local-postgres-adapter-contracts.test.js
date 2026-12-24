"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { AUTH_STATE_STORE_CONTRACT } = require("../auth/auth-state-store-contract.js");
const { createLocalAuthStateAdapter } = require("../storage/local/auth-state-adapter.js");
const { createPostgresAuthStateStore } = require("../storage/postgres/control-plane/postgres-auth-state-store.js");
const { createWeeklyFinancingStateAdapter } = require("../storage/local/weekly-financing-state-adapter.js");
const { US_COMPANY_RADAR_STATE_CONTRACT } = require("../us-company/radar-state-contract.js");
const { createUsCompanyRadarStateService } = require("../us-company/radar-state-service.js");
const {
  WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT
} = require("../weekly-financing/subscription-store-contract.js");
const {
  createWeeklyFinancingSubscriptionStoreAdapter
} = require("../weekly-financing/subscription-store-adapter.js");

test("Auth Postgres and file adapters conform to one explicit port", () => {
  const local = createLocalAuthStateAdapter({ stateStore: stateStore() });
  const postgres = createPostgresAuthStateStore({ query: async () => ({ rows: [] }) });

  assert.deepEqual(Object.keys(local).sort(), [...AUTH_STATE_STORE_CONTRACT.methods].sort());
  assert.deepEqual(Object.keys(postgres).sort(), [...AUTH_STATE_STORE_CONTRACT.methods].sort());
});

test("US radar Postgres and file modes conform to one explicit service port", () => {
  const local = createUsCompanyRadarStateService({
    readState: async () => ({}),
    writeState: async () => {}
  });
  const postgres = createUsCompanyRadarStateService({
    postgresWikiStore: {
      isEnabled: () => true,
      readUsCompanyRadarState: async () => ({}),
      writeUsCompanyRadarState: async () => ({ ok: true })
    }
  });

  assert.deepEqual(Object.keys(local).sort(), [...US_COMPANY_RADAR_STATE_CONTRACT.methods].sort());
  assert.deepEqual(Object.keys(postgres).sort(), [...US_COMPANY_RADAR_STATE_CONTRACT.methods].sort());
});

test("weekly financing Postgres and file subscription modes conform to one explicit port", () => {
  const localState = createWeeklyFinancingStateAdapter({
    readState: async () => ({}),
    writeState: async () => {}
  });
  const local = createWeeklyFinancingSubscriptionStoreAdapter({
    readFallbackSubscriptions: localState.readSubscriptions,
    writeFallbackSubscriptions: localState.writeSubscriptions
  });
  const postgres = createWeeklyFinancingSubscriptionStoreAdapter({
    postgresWikiStore: {
      isEnabled: () => true,
      listWeeklyFinancingSubscriptions: async () => [],
      subscribeWeeklyFinancingEmail: async () => {},
      unsubscribeWeeklyFinancingEmail: async () => {}
    }
  });

  const methods = [...WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT.methods].sort();
  assert.deepEqual(Object.keys(local).sort(), methods);
  assert.deepEqual(Object.keys(postgres).sort(), methods);
});

test("store contracts reject incomplete adapters before business execution", () => {
  assert.throws(
    () => AUTH_STATE_STORE_CONTRACT.bind({ readAuthState: async () => ({}) }, "Postgres"),
    (error) => error.code === "STORE_CONTRACT_INCOMPLETE"
      && error.missingCapabilities.includes("writeAuthState")
  );
});

function stateStore() {
  return {
    readState: async () => ({ users: [], authSessions: [] }),
    writeState: async () => {}
  };
}
