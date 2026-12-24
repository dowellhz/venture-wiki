"use strict";

const {
  deleteRuntimeEnvValue,
  getRuntimeEnvObject,
  setRuntimeEnvValue
} = require("../../shared/runtime-config.js");

const testEnv = new Proxy({}, {
  get(_target, key) {
    return getRuntimeEnvObject()[key];
  },
  set(_target, key, value) {
    setRuntimeEnvValue(key, value);
    return true;
  },
  deleteProperty(_target, key) {
    deleteRuntimeEnvValue(key);
    return true;
  },
  has(_target, key) {
    return key in getRuntimeEnvObject();
  },
  ownKeys() {
    return Reflect.ownKeys(getRuntimeEnvObject());
  },
  getOwnPropertyDescriptor(_target, key) {
    return Object.getOwnPropertyDescriptor(getRuntimeEnvObject(), key);
  }
});

module.exports = { testEnv };
