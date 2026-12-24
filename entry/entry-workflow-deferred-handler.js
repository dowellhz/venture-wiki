"use strict";

function createDeferredHandler(name = "deferred") {
  let handler = null;
  return {
    call: (...args) => {
      if (!handler) throw new Error(`${name} handler is not initialized`);
      return handler(...args);
    },
    set: (nextHandler) => {
      if (typeof nextHandler !== "function") throw new Error(`${name} handler must be a function`);
      handler = nextHandler;
    }
  };
}

module.exports = {
  createDeferredHandler
};
