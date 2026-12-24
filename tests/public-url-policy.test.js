"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPublicUrlPolicy,
  isPrivateAddress,
  sanitizePublicUrlForAudit
} = require("../shared/public-url-policy.js");

test("public URL policy accepts public HTTP targets", async () => {
  const policy = createPublicUrlPolicy({
    resolveHostname: async () => ["93.184.216.34"]
  });
  const result = await policy.validate("https://example.com/report?q=1#section");
  assert.equal(result.ok, true);
  assert.equal(result.url, "https://example.com/report?q=1#section");
  assert.deepEqual(result.addresses, ["93.184.216.34"]);
});

test("public URL policy rejects credentials and non-HTTP schemes", async () => {
  const policy = createPublicUrlPolicy({
    resolveHostname: async () => assert.fail("DNS must not run")
  });
  const credentials = await policy.validate("https://user:secret@example.com/report");
  const file = await policy.validate("file:///etc/passwd");
  assert.equal(credentials.ok, false);
  assert.equal(credentials.code, "PUBLIC_URL_CREDENTIALS");
  assert.equal(credentials.url.includes("secret"), false);
  assert.equal(file.ok, false);
  assert.equal(file.code, "PUBLIC_URL_SCHEME");
});

test("public URL policy rejects local hostnames and mixed DNS answers", async () => {
  const localPolicy = createPublicUrlPolicy({
    resolveHostname: async () => assert.fail("DNS must not run")
  });
  const local = await localPolicy.validate("http://metadata.google.internal/latest/meta-data");
  assert.equal(local.ok, false);
  assert.equal(local.code, "PUBLIC_URL_PRIVATE_ADDRESS");

  const mixedPolicy = createPublicUrlPolicy({
    resolveHostname: async () => ["93.184.216.34", "10.0.0.8"]
  });
  const mixed = await mixedPolicy.validate("https://mixed.example/report");
  assert.equal(mixed.ok, false);
  assert.equal(mixed.code, "PUBLIC_URL_PRIVATE_ADDRESS");
});

test("private address detection covers reserved IPv4 and mapped IPv6 ranges", () => {
  for (const address of [
    "127.0.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "2001:db8::1"
  ]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  assert.equal(isPrivateAddress("2606:4700:4700::1111"), false);
});

test("public URL policy fails closed on empty and timed-out DNS", async () => {
  const emptyPolicy = createPublicUrlPolicy({ resolveHostname: async () => [] });
  const empty = await emptyPolicy.validate("https://empty.example");
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "PUBLIC_URL_DNS_EMPTY");

  const timeoutPolicy = createPublicUrlPolicy({
    resolveHostname: async () => new Promise(() => {}),
    dnsTimeoutMs: 50
  });
  const timedOut = await timeoutPolicy.validate("https://slow.example");
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.code, "PUBLIC_URL_DNS_FAILED");
  assert.match(timedOut.error, /域名解析超时/);
});

test("audit URL removes credentials query and fragment", () => {
  assert.equal(
    sanitizePublicUrlForAudit("https://user:secret@example.com/report?token=secret#part"),
    "https://example.com/report"
  );
});
