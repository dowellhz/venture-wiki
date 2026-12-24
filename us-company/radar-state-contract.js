"use strict";

const { defineStoreContract } = require("../storage/contracts/store-contract.js");

const US_COMPANY_RADAR_STATE_CONTRACT = defineStoreContract({
  name: "us-company-radar-state",
  methods: ["readRadarState", "writeRadarState"]
});

module.exports = { US_COMPANY_RADAR_STATE_CONTRACT };
