"use strict";

const { createFinancingEmailDeliveryJobDefinition } = require("../report/public.js");

const WEEKLY_FINANCING_DELIVERY_JOB_TYPE = "weekly-financing-email-delivery";
const definition = createFinancingEmailDeliveryJobDefinition({
  jobType: WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
  jobIdPrefix: "job_weekly_financing_email",
  auditType: "weekly_financing.delivery.queued",
  auditActor: "融资周报投递队列",
  progressLabel: "融资周报"
});

module.exports = {
  WEEKLY_FINANCING_DELIVERY_JOB_TYPE,
  createWeeklyFinancingDeliveryEnqueueAdapter: definition.createEnqueueAdapter,
  enqueueWeeklyFinancingDeliveryJob: definition.enqueue,
  prepareWeeklyFinancingDeliveryJob: definition.prepare,
  runWeeklyFinancingDeliveryJob: definition.run
};
