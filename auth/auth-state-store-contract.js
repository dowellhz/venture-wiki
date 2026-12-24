"use strict";

const { defineStoreContract } = require("../storage/contracts/store-contract.js");

const AUTH_STATE_STORE_CONTRACT = defineStoreContract({
  name: "auth-state",
  methods: ["readAuthState", "writeAuthState"]
});

module.exports = { AUTH_STATE_STORE_CONTRACT };
