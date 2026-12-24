"use strict";

const {
  WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
  runWeeklyFinancingDeliveryJob
} = require("./weekly-financing-delivery-job.js");
const {
  WEEKLY_FINANCING_GENERATE_JOB_TYPE,
  WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
  createWeeklyFinancingJobRunner,
  prepareWeeklyFinancingJob
} = require("./weekly-financing-generation-job.js");

function createWeeklyFinancingJobContract() {
  return Object.freeze({
    WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
    WEEKLY_FINANCING_GENERATE_JOB_TYPE,
    WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
    createWeeklyFinancingJobRunner,
    prepareWeeklyFinancingJob,
    runWeeklyFinancingDeliveryJob
  });
}

module.exports = {
  createWeeklyFinancingJobContract
};
