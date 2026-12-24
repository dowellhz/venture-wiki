"use strict";

const { defineStoreContract } = require("../storage/contracts/store-contract.js");

const WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT = defineStoreContract({
  name: "weekly-financing-subscription",
  methods: ["readSubscriptions", "writeSubscriptions"]
});

module.exports = { WEEKLY_FINANCING_SUBSCRIPTION_STORE_CONTRACT };
