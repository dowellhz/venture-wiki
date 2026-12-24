"use strict";

const { Notifier } = require("../shared/notifier.js");
const { createWeeklyFinancingEmailSender } = require("./email-sender.js");

class EmailNotifier extends Notifier {
  constructor({
    emailSender = createWeeklyFinancingEmailSender()
  } = {}) {
    super();
    this.emailSender = emailSender;
  }

  get name() {
    return "email";
  }

  async sendText(target = {}, text = "", options = {}) {
    return this.emailSender.sendWeeklyDigestEmail({
      subject: options.subject || target.subject || "Enterprise Wiki Notification",
      markdown: text,
      html: options.html || target.html || "",
      recipients: target.recipients || options.recipients || [],
      test: Boolean(target.test || options.test)
    });
  }

  async sendFile() {
    return {
      ok: false,
      status: "unsupported",
      error: "EmailNotifier does not support file notifications"
    };
  }
}

function createEmailNotifier(options = {}) {
  return new EmailNotifier(options);
}

module.exports = {
  EmailNotifier,
  createEmailNotifier
};
