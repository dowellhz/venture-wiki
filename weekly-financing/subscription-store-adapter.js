"use strict";

const {
  WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT
} = require("./subscription-store-contract.js");

function createWeeklyFinancingSubscriptionStoreAdapter({
  postgresWikiStore = null,
  readFallbackSubscriptions = async () => [],
  writeFallbackSubscriptions = null
} = {}) {
  return WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT.bind({
    readSubscriptions: async () => {
      if (postgresWikiStore?.listWeeklyFinancingSubscriptions) {
        return postgresWikiStore.listWeeklyFinancingSubscriptions();
      }
      if (postgresWikiStore?.isEnabled?.()) {
        throw new Error("dedicated weekly financing subscription reader unavailable");
      }
      return readFallbackSubscriptions();
    },
    writeSubscriptions: async (subscriptions) => {
      if (postgresWikiStore?.subscribeWeeklyFinancingEmail) {
        await syncPostgresSubscriptions(postgresWikiStore, subscriptions);
        return;
      }
      if (postgresWikiStore?.isEnabled?.()) {
        throw new Error("dedicated weekly financing subscription writer unavailable");
      }
      if (typeof writeFallbackSubscriptions !== "function") throw new Error("weekly financing subscription store is read-only");
      await writeFallbackSubscriptions(subscriptions);
    }
  }, postgresWikiStore?.isEnabled?.() ? "Postgres" : "local file");
}

async function syncPostgresSubscriptions(postgresWikiStore, subscriptions = []) {
  for (const item of Array.isArray(subscriptions) ? subscriptions : []) {
    if (!item?.email) continue;
    if (item.status === "unsubscribed" && postgresWikiStore.unsubscribeWeeklyFinancingEmail) {
      await postgresWikiStore.unsubscribeWeeklyFinancingEmail(item.email);
      continue;
    }
    await postgresWikiStore.subscribeWeeklyFinancingEmail({
      email: item.email,
      source: item.source || "weekly-financing"
    });
  }
}

module.exports = {
  createWeeklyFinancingSubscriptionStoreAdapter,
  syncPostgresSubscriptions
};
