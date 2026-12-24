"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  hasProxyOriginHeaders,
  isDirectLoopbackRequest
} = require("../shared/http-request-origin.js");

test("direct loopback detection excludes reverse-proxied requests", () => {
  assert.equal(isDirectLoopbackRequest({
    headers: {},
    socket: { remoteAddress: "::ffff:127.0.0.1" }
  }), true);
  assert.equal(isDirectLoopbackRequest({
    headers: { "x-forwarded-host": "wiki.example", "x-forwarded-proto": "https" },
    socket: { remoteAddress: "127.0.0.1" }
  }), false);
  assert.equal(isDirectLoopbackRequest({
    headers: {},
    socket: { remoteAddress: "10.0.0.2" }
  }), false);
});

test("proxy origin detection covers common forwarding headers", () => {
  assert.equal(hasProxyOriginHeaders({ headers: { forwarded: "for=203.0.113.1" } }), true);
  assert.equal(hasProxyOriginHeaders({ headers: { "cf-connecting-ip": "203.0.113.1" } }), true);
  assert.equal(hasProxyOriginHeaders({ headers: {} }), false);
});
