"use strict";

function createMockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    headWrites: 0,
    writeHead(statusCode, headers = {}) {
      this.headWrites += 1;
      this.statusCode = statusCode;
      this.headers = headers;
    },
    end(body = "") {
      this.body += body;
    }
  };
}

function createJsonResponder(statusCode = 200) {
  return (res, payload) => {
    res.writeHead(statusCode, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };
}

function parseJsonBody(res) {
  return JSON.parse(res.body || "{}");
}

module.exports = {
  createJsonResponder,
  createMockResponse,
  parseJsonBody
};
