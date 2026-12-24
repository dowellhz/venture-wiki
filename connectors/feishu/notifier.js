"use strict";

const { Notifier } = require("../../shared/notifier.js");
const feishuSender = require("./sender.js");

class FeishuNotifier extends Notifier {
  constructor({
    fetchImpl = globalThis.fetch,
    sender = feishuSender
  } = {}) {
    super();
    this.fetchImpl = fetchImpl;
    this.sender = sender;
  }

  get name() {
    return "feishu";
  }

  async sendText(target = {}, text = "", options = {}) {
    const payload = { ...target, ...options, text, fetchImpl: options.fetchImpl || target.fetchImpl || this.fetchImpl };
    if (payload.receiveId) return this.sender.sendFeishuTextMessageToReceiveId(payload);
    return this.sender.sendFeishuTextMessage(payload);
  }

  async sendFile(target = {}, filename = "", buffer = null, options = {}) {
    const payload = {
      ...target,
      ...options,
      filename,
      buffer,
      fetchImpl: options.fetchImpl || target.fetchImpl || this.fetchImpl
    };
    if (payload.receiveId) return this.sender.sendFeishuFileMessageToReceiveId(payload);
    return this.sender.sendFeishuFileMessage(payload);
  }
}

function createFeishuNotifier(options = {}) {
  return new FeishuNotifier(options);
}

module.exports = {
  FeishuNotifier,
  createFeishuNotifier
};
