"use strict";

const { createFinancingEmailDeliveryJobDefinition } = require("../report/financing-email-delivery-job.js");

const MONTHLY_FINANCING_DELIVERY_JOB_TYPE = "monthly-financing-email-delivery";
const definition = createFinancingEmailDeliveryJobDefinition({
  jobType: MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
  jobIdPrefix: "job_monthly_financing_email",
  auditType: "monthly_financing.delivery.queued",
  auditActor: "融资月报投递队列",
  progressLabel: "融资月报"
});

module.exports = {
  MONTHLY_FINANCING_DELIVERY_JOB_TYPE,
  createMonthlyFinancingDeliveryEnqueueAdapter: definition.createEnqueueAdapter,
  enqueueMonthlyFinancingDeliveryJob: definition.enqueue,
  prepareMonthlyFinancingDeliveryJob: definition.prepare,
  runMonthlyFinancingDeliveryJob: definition.run
};
