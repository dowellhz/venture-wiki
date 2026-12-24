"use strict";

class Notifier {
  get name() {
    throw new Error("Notifier.name not implemented");
  }

  async sendText(_target, _text, _options = {}) {
    throw new Error("Notifier.sendText not implemented");
  }

  async sendFile(_target, _filename, _buffer, _options = {}) {
    throw new Error("Notifier.sendFile not implemented");
  }
}

function assertNotifier(value) {
  if (!value || typeof value !== "object") throw new TypeError("Notifier implementation required");
  if (!String(value.name || "").trim()) throw new TypeError("Notifier.name required");
  for (const method of ["sendText", "sendFile"]) {
    if (typeof value[method] !== "function") throw new TypeError(`Notifier.${method} required`);
  }
  return value;
}

module.exports = {
  Notifier,
  assertNotifier
};
